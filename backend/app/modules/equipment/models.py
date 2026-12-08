"""Equipment and operating profiles."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Float, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


def _num(precision: int, scale: int) -> Numeric[float]:
    return Numeric(precision, scale, asdecimal=False)


class Equipment(Base):
    """INV-03: one permanent record per machine."""

    __tablename__ = "equipment"
    __table_args__ = (
        UniqueConstraint("site_id", "code", name="uq_equipment_site_code"),
        CheckConstraint("tank_capacity_l > 0", name="tank_positive"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    # The section the machine is normally based in (not on the wire; drives section scope).
    section_id: Mapped[str | None] = mapped_column(ForeignKey("sections.id"))
    code: Mapped[str] = mapped_column(String(32))
    category: Mapped[str] = mapped_column(String(32))
    make_model: Mapped[str | None] = mapped_column(Text)
    tank_capacity_l: Mapped[float] = mapped_column(_num(8, 1))
    status: Mapped[str] = mapped_column(String(32), default="available")
    # ADD-27: diesel or petrol.
    fuel_type: Mapped[str] = mapped_column(String(16), default="diesel", server_default="diesel")
    # ADD-50 (CQ-69): a tipper's designed carry capacity when full (t).
    designed_capacity_t: Mapped[float | None] = mapped_column(Float)
    version: Mapped[int] = mapped_column(Integer, default=1)


class OperatingProfile(Base):
    """INV-05: versioned operating figures, never updated in place."""

    __tablename__ = "operating_profiles"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    equipment_id: Mapped[str] = mapped_column(ForeignKey("equipment.id"), index=True)
    valid_from: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    tank_capacity_l: Mapped[float] = mapped_column(_num(8, 1))
    bucket_size_m3: Mapped[float | None] = mapped_column(_num(6, 2))
    typical_fill_pct: Mapped[float | None] = mapped_column(_num(5, 2))
    travel_fuel_l_per_km: Mapped[float] = mapped_column(_num(6, 2))
    travel_speed_kmh: Mapped[float] = mapped_column(_num(6, 2))
    working_fuel_l_per_h: Mapped[float] = mapped_column(_num(6, 2))
    idle_fuel_l_per_h: Mapped[float] = mapped_column(_num(6, 2))
    normal_cycle_s: Mapped[float | None] = mapped_column(_num(7, 1))
    min_reserve_l: Mapped[float] = mapped_column(_num(7, 1))
    material_density_t_per_m3: Mapped[float | None] = mapped_column(_num(5, 2))
    figures_source: Mapped[str] = mapped_column(Text)
    checked_by_id: Mapped[str | None] = mapped_column(String(64))
    checked_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
