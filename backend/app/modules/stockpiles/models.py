"""Stockpile tables (ADD-46, ADD-47, ADD-49). Mock: packages/mocks/src/stockpiles.ts, handlers/stockpiles.ts."""

from __future__ import annotations

import datetime as dt
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, Enum, Float, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class Stockpile(Base):
    """ADD-46: a named pile of High or Low grade ore. An archived pile takes no more trips."""

    __tablename__ = "stockpiles"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    name: Mapped[str] = mapped_column(Text)
    grade: Mapped[str] = mapped_column(
        Enum("high", "low", name="stockpile_grade", native_enum=False, create_constraint=True, length=8)
    )
    active: Mapped[bool] = mapped_column(Boolean)
    created_by_id: Mapped[str] = mapped_column(String(64))
    created_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class TripCount(Base):
    """ADD-49: one tap of "+1 trip" or "Undo last" (a reversal, never an edit). client_id makes an
    outbox resend harmless (INV-22); tapped_at is the phone's time of the tap."""

    __tablename__ = "trip_counts"
    __table_args__ = (
        CheckConstraint("kind = 'trip' OR reverses_id IS NOT NULL", name="undo_reverses"),
        Index("ix_trip_counts_site_tapped", "site_id", "tapped_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    client_id: Mapped[str] = mapped_column(String(64), unique=True)
    pile_id: Mapped[str] = mapped_column(ForeignKey("stockpiles.id"))
    kind: Mapped[str] = mapped_column(
        Enum("trip", "undo", name="trip_count_kind", native_enum=False, create_constraint=True, length=8)
    )
    reverses_id: Mapped[str | None] = mapped_column(ForeignKey("trip_counts.id"), unique=True)
    tapped_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    counted_by_id: Mapped[str] = mapped_column(String(64))
    counted_by_name: Mapped[str] = mapped_column(Text)


class WashPlantRun(Base):
    """ADD-47: the wash plant's day. A value not measured is null and missing_reason says why (INV-10)."""

    __tablename__ = "wash_plant_runs"
    __table_args__ = (
        CheckConstraint(
            "(tonnes_fed IS NOT NULL AND hours_run IS NOT NULL AND gold_g IS NOT NULL) OR missing_reason IS NOT NULL",
            name="missing_has_reason",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    date: Mapped[dt.date] = mapped_column(Date)
    source_pile_id: Mapped[str] = mapped_column(ForeignKey("stockpiles.id"))
    tonnes_fed: Mapped[float | None] = mapped_column(Float)
    hours_run: Mapped[float | None] = mapped_column(Float)
    gold_g: Mapped[float | None] = mapped_column(Float)
    missing_reason: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
