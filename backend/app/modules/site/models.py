"""Geofences and site settings."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, Enum, Float, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

GEOFENCE_KINDS = ("base_camp", "work_area", "wash_plant", "fuel_bay", "stockpile", "no_go")


class Geofence(Base):
    __tablename__ = "geofences"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    name: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(
        Enum(*GEOFENCE_KINDS, name="geofence_kind", native_enum=False, create_constraint=True, length=32)
    )
    geojson: Mapped[dict[str, Any]] = mapped_column(JSONB)


class SafetyRules(Base):
    """ADD-12: the site's safety rules, edited by the PM. Each change is a new version to acknowledge."""

    __tablename__ = "safety_rules"

    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"))
    version: Mapped[int] = mapped_column(Integer)
    rules: Mapped[list[str]] = mapped_column(JSONB)
    updated_by_name: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SafetyRuleAck(Base):
    __tablename__ = "safety_rule_acks"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    acknowledged_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SiteSettings(Base):
    """Operating rules and role permissions per site (CQ-43). Versioned for optimistic locking."""

    __tablename__ = "site_settings"

    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    default_departure_alert_after_min: Mapped[int] = mapped_column(Integer)
    default_low_fuel_warning_margin_l: Mapped[float] = mapped_column(Numeric(7, 1, asdecimal=False))
    pause_delay_after_min: Mapped[int] = mapped_column(Integer)
    slow_cycle_threshold_pct: Mapped[int] = mapped_column(Integer)
    pm_may_record_fuel_issue: Mapped[bool] = mapped_column(Boolean)
    # E6 (CQ-68): the site's base tonnes per litre of fuel; null = not set.
    baseline_t_per_l: Mapped[float | None] = mapped_column(Float)
    # {role: [permission, …]} for every tenant role; absent role = defaults.
    role_permissions: Mapped[dict[str, list[str]]] = mapped_column(JSONB)
    version: Mapped[int] = mapped_column(Integer)
    updated_by_name: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
