"""Camera and CV observation tables."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Enum, Float, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

CAMERA_PURPOSES = ("base_exit", "scoop_count")
CAMERA_HEALTH = ("ok", "stale", "offline", "uncalibrated")
OBSERVATION_KINDS = ("departure", "return", "scoop_cycle", "unknown_motion")
OBSERVATION_STATUSES = ("accepted", "needs_review", "rejected")


class Camera(Base):
    __tablename__ = "cameras"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    name: Mapped[str] = mapped_column(Text)
    purpose: Mapped[str] = mapped_column(
        Enum(*CAMERA_PURPOSES, name="camera_purpose", native_enum=False, create_constraint=True, length=16)
    )
    assigned_equipment_code: Mapped[str | None] = mapped_column(String(32))
    health: Mapped[str] = mapped_column(
        Enum(*CAMERA_HEALTH, name="camera_health", native_enum=False, create_constraint=True, length=16)
    )
    last_frame_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    simulated: Mapped[bool] = mapped_column(Boolean)


class CvObservation(Base):
    __tablename__ = "cv_observations"
    __table_args__ = (
        Index("ix_cv_observations_deployment_kind_status", "deployment_id", "kind", "status"),
        Index("ix_cv_observations_observed_at", "observed_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    camera_id: Mapped[str] = mapped_column(ForeignKey("cameras.id"))
    kind: Mapped[str] = mapped_column(
        Enum(*OBSERVATION_KINDS, name="observation_kind", native_enum=False, create_constraint=True, length=16)
    )
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    equipment_code: Mapped[str | None] = mapped_column(String(32))
    confidence: Mapped[float] = mapped_column(Float)
    status: Mapped[str] = mapped_column(
        Enum(*OBSERVATION_STATUSES, name="observation_status", native_enum=False, create_constraint=True, length=16)
    )
    cycle_duration_s: Mapped[float | None] = mapped_column(Float)
    late: Mapped[bool] = mapped_column(Boolean, default=False)
    simulated: Mapped[bool] = mapped_column(Boolean)
    # The deployment the observation is linked to, when the link is confident (spec §10.2).
    deployment_id: Mapped[str | None] = mapped_column(ForeignKey("deployments.id"))
    reviewed_by_name: Mapped[str | None] = mapped_column(Text)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
