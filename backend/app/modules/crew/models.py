"""Crew assignments, crew list confirmations and crew tasks."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class CrewAssignment(Base):
    """#24: at shift start the supervisor gives each present worker a machine or a job.
    Operators released on a machine get theirs from the release; this covers everyone else
    (loader and tipper drivers, general workers)."""

    __tablename__ = "crew_assignments"
    __table_args__ = (
        CheckConstraint("equipment_id IS NOT NULL OR task IS NOT NULL", name="machine_or_task"),
        # One worker per machine per shift.
        Index(
            "uq_crew_assignments_machine",
            "shift_id",
            "equipment_id",
            unique=True,
            postgresql_where=text("equipment_id IS NOT NULL"),
        ),
    )

    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"), primary_key=True)
    employee_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"))
    equipment_id: Mapped[str | None] = mapped_column(ForeignKey("equipment.id"))
    equipment_code: Mapped[str | None] = mapped_column(String(32))
    task: Mapped[str | None] = mapped_column(Text)
    assigned_by_name: Mapped[str] = mapped_column(Text)
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # The worker's own tick (ADD-19 warns while a machine moves without one).
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CrewListConfirmation(Base):
    """#24: the supervisor confirms the section's crew list for the shift."""

    __tablename__ = "crew_list_confirmations"

    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"), primary_key=True)
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"), primary_key=True)
    confirmed_by_name: Mapped[str] = mapped_column(Text)
    confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class CrewTask(Base):
    """#41: a task the supervisor gives one worker or the whole crew; the worker ticks it done."""

    __tablename__ = "crew_tasks"
    __table_args__ = (
        Index("ix_crew_tasks_shift_section", "shift_id", "section_id"),
        CheckConstraint("(starts_at IS NULL) = (ends_at IS NULL)", name="both_times_or_neither"),
        CheckConstraint("ends_at IS NULL OR ends_at > starts_at", name="ends_after_start"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    shift_id: Mapped[str] = mapped_column(ForeignKey("shifts.id"))
    section_id: Mapped[str] = mapped_column(ForeignKey("sections.id"))
    # Null: for the whole crew of the section.
    employee_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    employee_name: Mapped[str | None] = mapped_column(Text)
    title: Mapped[str] = mapped_column(Text)
    # ADD-75 (CQ-75): a timed task's place, machine and times; all null for an untimed task.
    location: Mapped[str | None] = mapped_column(Text)
    equipment_id: Mapped[str | None] = mapped_column(ForeignKey("equipment.id"))
    equipment_code: Mapped[str | None] = mapped_column(Text)
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    done_by_name: Mapped[str | None] = mapped_column(Text)
