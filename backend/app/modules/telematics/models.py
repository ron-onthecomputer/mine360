"""GPS trackers and their points (spec §10.2; TimescaleDB hypertables come later)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Identity,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

VEHICLE_STATES = ("off", "idle", "travelling", "working", "paused", "stale")
_STATES_SQL = ", ".join(f"'{s}'" for s in VEHICLE_STATES)


class GpsTracker(Base):
    """One tracker per machine, with its last fix (the live map's snapshot reads it)."""

    __tablename__ = "gps_trackers"
    __table_args__ = (
        CheckConstraint("status IN ('ok', 'stale', 'offline')", name="status"),
        CheckConstraint(f"last_state IS NULL OR last_state IN ({_STATES_SQL})", name="last_state"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    equipment_id: Mapped[str] = mapped_column(ForeignKey("equipment.id"), unique=True)
    name: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16))
    # INV-25: hardware trackers are on the roadmap; positions come from the route simulator.
    simulated: Mapped[bool] = mapped_column(Boolean)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_lat: Mapped[float | None] = mapped_column(Float)
    last_lon: Mapped[float | None] = mapped_column(Float)
    last_heading_deg: Mapped[float | None] = mapped_column(Float)
    last_speed_kmh: Mapped[float | None] = mapped_column(Float)
    last_state: Mapped[str | None] = mapped_column(String(16))
    state_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    operator_name: Mapped[str | None] = mapped_column(Text)


class GpsPoint(Base):
    __tablename__ = "gps_points"
    __table_args__ = (
        UniqueConstraint("equipment_id", "ts"),
        CheckConstraint(f"state IN ({_STATES_SQL})", name="state"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"))
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    equipment_id: Mapped[str] = mapped_column(ForeignKey("equipment.id"))
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    heading_deg: Mapped[float] = mapped_column(Float)
    speed_kmh: Mapped[float] = mapped_column(Float)
    state: Mapped[str] = mapped_column(String(16))
    # Whether the fix is inside the base-camp geofence (detects exits and entries, INV-02).
    in_base_camp: Mapped[bool] = mapped_column(Boolean)
