"""Cost entries and gold sales: append-only (changes are corrections, INV-21)."""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Date, DateTime, Enum, Float, ForeignKey, Index, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

COST_CATEGORIES = ("hire", "running", "fuel", "wages", "other")


class CostEntry(Base):
    """ADD-29: one day's cost (equipment hire, running costs, fuel, wages, other)."""

    __tablename__ = "cost_entries"
    __table_args__ = (Index("ix_cost_entries_site_date", "site_id", "date"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    date: Mapped[dt.date] = mapped_column(Date)
    category: Mapped[str] = mapped_column(
        Enum(*COST_CATEGORIES, name="cost_category", native_enum=False, create_constraint=True, length=16)
    )
    description: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3))
    equipment_id: Mapped[str | None] = mapped_column(ForeignKey("equipment.id"))
    equipment_code: Mapped[str | None] = mapped_column(String(32))
    supplier: Mapped[str | None] = mapped_column(Text)
    rate_basis: Mapped[str | None] = mapped_column(String(8))
    quantity: Mapped[float | None] = mapped_column(Float)
    invoice_ref: Mapped[str | None] = mapped_column(Text)
    # Paid from this cash request: its receipts are not counted a second time in the P&L (ADD-30).
    cash_request_id: Mapped[str | None] = mapped_column(ForeignKey("cash_requests.id"))
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class GoldSale(Base):
    """ADD-30: income is gold sold, entered by management (the camera never counts gold, INV-16)."""

    __tablename__ = "gold_sales"
    __table_args__ = (Index("ix_gold_sales_site_date", "site_id", "date"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    date: Mapped[dt.date] = mapped_column(Date)
    grams: Mapped[float] = mapped_column(Float)
    price_per_g: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3))
    buyer: Mapped[str | None] = mapped_column(Text)
    reference: Mapped[str | None] = mapped_column(Text)
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
