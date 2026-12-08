"""Shift, attendance and clock-event tables."""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

ATTENDANCE_STATUSES = ("present", "absent", "late", "leave")


class Shift(Base):
    __tablename__ = "shifts"
    __table_args__ = (UniqueConstraint("site_id", "date", "kind", name="uq_shifts_site_date_kind"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    date: Mapped[dt.date] = mapped_column(Date)
    # ADD-10: day 06:00-18:00 or night 18:00-06:00 (Harare); a night belongs to the date it starts.
    kind: Mapped[str] = mapped_column(
        Enum("day", "night", name="shift_kind", native_enum=False, create_constraint=True, length=8), default="day"
    )
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # ADD-17: the Project Manager's targets per section, beside the shift total.
    section_targets: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    targets_set_by_name: Mapped[str | None] = mapped_column(Text)
    targets_set_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    section_ids: Mapped[list[str]] = mapped_column(ARRAY(String(64)))
    target_t: Mapped[float | None] = mapped_column(Numeric(10, 2, asdecimal=False))
    notes: Mapped[str | None] = mapped_column(Text)
    planned_by_id: Mapped[str | None] = mapped_column(String(64))
    planned_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AttendanceRecord(Base):
    """The supervisor's mark for one crew member on one shift (INV-23: server only)."""

    __tablename__ = "attendance"

    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"), primary_key=True)
    employee_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    status: Mapped[str] = mapped_column(
        Enum(*ATTENDANCE_STATUSES, name="attendance_status", native_enum=False, create_constraint=True, length=16)
    )
    reason: Mapped[str | None] = mapped_column(Text)
    marked_by_id: Mapped[str | None] = mapped_column(String(64))
    marked_by_name: Mapped[str] = mapped_column(Text)
    marked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ClockEvent(Base):
    """A clock-in or clock-out. "app" = the worker's own phone, with its location (outside the site is
    still recorded); "supervisor" = a Site manager clocked the worker in or out (ADD-40): no location,
    the manager's name kept as recorded_by_name (INV-02: Manual, by <name>)."""

    __tablename__ = "clock_events"
    __table_args__ = (
        Index("ix_clock_events_employee_occurred", "employee_id", "occurred_at"),
        CheckConstraint(
            "method = 'supervisor' OR (lat IS NOT NULL AND lon IS NOT NULL AND accuracy_m IS NOT NULL"
            " AND inside_site IS NOT NULL)",
            name="app_has_location",
        ),
        CheckConstraint("method = 'app' OR recorded_by_name IS NOT NULL", name="manager_named"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    employee_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(
        Enum("in", "out", name="clock_kind", native_enum=False, create_constraint=True, length=8)
    )
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    lat: Mapped[float | None] = mapped_column(Float)
    lon: Mapped[float | None] = mapped_column(Float)
    accuracy_m: Mapped[float | None] = mapped_column(Float)
    inside_site: Mapped[bool | None] = mapped_column(Boolean)
    method: Mapped[str] = mapped_column(
        Enum("app", "supervisor", name="clock_method", native_enum=False, create_constraint=True, length=16)
    )
    recorded_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    recorded_by_name: Mapped[str | None] = mapped_column(Text)


class ShiftSectionHours(Base):
    """#40: mines run without fixed hours, so each section's actual start and end are recorded.
    Lateness counts from the actual start when there is one, else from the planned start."""

    __tablename__ = "shift_section_hours"

    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"), primary_key=True)
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"), primary_key=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_by_name: Mapped[str | None] = mapped_column(Text)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_by_name: Mapped[str | None] = mapped_column(Text)
