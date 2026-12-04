"""Notifications. Audience: one user, or a role (optionally within a section)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Enum, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

SEVERITIES = ("info", "warning", "critical")


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_site_created", "site_id", "created_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    kind: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    severity: Mapped[str] = mapped_column(
        Enum(*SEVERITIES, name="notification_severity", native_enum=False, create_constraint=True, length=16)
    )
    link: Mapped[str | None] = mapped_column(Text)
    recipient_user_id: Mapped[str | None] = mapped_column(String(64), index=True)
    recipient_role: Mapped[str | None] = mapped_column(String(32))
    section_id: Mapped[str | None] = mapped_column(String(64))
    # Stable key so evaluators and retries never raise the same alert twice.
    dedupe_key: Mapped[str | None] = mapped_column(String(200), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    acked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    acked_by_name: Mapped[str | None] = mapped_column(Text)
