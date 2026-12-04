"""Sign-in, refresh-token rotation with reuse detection, sign-out and Me."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import cast

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import record_audit
from app.core.auth import AuthUser, site_role_overrides, unauthenticated
from app.core.config import Settings
from app.core.errors import FieldError, Problem
from app.core.ids import new_id
from app.core.permissions import Role, effective_permissions
from app.core.security import (
    create_access_token,
    hash_password,
    hash_token,
    new_refresh_token,
    normalise_phone,
    password_needs_rehash,
    verify_password,
)
from app.modules.identity.models import RefreshToken, User
from app.modules.identity.schemas import Me

# Two tabs of one app share the refresh cookie and may both refresh at once. A token rotated
# this recently is accepted once more (as a sibling) instead of counting as theft.
ROTATION_GRACE = timedelta(seconds=20)
WRONG_CREDENTIALS = "Wrong phone/email or password."


@dataclass(frozen=True)
class RequestContext:
    now: datetime
    app: str | None
    ip: str | None


@dataclass(frozen=True)
class IssuedSession:
    access_token: str
    refresh_token: str
    user: User


def _access_token(user: User, settings: Settings, now: datetime) -> str:
    return create_access_token(
        user_id=user.id, tenant_id=user.tenant_id, now=now, ttl_s=settings.jwt_access_ttl, keys=settings.jwt_keys
    )


def _new_refresh(user: User, family_id: str, ctx: RequestContext, settings: Settings) -> tuple[RefreshToken, str]:
    raw = new_refresh_token()
    row = RefreshToken(
        id=new_id(),
        user_id=user.id,
        family_id=family_id,
        client_app=ctx.app,
        token_hash=hash_token(raw),
        issued_at=ctx.now,
        expires_at=ctx.now + timedelta(seconds=settings.jwt_refresh_ttl),
    )
    return row, raw


async def _find_login_user(session: AsyncSession, identifier: str) -> User | None:
    phone = normalise_phone(identifier)
    if "@" in identifier:
        condition = User.email == identifier
    elif len(phone.lstrip("+")) >= 6:
        condition = User.phone_normalized == phone
    else:
        condition = User.username == identifier
    return (await session.execute(select(User).where(condition))).scalar_one_or_none()


async def login(
    session: AsyncSession, *, identifier: str, password: str, ctx: RequestContext, settings: Settings
) -> IssuedSession:
    user = await _find_login_user(session, identifier)
    # Always verify (against a dummy hash when there is no user) so timing does not reveal accounts.
    password_ok = verify_password(user.password_hash if user else None, password)
    if user is None or not password_ok or not user.can_sign_in:
        raise Problem("UNAUTHENTICATED", WRONG_CREDENTIALS, [FieldError(field="password", message=WRONG_CREDENTIALS)])

    if user.password_hash and password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    token, raw = _new_refresh(user, new_id(), ctx, settings)
    session.add(token)
    record_audit(
        session,
        at=ctx.now,
        action="auth.login",
        tenant_id=user.tenant_id,
        actor_id=user.id,
        actor_name=user.name,
        app=ctx.app,
        ip=ctx.ip,
        target_type="user",
        target_id=user.id,
    )
    await session.commit()
    return IssuedSession(access_token=_access_token(user, settings, ctx.now), refresh_token=raw, user=user)


async def _revoke_family(session: AsyncSession, family_id: str, *, now: datetime, reason: str) -> None:
    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason=reason)
    )


async def refresh(
    session: AsyncSession, *, raw_token: str | None, ctx: RequestContext, settings: Settings
) -> IssuedSession:
    """Rotates the refresh token. A revoked token presented again revokes its whole family."""
    if not raw_token:
        raise unauthenticated()
    token = (
        await session.execute(
            select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)).with_for_update()
        )
    ).scalar_one_or_none()
    if token is None or token.client_app != ctx.app:
        raise unauthenticated()

    if token.revoked_at is not None:
        within_grace = token.revoked_reason == "rotated" and ctx.now - token.revoked_at <= ROTATION_GRACE
        if not within_grace:
            # Reuse of a rotated or revoked token: assume it was stolen and end the session.
            await _revoke_family(session, token.family_id, now=ctx.now, reason="reuse_detected")
            user = await session.get(User, token.user_id)
            record_audit(
                session,
                at=ctx.now,
                action="auth.refresh_reuse_detected",
                tenant_id=user.tenant_id if user else None,
                actor_id=token.user_id,
                app=ctx.app,
                ip=ctx.ip,
                target_type="refresh_token_family",
                target_id=token.family_id,
            )
            await session.commit()
            raise unauthenticated()
        # Inside the grace window the family must still be alive (not logged out or stolen).
        alive = (
            await session.execute(
                select(RefreshToken.id).where(
                    RefreshToken.family_id == token.family_id, RefreshToken.revoked_at.is_(None)
                )
            )
        ).first()
        if alive is None:
            raise unauthenticated()

    if token.expires_at <= ctx.now:
        raise unauthenticated()
    user = await session.get(User, token.user_id)
    if user is None or not user.can_sign_in:
        raise unauthenticated()

    replacement, raw = _new_refresh(user, token.family_id, ctx, settings)
    session.add(replacement)
    if token.revoked_at is None:
        token.revoked_at = ctx.now
        token.revoked_reason = "rotated"
        token.replaced_by_id = replacement.id
    await session.commit()
    return IssuedSession(access_token=_access_token(user, settings, ctx.now), refresh_token=raw, user=user)


async def logout(session: AsyncSession, *, raw_token: str | None, ctx: RequestContext) -> None:
    """Ends the cookie's session family. Always succeeds, even without a cookie."""
    if not raw_token:
        return
    token = (
        await session.execute(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    ).scalar_one_or_none()
    if token is None:
        return
    await _revoke_family(session, token.family_id, now=ctx.now, reason="logout")
    user = await session.get(User, token.user_id)
    record_audit(
        session,
        at=ctx.now,
        action="auth.logout",
        tenant_id=user.tenant_id if user else None,
        actor_id=token.user_id,
        actor_name=user.name if user else None,
        app=ctx.app,
        ip=ctx.ip,
    )
    await session.commit()


async def me_for_user_id(session: AsyncSession, user_id: str) -> Me:
    user = (
        await session.execute(
            select(User).where(User.id == user_id).options(selectinload(User.site), selectinload(User.sections))
        )
    ).scalar_one()
    return Me(
        id=user.id,
        name=user.name,
        role=cast(Role, user.role),  # the DB CHECK constraint keeps it a Role
        permissions=list(effective_permissions(user.role, await site_role_overrides(session, user.site_id))),
        section_ids=sorted(s.section_id for s in user.sections),
        tenant_id=user.tenant_id,
        site_id=user.site_id,
        site_name=user.site.name,
    )


async def me(session: AsyncSession, user: AuthUser) -> Me:
    return await me_for_user_id(session, user.id)
