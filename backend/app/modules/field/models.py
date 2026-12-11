"""Field work tables."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Boolean, DateTime, Enum, Float, ForeignKey, Index, Numeric, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

PROBLEM_KINDS = ("problem", "breakdown", "unsafe_condition", "safety_stop")
SHIFT_REQUEST_KINDS = ("food", "ppe", "tools", "equipment", "assistance", "other")
SHIFT_REQUEST_STATES = ("open", "escalated", "approved", "rejected", "fulfilled")


class ProblemReport(Base):
    """Offline-capable (INV-22): (reported_by, client_id) is unique, so a resend never duplicates."""

    __tablename__ = "problem_reports"
    __table_args__ = (
        UniqueConstraint("reported_by_id", "client_id", name="uq_problem_reports_client"),
        Index("ix_problem_reports_site_occurred", "site_id", "occurred_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    client_id: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(
        Enum(*PROBLEM_KINDS, name="problem_kind", native_enum=False, create_constraint=True, length=24)
    )
    reported_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    reported_by_name: Mapped[str] = mapped_column(Text)
    equipment_id: Mapped[str | None] = mapped_column(ForeignKey("equipment.id"))
    section_id: Mapped[str | None] = mapped_column(String(64))
    description: Mapped[str] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # INV-24: arrived much later than it happened (queued offline); never auto-verified.
    late: Mapped[bool] = mapped_column(Boolean, default=False)
    lat: Mapped[float | None] = mapped_column(Float)
    lon: Mapped[float | None] = mapped_column(Float)
    photo_key: Mapped[str | None] = mapped_column(String(128))
    status: Mapped[str] = mapped_column(
        Enum("open", "resolved", name="problem_status", native_enum=False, create_constraint=True, length=16)
    )
    # ADD-14: someone with problem.resolve saw it (the reporter is told).
    acknowledged_by_name: Mapped[str | None] = mapped_column(Text)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by_name: Mapped[str | None] = mapped_column(Text)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolution_note: Mapped[str | None] = mapped_column(Text)
    # ADD-77 (CQ-75): the recorded cause, what it affected, the owner, the fix and when it should be
    # resolved: {cause, affected, owner {id, name}, corrective_action, expected_resolution_at,
    # recorded_by_name, recorded_at}. Null until recorded; never guessed.
    loss: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


class DelayNote(Base):
    __tablename__ = "delay_notes"
    __table_args__ = (UniqueConstraint("reported_by_id", "client_id", name="uq_delay_notes_client"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    client_id: Mapped[str] = mapped_column(String(64))
    deployment_id: Mapped[str] = mapped_column(ForeignKey("deployments.id"), index=True)
    reason: Mapped[str] = mapped_column(Text)
    reported_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    reported_by_name: Mapped[str] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    late: Mapped[bool] = mapped_column(Boolean, default=False)


class ShiftRequest(Base):
    __tablename__ = "shift_requests"
    __table_args__ = (Index("ix_shift_requests_site_requested", "site_id", "requested_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"))
    shift_id: Mapped[str | None] = mapped_column(ForeignKey("shifts.id"))
    kind: Mapped[str] = mapped_column(
        Enum(*SHIFT_REQUEST_KINDS, name="shift_request_kind", native_enum=False, create_constraint=True, length=16)
    )
    for_employee_id: Mapped[str | None] = mapped_column(String(64))
    for_employee_name: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str] = mapped_column(Text)
    photo_key: Mapped[str | None] = mapped_column(String(128))
    state: Mapped[str] = mapped_column(
        Enum(*SHIFT_REQUEST_STATES, name="shift_request_state", native_enum=False, create_constraint=True, length=16)
    )
    requested_by_id: Mapped[str] = mapped_column(String(64))
    requested_by_name: Mapped[str] = mapped_column(Text)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decided_by_name: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_note: Mapped[str | None] = mapped_column(Text)
    # ADD-11: optional money value, the supervisor's adjustment (with what was first asked) and escalation.
    estimated_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    estimated_currency: Mapped[str | None] = mapped_column(String(3))
    original: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    adjusted_by_name: Mapped[str | None] = mapped_column(Text)
    adjusted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    adjustment_reason: Mapped[str | None] = mapped_column(Text)
    escalated_by_name: Mapped[str | None] = mapped_column(Text)
    escalated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rejected_stage: Mapped[str | None] = mapped_column(String(16))
    cash_request_id: Mapped[str | None] = mapped_column(ForeignKey("cash_requests.id"))


class Inspection(Base):
    __tablename__ = "inspections"
    __table_args__ = (Index("ix_inspections_site_inspected", "site_id", "inspected_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    equipment_id: Mapped[str] = mapped_column(ForeignKey("equipment.id"))
    equipment_code: Mapped[str] = mapped_column(String(32))
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"))
    inspected_by_name: Mapped[str] = mapped_column(Text)
    inspected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    result: Mapped[str] = mapped_column(
        Enum("pass", "defects", name="inspection_result", native_enum=False, create_constraint=True, length=16)
    )
    defects_note: Mapped[str | None] = mapped_column(Text)


class Checklist(Base):
    __tablename__ = "checklists"
    __table_args__ = (UniqueConstraint("employee_id", "shift_id", "kind", name="uq_checklists_once_per_shift"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(
        Enum(
            "start_of_shift",
            "end_of_shift",
            name="checklist_kind",
            native_enum=False,
            create_constraint=True,
            length=16,
        )
    )
    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"))
    deployment_id: Mapped[str | None] = mapped_column(ForeignKey("deployments.id"))
    employee_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    completed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    ppe_ok: Mapped[bool | None] = mapped_column(Boolean)
    ppe_missing: Mapped[str | None] = mapped_column(Text)
    handover_to_name: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)


class AssignmentConfirmation(Base):
    __tablename__ = "assignment_confirmations"

    deployment_id: Mapped[str] = mapped_column(ForeignKey("deployments.id", ondelete="CASCADE"), primary_key=True)
    confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    confirmed_by_name: Mapped[str] = mapped_column(Text)


class ShiftClosure(Base):
    __tablename__ = "shift_closures"

    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"), primary_key=True)
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"), primary_key=True)
    closed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    closed_by_name: Mapped[str] = mapped_column(Text)
    handover_note: Mapped[str] = mapped_column(Text)
    handover_to_name: Mapped[str | None] = mapped_column(Text)
    # ADD-20: the named person who takes over accepts the handover (and sees the note).
    handover_to_id: Mapped[str | None] = mapped_column(String(64))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    accepted_by_name: Mapped[str | None] = mapped_column(Text)
