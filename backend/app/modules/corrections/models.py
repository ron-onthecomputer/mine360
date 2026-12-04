"""Correction requests (spec §10.2 corrections)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, Enum, ForeignKey, Index, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

DECISIONS = ("pending", "accepted", "rejected")


class Correction(Base):
    __tablename__ = "corrections"
    __table_args__ = (
        # INV-21: four eyes — a requester never decides their own request.
        CheckConstraint("decided_by_id IS NULL OR decided_by_id <> requested_by_id", name="four_eyes"),
        Index("ix_corrections_target", "target_type", "target_id"),
        # One open request per field of a record.
        Index(
            "uq_corrections_pending_field",
            "target_type",
            "target_id",
            "field",
            unique=True,
            postgresql_where=text("decision = 'pending'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    target_type: Mapped[str] = mapped_column(String(32))
    target_id: Mapped[str] = mapped_column(String(64))
    # The section that owns the record (scope), when it has one.
    section_id: Mapped[str | None] = mapped_column(String(64))
    field: Mapped[str] = mapped_column(String(64))
    # ADD-09: a readable name for the record ("EX 01 · Work started"), fixed when requested.
    target_label: Mapped[str | None] = mapped_column(Text)
    old_value: Mapped[Any] = mapped_column(JSONB(none_as_null=False))
    new_value: Mapped[Any] = mapped_column(JSONB(none_as_null=False))
    reason: Mapped[str] = mapped_column(Text)
    requested_by_id: Mapped[str] = mapped_column(String(64))
    requested_by_name: Mapped[str] = mapped_column(Text)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decision: Mapped[str] = mapped_column(
        Enum(*DECISIONS, name="correction_decision", native_enum=False, create_constraint=True, length=16)
    )
    decided_by_id: Mapped[str | None] = mapped_column(String(64))
    decided_by_name: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_note: Mapped[str | None] = mapped_column(Text)
