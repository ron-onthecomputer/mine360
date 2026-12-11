"""Deployment tables (spec §10.2)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, TSTZRANGE, ExcludeConstraint, Range
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

DEPLOYMENT_STATUSES = ("released", "departed", "working", "paused", "finished", "returned", "cancelled")
# Deployments that still hold their bookings (INV-06).
ACTIVE_STATUSES = ("released", "departed", "working", "paused", "finished")
# "operator_changed" (ADD-76, CQ-75) sorts right after the release when both share a time.
EVENT_KINDS = (
    "released", "operator_changed", "departed", "work_started", "paused", "resumed", "fuel_added", "finished",
    "returned", "cancelled",
)  # fmt: skip
TIME_SOURCES = ("manual", "camera", "gps", "system")
MEASUREMENT_STATUSES = ("measured", "not_yet_available", "not_measurable")


def _num(precision: int, scale: int) -> Numeric[float]:
    return Numeric(precision, scale, asdecimal=False)


class Deployment(Base):
    __tablename__ = "deployments"
    __table_args__ = (
        Index("ix_deployments_shift_section", "shift_id", "section_id"),
        CheckConstraint("planned_finish_at > planned_start_at", name="finish_after_start"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"))
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"))
    primary_equipment_id: Mapped[str] = mapped_column(ForeignKey("equipment.id"), index=True)
    primary_equipment_code: Mapped[str] = mapped_column(String(32))
    operator_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    operator_name: Mapped[str] = mapped_column(Text)
    support_unavailable_reason: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(
        Enum(*DEPLOYMENT_STATUSES, name="deployment_status", native_enum=False, create_constraint=True, length=16)
    )
    planned_start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    planned_finish_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    one_way_distance_km: Mapped[float] = mapped_column(_num(7, 2))
    planned_working_h: Mapped[float] = mapped_column(_num(5, 2))
    planned_idle_h: Mapped[float] = mapped_column(_num(5, 2))
    fuel_at_release_l: Mapped[float] = mapped_column(_num(7, 1))
    fuel_check_method: Mapped[str] = mapped_column(Text)
    departure_alert_after_min: Mapped[int] = mapped_column(Integer)
    low_fuel_warning_margin_l: Mapped[float] = mapped_column(_num(7, 1))
    cancel_reason: Mapped[str | None] = mapped_column(Text)
    # CQ-39: the work area geofence and the supervisor's expected output (a plan, never merged, INV-11).
    work_area_id: Mapped[str | None] = mapped_column(ForeignKey("geofences.id"))
    work_area_name: Mapped[str | None] = mapped_column(Text)
    supervisor_expected_t: Mapped[float | None] = mapped_column(_num(10, 2))
    # INV-05: the operating figures frozen at release, never updated afterwards.
    operating_profile_id: Mapped[str] = mapped_column(ForeignKey("operating_profiles.id"))
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB)
    released_by_id: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DeploymentSupport(Base):
    """Loader and trucks released with the primary machine."""

    __tablename__ = "deployment_support"

    deployment_id: Mapped[str] = mapped_column(ForeignKey("deployments.id", ondelete="CASCADE"), primary_key=True)
    equipment_id: Mapped[str] = mapped_column(ForeignKey("equipment.id"), primary_key=True)
    code: Mapped[str] = mapped_column(String(32))
    role: Mapped[str] = mapped_column(String(32))
    position: Mapped[int] = mapped_column(Integer)


class Booking(Base):
    """INV-06: a machine or operator in an active deployment cannot be booked again.

    The exclusion constraint makes a double booking impossible even under concurrent releases.
    A booking is open-ended ([start, ∞)) while the deployment is active; return or cancel closes it.
    """

    __tablename__ = "deployment_bookings"
    __table_args__ = (
        ExcludeConstraint(
            ("resource_type", "="),
            ("resource_id", "="),
            ("period", "&&"),
            where=text("active"),
            using="gist",
            name="ex_deployment_bookings_no_overlap",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    deployment_id: Mapped[str] = mapped_column(ForeignKey("deployments.id", ondelete="CASCADE"), index=True)
    resource_type: Mapped[str] = mapped_column(
        Enum("equipment", "operator", name="booking_resource", native_enum=False, create_constraint=True, length=16)
    )
    resource_id: Mapped[str] = mapped_column(String(64))
    period: Mapped[Range[datetime]] = mapped_column(TSTZRANGE)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class DeploymentEvent(Base):
    """INV-01/02: each lifecycle time is its own row, with its own source and reporter."""

    __tablename__ = "deployment_events"
    __table_args__ = (
        Index("ix_deployment_events_deployment_occurred", "deployment_id", "occurred_at"),
        CheckConstraint("source <> 'manual' OR reported_by_name IS NOT NULL", name="manual_has_reporter"),
        CheckConstraint("source <> 'camera' OR camera_observation_id IS NOT NULL", name="camera_has_observation"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    deployment_id: Mapped[str] = mapped_column(ForeignKey("deployments.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(
        Enum(*EVENT_KINDS, name="deployment_event_kind", native_enum=False, create_constraint=True, length=16)
    )
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    source: Mapped[str] = mapped_column(
        Enum(*TIME_SOURCES, name="time_source", native_enum=False, create_constraint=True, length=16)
    )
    reported_by_id: Mapped[str | None] = mapped_column(String(64))
    reported_by_name: Mapped[str | None] = mapped_column(Text)
    camera_observation_id: Mapped[str | None] = mapped_column(String(64))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)


class Pause(Base):
    __tablename__ = "deployment_pauses"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    deployment_id: Mapped[str] = mapped_column(ForeignKey("deployments.id", ondelete="CASCADE"), index=True)
    reason: Mapped[str] = mapped_column(Text)
    engine_running: Mapped[bool] = mapped_column(Boolean)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OutputMeasurement(Base):
    """INV-10: measured output with provenance; never zero-filled."""

    __tablename__ = "output_measurements"
    __table_args__ = (
        CheckConstraint(
            "(status = 'measured' AND quantity IS NOT NULL AND unit IS NOT NULL AND method IS NOT NULL)"
            " OR (status <> 'measured' AND quantity IS NULL AND reason_if_missing IS NOT NULL)",
            name="measured_or_reason",
        ),
    )

    deployment_id: Mapped[str] = mapped_column(ForeignKey("deployments.id", ondelete="CASCADE"), primary_key=True)
    status: Mapped[str] = mapped_column(
        Enum(*MEASUREMENT_STATUSES, name="measurement_status", native_enum=False, create_constraint=True, length=24)
    )
    quantity: Mapped[float | None] = mapped_column(_num(10, 2))
    unit: Mapped[str | None] = mapped_column(String(8))
    method: Mapped[str | None] = mapped_column(Text)
    reason_if_missing: Mapped[str | None] = mapped_column(Text)
    measured_by_name: Mapped[str | None] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
