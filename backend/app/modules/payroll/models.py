"""Payroll tables (additions.md Phase 8, CQ-78). Mock: packages/mocks/src/payroll.ts, handlers/payroll.ts."""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class PayTerms(Base):
    """ADD-73: what an employee is paid from a date; new terms close the previous ones."""

    __tablename__ = "pay_terms"
    __table_args__ = (
        CheckConstraint("basis IN ('hourly', 'daily', 'monthly', 'output')", name="basis"),
        CheckConstraint("rate > 0", name="rate_positive"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    employee_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    employee_name: Mapped[str] = mapped_column(Text)
    basis: Mapped[str] = mapped_column(String(8))
    currency: Mapped[str] = mapped_column(String(3))
    rate: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    output_unit: Mapped[str | None] = mapped_column(String(16))
    effective_from: Mapped[dt.date] = mapped_column(Date)
    effective_to: Mapped[dt.date | None] = mapped_column(Date)
    set_by_name: Mapped[str] = mapped_column(Text)
    set_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PayRun(Base):
    """ADD-74: a period's pay. snapshot = base pay per employee as calculated (recalculated on request
    before approval); history = [{kind, actor_name, at, note}]. The approver never prepared it."""

    __tablename__ = "pay_runs"
    __table_args__ = (
        CheckConstraint("approved_by_id IS NULL OR approved_by_id <> prepared_by_id", name="approver_not_preparer"),
        CheckConstraint("period_to >= period_from", name="period_order"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    period_from: Mapped[dt.date] = mapped_column(Date)
    period_to: Mapped[dt.date] = mapped_column(Date)
    version: Mapped[int] = mapped_column(Integer)
    snapshot: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    prepared_by_id: Mapped[str] = mapped_column(String(64))
    prepared_by_name: Mapped[str] = mapped_column(Text)
    prepared_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    approved_by_id: Mapped[str | None] = mapped_column(String(64))
    approved_by_name: Mapped[str | None] = mapped_column(Text)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    history: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    # additions.md §L: the approvals given to the current version [{by_id, by_name, at, version}];
    # above the limit two different executives approve. Cleared when the run changes.
    approvals: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default="[]")


class PayAdjustment(Base):
    """ADD-74: overtime and allowances add; advances and deductions take away (append-only)."""

    __tablename__ = "pay_adjustments"
    __table_args__ = (
        CheckConstraint("kind IN ('overtime', 'allowance', 'advance', 'deduction')", name="kind"),
        CheckConstraint("amount > 0", name="amount_positive"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("pay_runs.id"), index=True)
    employee_id: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(16))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3))
    note: Mapped[str] = mapped_column(Text)
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PayPayment(Base):
    """ADD-74: pay handed over or transferred, with its reference (append-only)."""

    __tablename__ = "pay_payments"
    __table_args__ = (
        CheckConstraint("method IN ('cash', 'bank_transfer', 'mobile_money')", name="method"),
        CheckConstraint("amount > 0", name="amount_positive"),
        CheckConstraint("funding_source IN ('site_cash', 'head_office')", name="funding_source"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("pay_runs.id"), index=True)
    employee_id: Mapped[str] = mapped_column(String(64))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3))
    date: Mapped[dt.date] = mapped_column(Date)
    reference: Mapped[str] = mapped_column(Text)
    method: Mapped[str] = mapped_column(String(16))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # additions.md §L: who paid and where the money came from. Site cash reduces the cash book;
    # head office does not.
    funding_source: Mapped[str] = mapped_column(String(16), default="head_office", server_default="head_office")
    paid_by_name: Mapped[str] = mapped_column(Text, default="", server_default="")
