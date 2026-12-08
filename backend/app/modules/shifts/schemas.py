"""Wire models mirroring packages/schemas/src/shifts.ts and attendance.ts."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.core.types import UtcDateTime

AttendanceStatus = Literal["present", "absent", "late", "leave"]
ShiftKind = Literal["day", "night"]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


class PersonRef(BaseModel):
    id: str
    name: str


class SectionTarget(BaseModel):
    section_id: Annotated[str, Field(min_length=1)]
    target_t: Annotated[float, Field(ge=0)]


class SectionHours(BaseModel):
    """#40 (CQ-55): a section's actual start and end; null until recorded."""

    section_id: str
    started_at: UtcDateTime | None
    started_by_name: str | None
    ended_at: UtcDateTime | None
    ended_by_name: str | None


class ShiftOut(BaseModel):
    id: str
    date: dt.date
    kind: ShiftKind
    starts_at: UtcDateTime
    ends_at: UtcDateTime
    site_id: str
    section_ids: list[str]
    target_t: Annotated[float, Field(ge=0)] | None = None
    section_targets: list[SectionTarget]
    targets_set_by_name: str | None = None
    targets_set_at: UtcDateTime | None = None
    notes: str | None = None
    planned_by_name: str
    section_hours: list[SectionHours] = []


class CreateShiftRequest(BaseModel):
    """ADD-15: supervisors plan their sections into a day or night shift; targets come from the PM.
    #40: the planned start and finish are the supervisor's choice (default: the kind's usual hours)."""

    date: dt.date
    kind: ShiftKind = "day"
    section_ids: Annotated[list[Annotated[str, Field(min_length=1)]], Field(min_length=1)]
    notes: str | None = None
    starts_at: UtcDateTime | None = None
    ends_at: UtcDateTime | None = None


class StartShiftRequest(BaseModel):
    """#40 (CQ-55): the section's shift actually started (the supervisor may enter an earlier time)."""

    section_id: Annotated[str, Field(min_length=1)]
    started_at: UtcDateTime


class SetShiftTargetsRequest(BaseModel):
    """ADD-17: the shift total and each section's target, set by the Project Manager."""

    target_t: Annotated[float, Field(ge=0)] | None = None
    section_targets: list[SectionTarget] = []


OnDutyStatus = Literal["working", "late", "not_clocked_in", "finished", "absent", "leave"]


class OnDutyRow(BaseModel):
    """ADD-16: who is on duty in a shift, from clock events and the supervisor's marks."""

    employee: PersonRef
    section_id: str | None
    job: str | None
    status: OnDutyStatus
    clock_in_at: UtcDateTime | None
    clock_out_at: UtcDateTime | None
    late_by_min: int | None


class ClockEventOut(BaseModel):
    """CONTRACT-PROPOSAL (CQ-66): a Site manager's clock event (method "supervisor") has no location
    and names the manager in recorded_by_name (ADD-40)."""

    id: str
    employee_id: str
    kind: Literal["in", "out"]
    occurred_at: UtcDateTime
    recorded_at: UtcDateTime
    lat: Latitude | None
    lon: Longitude | None
    accuracy_m: Annotated[float, Field(ge=0)] | None
    inside_site: bool | None
    method: Literal["app", "supervisor"]
    recorded_by_name: str | None = None


class AttendanceOut(BaseModel):
    """CONTRACT-PROPOSAL: unmarked crew members are listed with status null."""

    employee: PersonRef
    shift_id: str
    status: AttendanceStatus | None
    reason: str | None = None
    marked_by_name: str | None = None
    marked_at: UtcDateTime | None = None
    clock_in: ClockEventOut | None = None
    # CONTRACT-PROPOSAL (CQ-66): ADD-41 the last clock-out of the day and the worker's job.
    clock_out: ClockEventOut | None = None
    job: str | None = None
    mismatch: str | None = None


class UpdateAttendanceRequest(BaseModel):
    status: AttendanceStatus
    reason: str | None = None


class CreateClockEventRequest(BaseModel):
    """Self clock-in sends the phone's location (flag employee_self_clock). CONTRACT-PROPOSAL (CQ-66):
    a Site manager sends employee_id (and optionally occurred_at) instead, with no location (ADD-40)."""

    kind: Literal["in", "out"]
    lat: Latitude | None = None
    lon: Longitude | None = None
    accuracy_m: Annotated[float, Field(ge=0)] | None = None
    employee_id: str | None = None
    occurred_at: UtcDateTime | None = None


class CreateClockEventBatchRequest(BaseModel):
    """CONTRACT-PROPOSAL (CQ-66): ADD-41 "Mark all present", all or nothing."""

    kind: Literal["in", "out"]
    employee_ids: Annotated[list[str], Field(min_length=1, max_length=200)]
    occurred_at: UtcDateTime | None = None


class ClockEventBatchOut(BaseModel):
    items: list[ClockEventOut]
