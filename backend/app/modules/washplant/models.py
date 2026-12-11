"""Wash plant targets and clean production tables (additions.md Phase 4, CQ-74).

Mock: packages/mocks/src/wash-plant.ts and handlers/wash-plant.ts.
"""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, Date, DateTime, Enum, Float, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

LIMIT_FACTORS = ("stockpile", "throughput", "loading_capacity")
WEIGHING_KINDS = ("concentrate", "gold_recovered", "cleaned_gold")


class WashPlantSettings(Base):
    """ADD-69: the plant's figures per site. Null = "Not configured"; versioned for optimistic locking."""

    __tablename__ = "wash_plant_settings"

    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    throughput_tph: Mapped[float | None] = mapped_column(Float)
    loading_capacity_tph: Mapped[float | None] = mapped_column(Float)
    planned_stoppage_h: Mapped[float | None] = mapped_column(Float)
    recovery_pct: Mapped[float | None] = mapped_column(Float)
    version: Mapped[int] = mapped_column(Integer)
    updated_by_name: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WashPlantTarget(Base):
    """ADD-69: one target per shift, with the limiting factor as it stood when set."""

    __tablename__ = "wash_plant_targets"
    __table_args__ = (CheckConstraint("planned_processed_t <= planned_feed_t", name="processed_within_feed"),)

    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    date: Mapped[dt.date] = mapped_column(Date, index=True)
    pile_id: Mapped[str] = mapped_column(ForeignKey("stockpiles.id"))
    planned_feed_t: Mapped[float] = mapped_column(Float)
    planned_processed_t: Mapped[float] = mapped_column(Float)
    note: Mapped[str | None] = mapped_column(Text)
    limiting_factor: Mapped[str | None] = mapped_column(
        Enum(*LIMIT_FACTORS, name="wash_plant_limit_factor", native_enum=False, create_constraint=True, length=24)
    )
    max_processable_t: Mapped[float | None] = mapped_column(Float)
    set_by_id: Mapped[str] = mapped_column(String(64))
    set_by_name: Mapped[str] = mapped_column(Text)
    set_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class CleanProduction(Base):
    """ADD-70: gold recovery and cleaning linked to wash plant runs. No purity, sale value or smelting.
    people = [{id, name}]; run_ids = [wash plant run id]."""

    __tablename__ = "clean_production"
    __table_args__ = (
        CheckConstraint("received_by_id IS NULL OR received_by_id <> released_by_id", name="handover_two_people"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    planned_date: Mapped[dt.date] = mapped_column(Date, index=True)
    planned_start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    people: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    run_ids: Mapped[list[str]] = mapped_column(JSONB)
    source_material: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    interruptions: Mapped[str | None] = mapped_column(Text)
    explanation: Mapped[str | None] = mapped_column(Text)
    released_by_id: Mapped[str | None] = mapped_column(String(64))
    released_by_name: Mapped[str | None] = mapped_column(Text)
    received_by_id: Mapped[str | None] = mapped_column(String(64))
    received_by_name: Mapped[str | None] = mapped_column(Text)
    handed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    destination: Mapped[str | None] = mapped_column(Text)
    planned_by_id: Mapped[str] = mapped_column(String(64))
    planned_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class CleanWeighing(Base):
    """ADD-70: concentrate (kg), gold recovered and cleaned gold (g) as separate measurements. The one
    who verifies is never the one who weighed (also a DB CHECK)."""

    __tablename__ = "clean_weighings"
    __table_args__ = (
        CheckConstraint("verified_by_id IS NULL OR verified_by_id <> weighed_by_id", name="verify_two_people"),
        CheckConstraint("quantity >= 0", name="quantity_not_negative"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    clean_production_id: Mapped[str] = mapped_column(ForeignKey("clean_production.id"), index=True)
    kind: Mapped[str] = mapped_column(
        Enum(*WEIGHING_KINDS, name="clean_weighing_kind", native_enum=False, create_constraint=True, length=16)
    )
    quantity: Mapped[float] = mapped_column(Float)
    unit: Mapped[str] = mapped_column(String(4))
    method: Mapped[str] = mapped_column(Text)
    place: Mapped[str | None] = mapped_column(Text)
    evidence: Mapped[str | None] = mapped_column(Text)
    weighed_by_id: Mapped[str] = mapped_column(String(64))
    weighed_by_name: Mapped[str] = mapped_column(Text)
    weighed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    verified_by_id: Mapped[str | None] = mapped_column(String(64))
    verified_by_name: Mapped[str | None] = mapped_column(Text)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
