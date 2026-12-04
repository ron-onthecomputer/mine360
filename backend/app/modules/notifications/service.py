"""Raising notifications from other modules' services."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import ColumnElement, and_, or_, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.errors import not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.modules.notifications.models import Notification
from app.modules.notifications.schemas import NotificationOut


async def notify(
    session: AsyncSession,
    *,
    tenant_id: str,
    site_id: str,
    kind: str,
    title: str,
    body: str,
    severity: str,
    now: datetime,
    link: str | None = None,
    recipient_user_id: str | None = None,
    recipient_role: str | None = None,
    section_id: str | None = None,
    dedupe_key: str | None = None,
) -> Notification:
    """Adds a notification to the caller's transaction. With a dedupe_key, an existing one is reused."""
    if dedupe_key is not None:
        existing = (
            await session.execute(select(Notification).where(Notification.dedupe_key == dedupe_key))
        ).scalar_one_or_none()
        if existing is not None:
            return existing
    notification = Notification(
        id=new_id(),
        tenant_id=tenant_id,
        site_id=site_id,
        kind=kind,
        title=title,
        body=body,
        severity=severity,
        link=link,
        recipient_user_id=recipient_user_id,
        recipient_role=recipient_role,
        section_id=section_id,
        dedupe_key=dedupe_key,
        created_at=now,
    )
    session.add(notification)
    return notification


# --- reading and acknowledging ---------------------------------------------------------------------

MANAGEMENT_EXCLUDED_ROLES = ("employee", "platform_admin")


def view(notification: Notification) -> NotificationOut:
    return NotificationOut(
        id=notification.id,
        kind=notification.kind,
        title=notification.title,
        body=notification.body,
        severity=notification.severity,
        link=notification.link,
        created_at=notification.created_at,
        acked_at=notification.acked_at,
    )


def visible_to(user: AuthUser) -> ColumnElement[bool]:
    """Who sees a notification: its addressee; otherwise management and section staff by role and
    section. Employees and the platform team only see what is addressed to them personally."""
    addressed = Notification.recipient_user_id == user.id
    if user.role in MANAGEMENT_EXCLUDED_ROLES:
        return addressed
    role_ok = or_(Notification.recipient_role.is_(None), Notification.recipient_role == user.role)
    section_ok = (
        true()
        if user.site_wide
        else or_(Notification.section_id.is_(None), Notification.section_id.in_(user.section_ids))
    )
    return or_(addressed, and_(Notification.recipient_user_id.is_(None), role_ok, section_ok))


async def list_notifications(
    session: AsyncSession, user: AuthUser, params: PageParams
) -> tuple[list[NotificationOut], str | None]:
    statement = select(Notification).where(Notification.site_id == user.site_id, visible_to(user))
    rows, cursor = await paginate(
        session, statement, sort=Notification.created_at, id_column=Notification.id, params=params
    )
    return [view(n) for n in rows], cursor


async def acknowledge(session: AsyncSession, user: AuthUser, notification_id: str, *, now: datetime) -> NotificationOut:
    """Records who acknowledged it and when; the first acknowledgement is kept."""
    notification = (
        await session.execute(
            select(Notification)
            .where(Notification.id == notification_id, Notification.site_id == user.site_id, visible_to(user))
            .with_for_update()
        )
    ).scalar_one_or_none()
    if notification is None:
        raise not_found("Notification")
    if notification.acked_at is None:
        notification.acked_at = now
        notification.acked_by_name = user.name
        record_audit(
            session, at=now, action="notification.ack", tenant_id=user.tenant_id, actor_id=user.id,
            actor_name=user.name, target_type="notification", target_id=notification.id,
        )  # fmt: skip
    await session.flush()
    return view(notification)
