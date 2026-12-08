"""Cash tables (spec §10.2 cash). Events are append-only; balances are derived from them."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import DateTime, Enum, ForeignKey, Index, Numeric, String, Text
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
