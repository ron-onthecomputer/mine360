"""User accounts (ADD-22) and the site chat (ADD-33).

Accounts: the Project Manager (user.manage) creates and manages every tenant role except the
platform team. A supervisor (user.manage.crew) only manages employees in their own sections; they
never create or change another supervisor or anyone more senior. Nobody changes their own account.
Deactivating or resetting a password ends the person's sessions at once.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.errors import FieldError, Problem, not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.core.permissions import SITE_WIDE_ROLES
from app.core.security import hash_password, normalise_phone
from app.modules.identity.models import RefreshToken, Section, User, UserSection
from app.modules.team.models import ChatAck, ChatMessage
from app.modules.team.schemas import (
    ChatAckOut,
    ChatAuthor,
    ChatMessageOut,
    CreateUserRequest,
    SendChatMessageRequest,
    SetPasswordRequest,
    UpdateUserRequest,
    UserAccount,
)

# --- accounts ------------------------------------------------------------------------------------


def _manages_all(user: AuthUser) -> bool:
    return user.has("user.manage")


def account_view(row: User) -> UserAccount:
    return UserAccount(
        id=row.id, name=row.name, role=row.role, job=row.job, section_ids=sorted(s.section_id for s in row.sections),
        email=row.email, phone=row.phone, active=row.active, can_sign_in=row.can_sign_in, created_at=row.created_at,
    )  # fmt: skip


async def list_accounts(
    session: AsyncSession, user: AuthUser, params: PageParams, *, section_id: str | None, role: str | None
) -> tuple[list[UserAccount], str | None]:
    statement = (
        select(User)
        .where(User.site_id == user.site_id, User.role != "platform_admin", User.deleted_at.is_(None))
        .options(selectinload(User.sections))
    )
    if not _manages_all(user):
        # A supervisor sees the employees of their own sections only.
        statement = statement.where(
            User.role == "employee",
            User.id.in_(select(UserSection.user_id).where(UserSection.section_id.in_(user.section_ids))),
        )
    if section_id is not None:
        statement = statement.where(
            User.id.in_(select(UserSection.user_id).where(UserSection.section_id == section_id))
        )
    if role is not None:
        statement = statement.where(User.role == role)
    rows, cursor = await paginate(
        session, statement, sort=User.name, id_column=User.id, params=params, descending=False
    )
    return [account_view(r) for r in rows], cursor


async def _check_sections(session: AsyncSession, user: AuthUser, section_ids: list[str]) -> list[FieldError]:
    known = set((await session.execute(select(Section.id).where(Section.site_id == user.site_id))).scalars())
    errors = []
    for i, section_id in enumerate(section_ids):
        if section_id not in known:
            errors.append(FieldError(field=f"section_ids[{i}]", message="No such section"))
        elif not _manages_all(user) and section_id not in user.section_ids:
            errors.append(FieldError(field=f"section_ids[{i}]", message="Not one of your sections"))
    return errors


async def create_account(
    session: AsyncSession, user: AuthUser, body: CreateUserRequest, *, now: datetime, app: str | None
) -> UserAccount:
    if body.role == "platform_admin":
        raise Problem("FORBIDDEN", "Mine360 platform accounts are created by the Mine360 team.")
    if not _manages_all(user) and body.role != "employee":
        # ADD-22: supervisors create employees only, never another supervisor or anyone senior.
        raise Problem("FORBIDDEN", "You can create employee accounts only. The Project Manager creates the others.")
    errors = await _check_sections(session, user, body.section_ids)
    if not body.section_ids and body.role not in SITE_WIDE_ROLES:
        errors.append(FieldError(field="section_ids", message="Choose at least one section"))
    email = (body.email or "").strip() or None
    phone = (body.phone or "").strip() or None
    phone_normalized = normalise_phone(phone) if phone else None
    if email and "@" not in email:
        errors.append(FieldError(field="email", message="Not an email address"))
    if body.password and not (email or phone):
        errors.append(FieldError(field="email", message="Give an email or phone to sign in with"))
    if (email or phone) and not body.password:
        errors.append(FieldError(field="password", message="Set a first password (at least 8 characters)"))
    if email and await session.scalar(select(User.id).where(User.email == email)):
        errors.append(FieldError(field="email", message="Already used by another account"))
    if phone_normalized and await session.scalar(select(User.id).where(User.phone_normalized == phone_normalized)):
        errors.append(FieldError(field="phone", message="Already used by another account"))
    if errors:
        raise Problem("VALIDATION_ERROR", "Check the highlighted fields.", errors)
    row = User(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, name=body.name, role=body.role,
        job=(body.job or "").strip() or None, email=email, phone=phone, phone_normalized=phone_normalized,
        password_hash=hash_password(body.password) if body.password else None, active=True, created_at=now,
    )  # fmt: skip
    session.add(row)
    await session.flush()
    for section_id in dict.fromkeys(body.section_ids):
        session.add(UserSection(user_id=row.id, section_id=section_id))
    record_audit(
        session, at=now, action="user.create", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="user", target_id=row.id,
        after={"name": row.name, "role": row.role, "section_ids": body.section_ids, "can_sign_in": row.can_sign_in},
    )  # fmt: skip
    await session.flush()
    return await _reload(session, row.id)


async def _reload(session: AsyncSession, user_id: str) -> UserAccount:
    row = (
        await session.execute(
            select(User)
            .where(User.id == user_id)
            .options(selectinload(User.sections))
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return account_view(row)


async def _managed(session: AsyncSession, user: AuthUser, user_id: str) -> User:
    row = (
        await session.execute(
            select(User)
            .where(User.id == user_id, User.site_id == user.site_id)
            .options(selectinload(User.sections))
            .with_for_update(of=User)
        )
    ).scalar_one_or_none()
    if row is None or row.role == "platform_admin" or row.deleted_at is not None:
        raise not_found("User")
    if row.id == user.id:
        raise Problem("FORBIDDEN", "You cannot change your own account here.")
    if not _manages_all(user):
        if row.role != "employee":
            raise Problem("FORBIDDEN", "You can manage employee accounts only.")
        if not any(s.section_id in user.section_ids for s in row.sections):
            raise Problem("SECTION_FORBIDDEN", "You can only manage employees of your own sections.")
    return row


async def _end_sessions(session: AsyncSession, user_id: str, now: datetime, reason: str) -> None:
    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason=reason)
    )


async def update_account(
    session: AsyncSession, user: AuthUser, user_id: str, body: UpdateUserRequest, *, now: datetime, app: str | None
) -> UserAccount:
    """ADD-22: edit name, position, job, sections and sign-in details. A supervisor keeps their
    employees employees and in their own sections."""
    row = await _managed(session, user, user_id)
    errors: list[FieldError] = []
    if body.role is not None and body.role != row.role:
        if body.role == "platform_admin":
            raise Problem("FORBIDDEN", "Mine360 platform accounts are managed by the Mine360 team.")
        if not _manages_all(user):
            raise Problem("FORBIDDEN", "Only the Project Manager changes a person's position.")
    if body.section_ids is not None:
        errors += await _check_sections(session, user, body.section_ids)
        role = body.role or row.role
        if not body.section_ids and role not in SITE_WIDE_ROLES:
            errors.append(FieldError(field="section_ids", message="Choose at least one section"))
    email = row.email if body.email is None else (body.email or None)
    phone = row.phone if body.phone is None else (body.phone or None)
    phone_normalized = normalise_phone(phone) if phone else None
    if email and "@" not in email:
        errors.append(FieldError(field="email", message="Not an email address"))
    if email and email != row.email and await session.scalar(select(User.id).where(User.email == email)):
        errors.append(FieldError(field="email", message="Already used by another account"))
    if (
        phone_normalized
        and phone_normalized != row.phone_normalized
        and await session.scalar(select(User.id).where(User.phone_normalized == phone_normalized))
    ):
        errors.append(FieldError(field="phone", message="Already used by another account"))
    if body.password and not (email or phone):
        errors.append(FieldError(field="email", message="Give an email or phone to sign in with"))
    if (email or phone) and row.password_hash is None and not body.password:
        errors.append(FieldError(field="password", message="Set a first password (at least 8 characters)"))
    if errors:
        raise Problem("VALIDATION_ERROR", "Check the highlighted fields.", errors)
    before = account_view(row).model_dump(mode="json")
    if body.name is not None:
        row.name = body.name
    if body.role is not None:
        row.role = body.role
    if body.job is not None:
        row.job = body.job or None
    row.email, row.phone, row.phone_normalized = email, phone, phone_normalized
    if not (email or phone):
        # No way to sign in any more: the person stays on rosters only.
        row.password_hash = None
        await _end_sessions(session, row.id, now, "sign_in_removed")
    elif body.password:
        if row.password_hash is not None:
            raise Problem(
                "VALIDATION_ERROR", "Use “Set a new password” for this account.", [("password", "Already set")]
            )
        row.password_hash = hash_password(body.password)
    if body.section_ids is not None:
        for link in list(row.sections):
            if link.section_id not in body.section_ids:
                await session.delete(link)
        have = {s.section_id for s in row.sections}
        for section_id in dict.fromkeys(body.section_ids):
            if section_id not in have:
                session.add(UserSection(user_id=row.id, section_id=section_id))
    if body.role is not None and body.role != before["role"]:
        await _end_sessions(session, row.id, now, "role_changed")
    await session.flush()
    after = await _reload(session, row.id)
    record_audit(
        session, at=now, action="user.update", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="user", target_id=row.id, before=before, after=after.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return after


async def delete_account(
    session: AsyncSession, user: AuthUser, user_id: str, *, now: datetime, app: str | None
) -> None:
    """ADD-22: the account disappears and can never sign in again. Shifts, reports and cash it
    appears in keep the person's name (records are never rewritten)."""
    row = await _managed(session, user, user_id)
    row.deleted_at = now
    row.active = False
    await _end_sessions(session, row.id, now, "deleted")
    record_audit(
        session, at=now, action="user.delete", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="user", target_id=row.id, before={"name": row.name, "role": row.role},
    )  # fmt: skip
    await session.flush()


async def set_active(
    session: AsyncSession, user: AuthUser, user_id: str, *, active: bool, now: datetime, app: str | None
) -> UserAccount:
    row = await _managed(session, user, user_id)
    if row.active != active:
        row.active = active
        if not active:
            await _end_sessions(session, row.id, now, "deactivated")
        record_audit(
            session, at=now, action="user.activate" if active else "user.deactivate", tenant_id=user.tenant_id,
            actor_id=user.id, actor_name=user.name, app=app, target_type="user", target_id=row.id,
        )  # fmt: skip
        await session.flush()
    return await _reload(session, row.id)


async def set_password(
    session: AsyncSession, user: AuthUser, user_id: str, body: SetPasswordRequest, *, now: datetime, app: str | None
) -> UserAccount:
    row = await _managed(session, user, user_id)
    if not (row.email or row.phone):
        raise Problem(
            "VALIDATION_ERROR", "This person has no email or phone to sign in with.", [("password", "No sign-in")]
        )
    row.password_hash = hash_password(body.password)
    await _end_sessions(session, row.id, now, "password_reset")
    record_audit(
        session, at=now, action="user.password_reset", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="user", target_id=row.id,
    )  # fmt: skip
    await session.flush()
    return await _reload(session, row.id)


# --- chat ------------------------------------------------------------------------------------------


async def _message_views(session: AsyncSession, user: AuthUser, rows: list[ChatMessage]) -> list[ChatMessageOut]:
    ids = [r.id for r in rows]
    counts: dict[str, int] = {}
    mine: set[str] = set()
    if ids:
        counts = {
            mid: int(n)
            for mid, n in await session.execute(
                select(ChatAck.message_id, func.count()).where(ChatAck.message_id.in_(ids)).group_by(ChatAck.message_id)
            )
        }
        mine = set(
            (
                await session.execute(
                    select(ChatAck.message_id).where(ChatAck.message_id.in_(ids), ChatAck.user_id == user.id)
                )
            ).scalars()
        )
    return [
        ChatMessageOut(
            id=r.id, author=ChatAuthor(id=r.author_id, name=r.author_name, role=r.author_role, job=r.author_job),
            body=r.body, sent_at=r.sent_at, ack_count=counts.get(r.id, 0), acked_by_me=r.id in mine,
            mine=r.author_id == user.id,
        )
        for r in rows
    ]  # fmt: skip


async def list_messages(
    session: AsyncSession, user: AuthUser, params: PageParams
) -> tuple[list[ChatMessageOut], str | None]:
    """Everyone at the site, newest first."""
    statement = select(ChatMessage).where(ChatMessage.site_id == user.site_id)
    rows, cursor = await paginate(session, statement, sort=ChatMessage.sent_at, id_column=ChatMessage.id, params=params)
    return await _message_views(session, user, list(rows)), cursor


async def send_message(
    session: AsyncSession, user: AuthUser, body: SendChatMessageRequest, *, now: datetime, app: str | None
) -> ChatMessageOut:
    job = await session.scalar(select(User.job).where(User.id == user.id))
    row = ChatMessage(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, author_id=user.id, author_name=user.name,
        author_role=user.role, author_job=job, body=body.body, sent_at=now,
    )  # fmt: skip
    session.add(row)
    record_audit(
        session, at=now, action="chat.send", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="chat_message", target_id=row.id,
    )  # fmt: skip
    await session.flush()
    return (await _message_views(session, user, [row]))[0]


async def _message(session: AsyncSession, user: AuthUser, message_id: str) -> ChatMessage:
    row = await session.get(ChatMessage, message_id)
    if row is None or row.site_id != user.site_id:
        raise not_found("Message")
    return row


async def acknowledge(session: AsyncSession, user: AuthUser, message_id: str, *, now: datetime) -> ChatMessageOut:
    """Once per person; acknowledging again changes nothing."""
    row = await _message(session, user, message_id)
    if await session.get(ChatAck, (row.id, user.id)) is None:
        session.add(
            ChatAck(message_id=row.id, user_id=user.id, user_name=user.name, user_role=user.role, acknowledged_at=now)
        )
        await session.flush()
    return (await _message_views(session, user, [row]))[0]


async def list_acks(session: AsyncSession, user: AuthUser, message_id: str) -> list[ChatAckOut]:
    row = await _message(session, user, message_id)
    acks = (
        await session.execute(select(ChatAck).where(ChatAck.message_id == row.id).order_by(ChatAck.acknowledged_at))
    ).scalars()
    return [
        ChatAckOut(user_id=a.user_id, name=a.user_name, role=a.user_role, acknowledged_at=a.acknowledged_at)
        for a in acks
    ]
