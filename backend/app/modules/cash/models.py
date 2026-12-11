"""Cash tables (spec §10.2 cash). Events are append-only; balances are derived from them."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

CASH_STATES = ("requested", "approved", "rejected", "released", "partially_accounted", "accounted", "closed")
RECEIPT_STATUSES = ("submitted", "verified", "rejected")
CURRENCIES = ("USD", "ZWG")


def _money() -> Numeric[Decimal]:
    return Numeric(12, 2)


def _currency() -> Enum:
    return Enum(*CURRENCIES, name="currency", native_enum=False, create_constraint=True, length=3)


class CashRequest(Base):
    __tablename__ = "cash_requests"
    __table_args__ = (Index("ix_cash_requests_site_activity", "site_id", "last_activity_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"))
    requested_by_id: Mapped[str] = mapped_column(String(64), index=True)
    requested_by_name: Mapped[str] = mapped_column(Text)
    purpose: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(_money())
    currency: Mapped[str] = mapped_column(_currency())
    state: Mapped[str] = mapped_column(
        Enum(*CASH_STATES, name="cash_state", native_enum=False, create_constraint=True, length=24)
    )
    released: Mapped[Decimal] = mapped_column(_money())
    returned: Mapped[Decimal] = mapped_column(_money())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_activity_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # ADD-39 (CQ-67): the budget category, the line the request counts against (if any) and the
    # check made when it was requested (CashBudgetCheck as JSON). Null for requests before budgets.
    category: Mapped[str | None] = mapped_column(String(16))
    budget_line_id: Mapped[str | None] = mapped_column(ForeignKey("budget_lines.id"), index=True)
    budget_check: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # ADD-60…63 (CQ-72): the supplier, items and charges, the current version and the approval
    # assessment (required, reason, totals in USD, rate, requests counted with it, blocked reason).
    # The approvals themselves are the approval_given / approved events of the current version.
    supplier: Mapped[str | None] = mapped_column(Text)
    lines: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)
    charges: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    approval: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # ADD-64 (CQ-73): cash handed to a person, or paid to the supplier with a payment reference.
    fulfilment: Mapped[str] = mapped_column(String(16), default="cash_release", server_default="cash_release")
    payment_reference: Mapped[str | None] = mapped_column(Text)
    # additions.md §L (CQ-82): changes after release (linked amendments: extra amount, new total, their
    # own approvals) and proposals to close quantities that will never be delivered. Lists, newest last.
    amendments: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)
    closures: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)


class CashDelivery(Base):
    """ADD-65 (CQ-73): goods delivered on site, then checked by a different person (the Site manager).

    lines: [{line_index, quantity}]; received_lines: [{line_index, accepted, damaged, short}].
    """

    __tablename__ = "cash_deliveries"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    cash_request_id: Mapped[str] = mapped_column(ForeignKey("cash_requests.id"), index=True)
    delivered_by_id: Mapped[str] = mapped_column(String(64))
    delivered_by_name: Mapped[str] = mapped_column(Text)
    delivered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    note: Mapped[str | None] = mapped_column(Text)
    lines: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    received_by_id: Mapped[str | None] = mapped_column(String(64))
    received_by_name: Mapped[str | None] = mapped_column(Text)
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    received_note: Mapped[str | None] = mapped_column(Text)
    received_lines: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)


class ExchangeRate(Base):
    """ADD-62a (CQ-72): a ZWG per USD rate for a day, from the RBZ daily sheet. Append-only."""

    __tablename__ = "exchange_rates"
    __table_args__ = (Index("ix_exchange_rates_site_date", "site_id", "rate_date"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    rate_date: Mapped[date] = mapped_column(Date)
    zwg_per_usd: Mapped[Decimal] = mapped_column(Numeric(14, 6))
    source: Mapped[str] = mapped_column(Text)
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class CashEvent(Base):
    """requested | approved | rejected | released | receipt_submitted | receipt_verified |
    receipt_rejected | balance_returned | closed"""

    __tablename__ = "cash_events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    cash_request_id: Mapped[str] = mapped_column(ForeignKey("cash_requests.id"), index=True)
    kind: Mapped[str] = mapped_column(String(32))
    amount: Mapped[Decimal | None] = mapped_column(_money())
    currency: Mapped[str | None] = mapped_column(_currency())
    actor_id: Mapped[str] = mapped_column(String(64))
    actor_name: Mapped[str] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    note: Mapped[str | None] = mapped_column(Text)
    position: Mapped[int] = mapped_column(default=0)
    # CQ-72: the version an approval or revision applies to, and what a revision changed (ADD-63, ADD-67).
    version: Mapped[int | None] = mapped_column(Integer)
    changes: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)


class Receipt(Base):
    __tablename__ = "receipts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    cash_request_id: Mapped[str] = mapped_column(ForeignKey("cash_requests.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(_money())
    currency: Mapped[str] = mapped_column(_currency())
    file_key: Mapped[str] = mapped_column(String(128))
    # ADD-28: a receipt or a supplier's invoice (PDF or photo).
    kind: Mapped[str] = mapped_column(String(16), default="receipt", server_default="receipt")
    status: Mapped[str] = mapped_column(
        Enum(*RECEIPT_STATUSES, name="receipt_status", native_enum=False, create_constraint=True, length=16)
    )
    submitted_by_id: Mapped[str] = mapped_column(String(64))
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    verified_by_name: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SplitAttempt(Base):
    """ADD-62 (additions.md §L): a new request refused because it would split an open purchase.
    Kept so repeated attempts reach the executives (the fifth in 30 days). Append-only."""

    __tablename__ = "cash_split_attempts"
    __table_args__ = (Index("ix_cash_split_attempts_user_at", "site_id", "user_id", "attempted_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    user_id: Mapped[str] = mapped_column(String(64))
    user_name: Mapped[str] = mapped_column(Text)
    attempted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    category: Mapped[str] = mapped_column(String(16))
    supplier: Mapped[str | None] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(_money())
    currency: Mapped[str] = mapped_column(String(3))
    open_request_id: Mapped[str] = mapped_column(ForeignKey("cash_requests.id"))


class SupplierObligation(Base):
    """additions.md §L (CQ-82): what a supplier still owes on a request: a replacement, a refund or a
    credit. It stays open until settled (or waived by an executive); a closing note never clears it."""

    __tablename__ = "supplier_obligations"
    __table_args__ = (
        CheckConstraint("kind IN ('replacement', 'refund', 'credit')", name="kind"),
        CheckConstraint("status IN ('open', 'settled', 'waived')", name="status"),
        CheckConstraint(
            "settlement IS NULL OR settlement IN ('replaced', 'refunded', 'credited', 'waived')", name="settlement"
        ),
        CheckConstraint("amount IS NULL OR amount > 0", name="amount_positive"),
        CheckConstraint("quantity IS NULL OR quantity > 0", name="quantity_positive"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    cash_request_id: Mapped[str] = mapped_column(ForeignKey("cash_requests.id"), index=True)
    supplier: Mapped[str | None] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(16))
    line_index: Mapped[int | None] = mapped_column(Integer)
    quantity: Mapped[float | None] = mapped_column(Float)
    amount: Mapped[Decimal | None] = mapped_column(_money())
    currency: Mapped[str] = mapped_column(String(3))
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16))
    raised_by_id: Mapped[str] = mapped_column(String(64))
    raised_by_name: Mapped[str] = mapped_column(Text)
    raised_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    settlement: Mapped[str | None] = mapped_column(String(16))
    settled_by_name: Mapped[str | None] = mapped_column(Text)
    settled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    settlement_note: Mapped[str | None] = mapped_column(Text)
    settlement_reference: Mapped[str | None] = mapped_column(Text)
    # A refund handed to the cashier goes into site cash (the cash book).
    into_site_cash: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
