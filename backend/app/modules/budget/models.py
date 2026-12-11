"""Budget tables (ADD-38). A line is decided once; a rejected line stays and a new one is proposed."""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, Date, DateTime, Enum, ForeignKey, Index, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

# additions.md §L: "salaries" is paid by pay runs, never by a cash request.
BUDGET_CATEGORIES = ("fuel", "food", "parts", "ppe", "transport", "other", "salaries")
LINE_STATES = ("pending", "approved", "rejected")


class BudgetPlan(Base):
    __tablename__ = "budget_plans"
    __table_args__ = (
        CheckConstraint("ends_on >= starts_on", name="dates_in_order"),
        Index("ix_budget_plans_site_dates", "site_id", "starts_on", "ends_on"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    starts_on: Mapped[dt.date] = mapped_column(Date)
    ends_on: Mapped[dt.date] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(
        Enum("USD", "ZWG", name="currency", native_enum=False, create_constraint=True, length=3)
    )
    note: Mapped[str | None] = mapped_column(Text)
    created_by_id: Mapped[str] = mapped_column(String(64))
    created_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class BudgetLine(Base):
    __tablename__ = "budget_lines"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    plan_id: Mapped[str] = mapped_column(ForeignKey("budget_plans.id"), index=True)
    category: Mapped[str] = mapped_column(
        Enum(*BUDGET_CATEGORIES, name="budget_category", native_enum=False, create_constraint=True, length=16)
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    state: Mapped[str] = mapped_column(
        Enum(*LINE_STATES, name="budget_line_state", native_enum=False, create_constraint=True, length=16)
    )
    proposed_by_id: Mapped[str] = mapped_column(String(64))
    proposed_by_name: Mapped[str] = mapped_column(Text)
    proposed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decided_by_id: Mapped[str | None] = mapped_column(String(64))
    decided_by_name: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_note: Mapped[str | None] = mapped_column(Text)
