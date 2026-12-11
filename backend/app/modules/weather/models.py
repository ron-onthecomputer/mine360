"""Weather tables (additions.md Phase 9, CQ-79). Mock: packages/mocks/src/handlers/weather.ts."""

from __future__ import annotations

import datetime as dt
from datetime import datetime

from sqlalchemy import CheckConstraint, Date, DateTime, Float, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class SiteLocation(Base):
    """ADD-79: the forecast point; the base camp on the site map until a Site manager confirms it."""

    __tablename__ = "site_locations"
    __table_args__ = (CheckConstraint("source IN ('base_camp', 'confirmed')", name="source"),)

    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    source: Mapped[str] = mapped_column(String(16))
    confirmed_by_name: Mapped[str | None] = mapped_column(Text)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WeatherAssessment(Base):
    """ADD-79: the Site manager's own look at the weather and what they decided (append-only)."""

    __tablename__ = "weather_assessments"
    __table_args__ = (
        CheckConstraint("assessment IN ('suitable', 'caution', 'not_suitable')", name="assessment"),
        CheckConstraint("assessment = 'suitable' OR note IS NOT NULL", name="concern_has_note"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    date: Mapped[dt.date] = mapped_column(Date, index=True)
    shift_id: Mapped[str | None] = mapped_column(ForeignKey("shifts.id"))
    assessment: Mapped[str] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(Text)
    decision: Mapped[str | None] = mapped_column(Text)
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
