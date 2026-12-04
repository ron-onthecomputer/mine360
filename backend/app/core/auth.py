"""The signed-in caller: current_user and require_permission (INV-20)."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import ClockDep, SessionDep, SettingsDep
from app.core.errors import Problem
from app.core.permissions import SITE_WIDE_ROLES, effective_permissions
from app.core.security import decode_access_token
from app.modules.identity.models import User
from app.modules.site.models import SiteSettings

SESSION_ENDED = "Your session has ended. Please sign in again."


@dataclass(frozen=True)
class AuthUser:
    id: str
    name: str
    role: str
    tenant_id: str
    site_id: str
    section_ids: frozenset[str]
    permissions: frozenset[str]

    @property
    def site_wide(self) -> bool:
        return self.role in SITE_WIDE_ROLES

    def has(self, *permissions: str) -> bool:
        """True when the user holds at least one of the permissions."""
        return any(p in self.permissions for p in permissions)


def unauthenticated(detail: str = SESSION_ENDED) -> Problem:
    return Problem("UNAUTHENTICATED", detail, headers={"WWW-Authenticate": "Bearer"})


def bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    return token.strip() if scheme.lower() == "bearer" and token.strip() else None


async def site_role_overrides(session: AsyncSession, site_id: str) -> dict[str, list[str]] | None:
    """The site's role permissions from Settings (CQ-43), or None for the defaults."""
    overrides: dict[str, list[str]] | None = await session.scalar(
        select(SiteSettings.role_permissions).where(SiteSettings.site_id == site_id)
    )
    return overrides


async def load_auth_user(session: AsyncSession, user_id: str, tenant_id: str) -> AuthUser | None:
    user = (
        await session.execute(
            select(User).where(User.id == user_id, User.tenant_id == tenant_id).options(selectinload(User.sections))
        )
    ).scalar_one_or_none()
    if user is None or not user.can_sign_in:
        return None
    return AuthUser(
        id=user.id,
        name=user.name,
        role=user.role,
        tenant_id=user.tenant_id,
        site_id=user.site_id,
        section_ids=frozenset(s.section_id for s in user.sections),
        permissions=frozenset(effective_permissions(user.role, await site_role_overrides(session, user.site_id))),
    )


async def current_user(request: Request, session: SessionDep, clock: ClockDep, settings: SettingsDep) -> AuthUser:
    token = bearer_token(request)
    claims = decode_access_token(token, now=clock.now(), keys=settings.jwt_keys) if token else None
    user = await load_auth_user(session, claims.user_id, claims.tenant_id) if claims else None
    if user is None:
        raise unauthenticated()
    request.state.user = user
    return user


CurrentUser = Annotated[AuthUser, Depends(current_user)]


def require_permission(*permissions: str) -> Callable[..., Awaitable[AuthUser]]:
    """Dependency: the caller must hold at least one of the permissions, else 403 FORBIDDEN."""
    if not permissions:
        raise ValueError("require_permission needs at least one permission")

    async def dependency(user: CurrentUser) -> AuthUser:
        if not user.has(*permissions):
            raise Problem("FORBIDDEN", "Your role does not allow this action.")
        return user

    dependency.__name__ = f"require_{'_or_'.join(p.replace('.', '_') for p in permissions)}"
    return dependency
