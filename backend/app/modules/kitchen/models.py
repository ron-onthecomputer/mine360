"""Kitchen tables (additions.md Phase 7, CQ-77). Mock: packages/mocks/src/kitchen.ts, handlers/kitchen.ts."""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class KitchenItem(Base):
    """ADD-72: a stock item; a null price is "Price not configured". The balance comes from the ledger."""

    __tablename__ = "kitchen_items"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    name: Mapped[str] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(String(16))
    currency: Mapped[str] = mapped_column(String(3))
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    active: Mapped[bool] = mapped_column(Boolean)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class KitchenMovement(Base):
    """ADD-72: a receipt, an issue or a count (append-only). A count records the balance found."""

    __tablename__ = "kitchen_movements"
    __table_args__ = (
        CheckConstraint("kind IN ('receipt', 'issue', 'count')", name="kind"),
        CheckConstraint("quantity >= 0", name="quantity_not_negative"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    item_id: Mapped[str] = mapped_column(ForeignKey("kitchen_items.id"), index=True)
    kind: Mapped[str] = mapped_column(String(8))
    quantity: Mapped[float] = mapped_column(Float)
    date: Mapped[dt.date] = mapped_column(Date)
    note: Mapped[str | None] = mapped_column(Text)
    meal_plan_id: Mapped[str | None] = mapped_column(String(64))
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class KitchenMealPlan(Base):
    """ADD-71: one meal for a date. ingredients = [{item_id, quantity}]; actuals = {served,
    leftover_portions, waste_kg, reason, recorded_by_name, recorded_at} once recorded."""

    __tablename__ = "kitchen_meal_plans"
    __table_args__ = (
        CheckConstraint("meal IN ('breakfast', 'lunch', 'supper', 'other')", name="meal"),
        Index(
            "uq_kitchen_meal_plans_date_meal",
            "site_id",
            "date",
            "meal",
            unique=True,
            postgresql_where=text("meal <> 'other'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    date: Mapped[dt.date] = mapped_column(Date, index=True)
    meal: Mapped[str] = mapped_column(String(16))
    meal_label: Mapped[str | None] = mapped_column(Text)
    visitors: Mapped[int] = mapped_column(Integer)
    contractors: Mapped[int] = mapped_column(Integer)
    planned_portions: Mapped[int] = mapped_column(Integer)
    menu: Mapped[str] = mapped_column(Text)
    cook_name: Mapped[str] = mapped_column(Text)
    ingredients: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    issued_by_name: Mapped[str | None] = mapped_column(Text)
    issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # additions.md §L (CQ-85): the cook confirms what reached the kitchen (store issue → kitchen receipt).
    received_by_name: Mapped[str | None] = mapped_column(Text)
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    receipt_note: Mapped[str | None] = mapped_column(Text)
    actuals: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    planned_by_id: Mapped[str] = mapped_column(String(64))
    planned_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
