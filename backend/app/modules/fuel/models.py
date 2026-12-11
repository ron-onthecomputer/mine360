"""Fuel tables (spec §10.2 fuel ledger)."""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, Enum, Float, ForeignKey, Index, Numeric, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

MOVEMENT_KINDS = ("delivery", "issue", "count_adjustment")
FUEL_REQUEST_STATES = ("requested", "approved", "rejected", "received")


def _litres() -> Numeric[float]:
    return Numeric(10, 1, asdecimal=False)


class FuelTank(Base):
    __tablename__ = "fuel_tanks"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    name: Mapped[str] = mapped_column(Text)
    capacity_l: Mapped[float] = mapped_column(_litres())
    # Kept in step with the ledger in the same transaction as each movement (row-locked).
    book_balance_l: Mapped[float] = mapped_column(_litres())
    last_count_litres: Mapped[float | None] = mapped_column(_litres())
    last_count_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class FuelMovement(Base):
    """One line of the diesel ledger. Append-only: changes go through corrections (INV-21, SCP-07)."""

    __tablename__ = "fuel_movements"
    __table_args__ = (
        CheckConstraint("kind <> 'issue' OR equipment_id IS NOT NULL", name="issue_has_machine"),
        CheckConstraint("kind = 'count_adjustment' OR litres > 0", name="positive_litres"),
        Index("ix_fuel_movements_tank_occurred", "tank_id", "occurred_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    tank_id: Mapped[str] = mapped_column(ForeignKey("fuel_tanks.id"))
    kind: Mapped[str] = mapped_column(
        Enum(*MOVEMENT_KINDS, name="fuel_movement_kind", native_enum=False, create_constraint=True, length=24)
    )
    # Signed for count adjustments (counted − book), positive otherwise.
    litres: Mapped[float] = mapped_column(_litres())
    equipment_id: Mapped[str | None] = mapped_column(ForeignKey("equipment.id"))
    equipment_code: Mapped[str | None] = mapped_column(String(32))
    deployment_id: Mapped[str | None] = mapped_column(ForeignKey("deployments.id"))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    recorded_by_id: Mapped[str | None] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    evidence: Mapped[str | None] = mapped_column(Text)
    # ADD-26: the machine's tank level just after the issue, when the issuer read it.
    level_after_l: Mapped[float | None] = mapped_column(Float)
    # ADD-58 (CQ-68): an issue that took the machine past its fuel plan for the day (flagged for the Boss).
    beyond_plan: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class FuelCount(Base):
    """A physical dip of a tank, with the variance against the book at that moment."""

    __tablename__ = "fuel_counts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tank_id: Mapped[str] = mapped_column(ForeignKey("fuel_tanks.id"), index=True)
    counted_litres: Mapped[float] = mapped_column(_litres())
    counted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    counted_by_name: Mapped[str] = mapped_column(Text)
    book_balance_l: Mapped[float] = mapped_column(_litres())
    variance_l: Mapped[float] = mapped_column(_litres())


class FuelReconDay(Base):
    """A closed day's reconciliation row, frozen when the day was closed (history)."""

    __tablename__ = "fuel_recon_days"

    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), primary_key=True)
    equipment_code: Mapped[str] = mapped_column(String(32), primary_key=True)
    date: Mapped[dt.date] = mapped_column(Date, primary_key=True)
    issued_l: Mapped[float] = mapped_column(_litres())
    field_recorded_l: Mapped[float] = mapped_column(_litres())
    estimated_l: Mapped[float] = mapped_column(_litres())
    sensor_l: Mapped[float | None] = mapped_column(_litres())
    variance_flag: Mapped[bool] = mapped_column(Boolean)


class FuelRequest(Base):
    """SCP-10: supervisors request fuel; the PM decides; a request is never a ledger line (INV-18)."""

    __tablename__ = "fuel_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"))
    equipment_id: Mapped[str] = mapped_column(ForeignKey("equipment.id"))
    equipment_code: Mapped[str] = mapped_column(String(32))
    deployment_id: Mapped[str | None] = mapped_column(ForeignKey("deployments.id"))
    litres_requested: Mapped[float] = mapped_column(_litres())
    reason: Mapped[str] = mapped_column(Text)
    low_fuel: Mapped[bool] = mapped_column(Boolean)
    state: Mapped[str] = mapped_column(
        Enum(*FUEL_REQUEST_STATES, name="fuel_request_state", native_enum=False, create_constraint=True, length=16)
    )
    requested_by_id: Mapped[str] = mapped_column(String(64))
    requested_by_name: Mapped[str] = mapped_column(Text)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decided_by_id: Mapped[str | None] = mapped_column(String(64))
    decided_by_name: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_note: Mapped[str | None] = mapped_column(Text)
    received_litres: Mapped[float | None] = mapped_column(_litres())
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    received_confirmed_by_name: Mapped[str | None] = mapped_column(Text)
    lasts_until_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    lasts_assumptions: Mapped[list[str] | None] = mapped_column(JSONB)
    # ADD-58 (CQ-68): the check against the machine's fuel plan for the day (FuelPlanCheck as JSON).
    plan_check: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # additions.md §L (CQ-84): fuel beyond the plan valued in USD (oldest delivery first) and put
    # through the approval limits: {usd_per_l, value, basis, required, limit, approvals: [...]}.
    money_check: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


class FuelPrice(Base):
    """additions.md §L (CQ-84): the price of a diesel delivery from its supplier document. The Fuel
    Controller records it; the cashier (never the recorder) verifies it against the document. A
    quotation supports approval, the invoice reconciliation; both are kept, newest invoice wins."""

    __tablename__ = "fuel_prices"
    __table_args__ = (
        CheckConstraint("kind IN ('quotation', 'invoice')", name="kind"),
        CheckConstraint("usd_per_l > 0", name="price_positive"),
        CheckConstraint("verified_by_id IS NULL OR verified_by_id <> recorded_by_id", name="verifier_not_recorder"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    movement_id: Mapped[str] = mapped_column(ForeignKey("fuel_movements.id"), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    supplier: Mapped[str] = mapped_column(Text)
    reference: Mapped[str] = mapped_column(Text)
    document_date: Mapped[dt.date] = mapped_column(Date)
    usd_per_l: Mapped[Decimal] = mapped_column(Numeric(10, 4))
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    verified_by_id: Mapped[str | None] = mapped_column(String(64))
    verified_by_name: Mapped[str | None] = mapped_column(Text)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
