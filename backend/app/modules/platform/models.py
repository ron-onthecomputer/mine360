"""Platform-team tables: feature flags and platform state (last backup)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class FeatureFlag(Base):
    __tablename__ = "feature_flags"
    __table_args__ = (
        CheckConstraint("scope IN ('global', 'tenant')", name="scope"),
        CheckConstraint("(scope = 'global') = (tenant_id IS NULL)", name="scope_tenant"),
    )

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text)
    enabled: Mapped[bool] = mapped_column(Boolean)
    scope: Mapped[str] = mapped_column(String(16))
    tenant_id: Mapped[str | None] = mapped_column(ForeignKey("tenants.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_by_name: Mapped[str] = mapped_column(Text)


class PlatformState(Base):
    """A single row (id = 1). The nightly backup job writes last_backup_at (docs/runbook-backend.md)."""

    __tablename__ = "platform_state"
    __table_args__ = (CheckConstraint("id = 1", name="single_row"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    last_backup_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
