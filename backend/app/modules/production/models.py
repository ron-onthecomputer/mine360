"""Material records (spec §10.2 material chain)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Enum, ForeignKey, Index, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

MATERIAL_STAGES = ("excavated", "delivered", "plant_fed", "processed", "gold_recovered")
MATERIAL_UNITS = ("t", "m3", "g")


class MaterialRecord(Base):
    """Each stage is its own record, entered by its responsible person (INV-16)."""

    __tablename__ = "material_records"
    __table_args__ = (
        # One downstream record per transfer: a linked record is never counted twice.
        UniqueConstraint("linked_from_id", "stage", name="uq_material_records_link_stage"),
        Index("ix_material_records_site_occurred", "site_id", "occurred_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    stage: Mapped[str] = mapped_column(
        Enum(*MATERIAL_STAGES, name="material_stage", native_enum=False, create_constraint=True, length=16)
    )
    quantity: Mapped[float] = mapped_column(Numeric(12, 3, asdecimal=False))
    unit: Mapped[str] = mapped_column(
        Enum(*MATERIAL_UNITS, name="material_unit", native_enum=False, create_constraint=True, length=4)
    )
    method: Mapped[str] = mapped_column(Text)
    from_section: Mapped[str | None] = mapped_column(Text)
    to_section: Mapped[str | None] = mapped_column(Text)
    linked_from_id: Mapped[str | None] = mapped_column(ForeignKey("material_records.id"))
    confirmed_by_id: Mapped[str | None] = mapped_column(String(64))
    confirmed_by_name: Mapped[str] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    reporting_period: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
