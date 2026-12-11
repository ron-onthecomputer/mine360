"""Hire agreement tables (additions.md Phase 6, CQ-76). Mock: packages/mocks/src/hire.ts, handlers/hire.ts."""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class HireAgreement(Base):
    """ADD-78: one machine's hire agreement. Chargeable time follows its rules; one active per machine."""

    __tablename__ = "hire_agreements"
    __table_args__ = (
        CheckConstraint("rate_basis IN ('hourly', 'daily', 'weekly', 'other')", name="rate_basis"),
        CheckConstraint("standby_rule IN ('not_charged', 'full_rate', 'part_rate')", name="standby_rule"),
        CheckConstraint("breakdown_rule IN ('not_charged', 'charged')", name="breakdown_rule"),
        CheckConstraint("fuel_by IN ('owner', 'site') AND maintenance_by IN ('owner', 'site')", name="parties"),
        CheckConstraint("status IN ('active', 'ended')", name="status"),
        CheckConstraint("standby_rule <> 'part_rate' OR standby_pct IS NOT NULL", name="part_rate_has_pct"),
        CheckConstraint("rate > 0", name="rate_positive"),
        Index(
            "uq_hire_agreements_active_machine", "equipment_id", unique=True, postgresql_where=text("status = 'active'")
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    equipment_id: Mapped[str] = mapped_column(ForeignKey("equipment.id"))
    equipment_code: Mapped[str] = mapped_column(Text)
    supplier: Mapped[str] = mapped_column(Text)
    reference: Mapped[str] = mapped_column(Text)
    document: Mapped[str | None] = mapped_column(Text)
    starts_on: Mapped[dt.date] = mapped_column(Date)
    ends_on: Mapped[dt.date | None] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(String(3))
    rate: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    rate_basis: Mapped[str] = mapped_column(String(8))
    rate_basis_note: Mapped[str | None] = mapped_column(Text)
    minimum_hours_per_day: Mapped[float | None] = mapped_column(Float)
    standby_rule: Mapped[str] = mapped_column(String(16))
    standby_pct: Mapped[float | None] = mapped_column(Float)
    breakdown_rule: Mapped[str] = mapped_column(String(16))
    overtime_rule: Mapped[str | None] = mapped_column(Text)
    fuel_by: Mapped[str] = mapped_column(String(8))
    maintenance_by: Mapped[str] = mapped_column(String(8))
    opening_meter_h: Mapped[float | None] = mapped_column(Float)
    closing_meter_h: Mapped[float | None] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(8))
    created_by_id: Mapped[str] = mapped_column(String(64))
    created_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class HireTimeEntry(Base):
    """ADD-78: one day on a hired machine; a different person verifies it (also a DB CHECK)."""

    __tablename__ = "hire_time_entries"
    __table_args__ = (
        UniqueConstraint("agreement_id", "date", name="uq_hire_time_entries_agreement_date"),
        CheckConstraint("verified_by_id IS NULL OR verified_by_id <> recorded_by_id", name="verify_two_people"),
        CheckConstraint("working_h >= 0 AND standby_h >= 0 AND breakdown_h >= 0", name="hours_not_negative"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    agreement_id: Mapped[str] = mapped_column(ForeignKey("hire_agreements.id"), index=True)
    date: Mapped[dt.date] = mapped_column(Date)
    meter_start_h: Mapped[float | None] = mapped_column(Float)
    meter_end_h: Mapped[float | None] = mapped_column(Float)
    working_h: Mapped[float] = mapped_column(Float)
    standby_h: Mapped[float] = mapped_column(Float)
    breakdown_h: Mapped[float] = mapped_column(Float)
    note: Mapped[str | None] = mapped_column(Text)
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    verified_by_id: Mapped[str | None] = mapped_column(String(64))
    verified_by_name: Mapped[str | None] = mapped_column(Text)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class HireMoney(Base):
    """ADD-78: a supplier invoice or a payment against the agreement (append-only)."""

    __tablename__ = "hire_money"
    __table_args__ = (
        CheckConstraint("kind IN ('invoice', 'payment')", name="kind"),
        CheckConstraint("amount > 0", name="amount_positive"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    agreement_id: Mapped[str] = mapped_column(ForeignKey("hire_agreements.id"), index=True)
    kind: Mapped[str] = mapped_column(String(8))
    reference: Mapped[str] = mapped_column(Text)
    date: Mapped[dt.date] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3))
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class HireOvertimeTerms(Base):
    """additions.md §L (CQ-86): an agreement's structured overtime terms from a date (append-only; the
    newest terms in force on a day apply). Hours beyond the included hours a day are overtime, counted
    on the agreed basis, rounded up as agreed and charged at a rate or a multiple of the normal rate."""

    __tablename__ = "hire_overtime_terms"
    __table_args__ = (
        CheckConstraint("hours_basis IN ('working', 'chargeable')", name="hours_basis"),
        CheckConstraint("rounding IN ('none', 'quarter_hour', 'half_hour', 'hour')", name="rounding"),
        CheckConstraint("included_hours_per_day > 0 AND included_hours_per_day <= 24", name="included_hours"),
        CheckConstraint(
            "(overtime_rate IS NOT NULL AND multiplier IS NULL) OR (overtime_rate IS NULL AND multiplier IS NOT NULL)",
            name="rate_or_multiplier",
        ),
        CheckConstraint("overtime_rate IS NULL OR overtime_rate > 0", name="rate_positive"),
        CheckConstraint("multiplier IS NULL OR multiplier > 0", name="multiplier_positive"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    agreement_id: Mapped[str] = mapped_column(ForeignKey("hire_agreements.id"), index=True)
    effective_from: Mapped[dt.date] = mapped_column(Date)
    included_hours_per_day: Mapped[float] = mapped_column(Float)
    hours_basis: Mapped[str] = mapped_column(String(16))
    overtime_rate: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    multiplier: Mapped[float | None] = mapped_column(Float)
    rounding: Mapped[str] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(Text)
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
