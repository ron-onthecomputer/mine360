"""Planning tables (ADD-43, ADD-44, ADD-48, ADD-51). Mock: packages/mocks/src/planning.ts."""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, Date, DateTime, Enum, Float, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class OreGrading(Base):
    """ADD-43: what the geologist said about a work area for a date. A later grading of the same area
    and date replaces it for planning and release; the earlier one is kept (history)."""

    __tablename__ = "ore_gradings"
    __table_args__ = (
        CheckConstraint("sand_pct >= 0 AND sand_pct <= 100", name="sand_pct_range"),
        CheckConstraint("grade_g_per_t >= 0", name="grade_not_negative"),
        Index("ix_ore_gradings_site_date_area", "site_id", "date", "work_area_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    date: Mapped[dt.date] = mapped_column(Date)
    work_area_id: Mapped[str] = mapped_column(ForeignKey("geofences.id"))
    work_area_name: Mapped[str] = mapped_column(Text)
    sand_pct: Mapped[float] = mapped_column(Float)
    grade_g_per_t: Mapped[float] = mapped_column(Float)
    label: Mapped[str] = mapped_column(
        Enum("high", "low", name="ore_grade_label", native_enum=False, create_constraint=True, length=8)
    )
    geologist_name: Mapped[str] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    entered_by_id: Mapped[str] = mapped_column(String(64))
    entered_by_name: Mapped[str] = mapped_column(Text)
    entered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DailyPlan(Base):
    """ADD-44, ADD-51: a day's plan. fuel_lines = [{equipment_id, fuel_l, oil_l, grease_kg}];
    area_lines = [{work_area_id, planned_t}]. Replaced as a whole until the day is over."""

    __tablename__ = "daily_plans"
    __table_args__ = (UniqueConstraint("site_id", "date"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    date: Mapped[dt.date] = mapped_column(Date)
    note: Mapped[str | None] = mapped_column(Text)
    fuel_lines: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    area_lines: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    set_by_id: Mapped[str] = mapped_column(String(64))
    set_by_name: Mapped[str] = mapped_column(Text)
    set_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DeploymentTaskPlan(Base):
    """ADD-48: the excavator's tasks during a deployment: [{id, kind, other_text, from_at, to_at}]."""

    __tablename__ = "deployment_task_plans"

    deployment_id: Mapped[str] = mapped_column(ForeignKey("deployments.id"), primary_key=True)
    tasks: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    set_by_id: Mapped[str] = mapped_column(String(64))
    set_by_name: Mapped[str] = mapped_column(Text)
    set_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
