"""Wire models mirroring packages/schemas/src/crew.ts (CQ-56, CQ-57, ADD-18)."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.types import UtcDateTime
from app.modules.deployments.schemas import EquipmentRef
from app.modules.field.schemas import ChecklistOut, CrewAssignmentOut
from app.modules.shifts.schemas import PersonRef

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
AttendanceStatus = Literal["present", "absent", "late", "leave"]


class CrewRow(BaseModel):
    employee: PersonRef
    job: str | None
    attendance_status: AttendanceStatus | None
    assignment: CrewAssignmentOut | None


class CrewList(BaseModel):
    shift_id: str
    section_id: str
    confirmed_at: UtcDateTime | None
    confirmed_by_name: str | None
    items: list[CrewRow]


class AssignCrewRequest(BaseModel):
    """#24: a machine, a job, or both. A machine already released with an operator is refused."""

    section_id: Annotated[str, Field(min_length=1)]
    equipment_id: str | None = None
    task: str | None = None


class ConfirmCrewListRequest(BaseModel):
    section_id: Annotated[str, Field(min_length=1)]


CrewTaskTiming = Literal["untimed", "scheduled", "in_progress", "overdue", "done"]


class CrewTaskOut(BaseModel):
    id: str
    shift_id: str
    section_id: str
    employee: PersonRef | None
    title: str
    # ADD-75 (CQ-75): place, machine and times; timing is the server's view at the time of the answer.
    location: str | None
    equipment: EquipmentRef | None
    starts_at: UtcDateTime | None
    ends_at: UtcDateTime | None
    timing: CrewTaskTiming
    created_by_name: str
    created_at: UtcDateTime
    done_at: UtcDateTime | None
    done_by_name: str | None


class CreateCrewTaskRequest(BaseModel):
    """#41: for one worker (employee_id) or the whole crew of the section (no employee_id)."""

    section_id: Annotated[str, Field(min_length=1)]
    employee_id: str | None = None
    title: Text
    # ADD-75: both times or neither; one worker's timed tasks never overlap.
    location: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    equipment_id: str | None = None
    starts_at: UtcDateTime | None = None
    ends_at: UtcDateTime | None = None


class ChecklistRow(BaseModel):
    """ADD-18: who completed their checklists, and every "No"."""

    employee: PersonRef
    attendance_status: AttendanceStatus | None
    start_of_shift: ChecklistOut | None
    end_of_shift: ChecklistOut | None
    concerns: list[str]
