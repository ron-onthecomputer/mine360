"""Wire models mirroring packages/schemas/src/field-reports.ts, requests.ts and field-work.ts."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.money import Money
from app.core.types import UtcDateTime
from app.modules.deployments.schemas import EquipmentRef
from app.modules.estimates.schemas import EstimateValue
from app.modules.notifications.schemas import NotificationOut
from app.modules.planning.schemas import TaskPlanItem
from app.modules.shifts.schemas import PersonRef

ProblemKind = Literal["problem", "breakdown", "unsafe_condition", "safety_stop"]
ShiftRequestKind = Literal["food", "ppe", "tools", "equipment", "assistance", "other"]
ShiftRequestState = Literal["open", "escalated", "approved", "rejected", "fulfilled"]
PrestartKey = Literal[
    "engine_oil",
    "hydraulics",
    "coolant",
    "tracks_tyres",
    "bucket_teeth",
    "lights_horn",
    "fire_extinguisher",
    "seat_belt",
]
ChecklistKind = Literal["start_of_shift", "end_of_shift"]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]

PRESTART_ITEMS: tuple[str, ...] = (
    "engine_oil", "hydraulics", "coolant", "tracks_tyres", "bucket_teeth", "lights_horn", "fire_extinguisher",
    "seat_belt",
)  # fmt: skip
START_OF_SHIFT_ITEMS: tuple[str, ...] = ("fit_for_work", "machine_walkaround", "area_safe", "know_emergency")
END_OF_SHIFT_ITEMS: tuple[str, ...] = ("machine_parked", "defects_reported", "area_left_safe")


# --- problem reports and delay notes (offline outbox, INV-22) -----------------------------------


class CreateProblemReportRequest(BaseModel):
    client_id: Annotated[str, Field(min_length=1)]
    kind: ProblemKind | None = None  # CQ-36; absent = "problem"
    equipment_id: str | None = None
    description: Text
    photo: str | None = None  # CONTRACT-PROPOSAL: JPEG data URL, ≤ 1 MB
    lat: Latitude | None = None
    lon: Longitude | None = None
    occurred_at: UtcDateTime


class CreateDelayNoteRequest(BaseModel):
    client_id: Annotated[str, Field(min_length=1)]
    deployment_id: Annotated[str, Field(min_length=1)]
    reason: Text
    occurred_at: UtcDateTime


class FieldReportReceipt(BaseModel):
    """CONTRACT-PROPOSAL: the outbox marks "Sent ✓" only after this 2xx answer (INV-22)."""

    id: str
    client_id: str
    received_at: UtcDateTime


class ProblemLoss(BaseModel):
    """ADD-77 (CQ-75): the recorded cause, owner and fix."""

    cause: str
    affected: str
    owner: PersonRef
    corrective_action: str
    expected_resolution_at: UtcDateTime
    recorded_by_name: str
    recorded_at: UtcDateTime


class RecordProblemLossRequest(BaseModel):
    cause: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    affected: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    owner_id: str
    corrective_action: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    expected_resolution_at: UtcDateTime


class ProblemReportOut(BaseModel):
    id: str
    client_id: str
    kind: ProblemKind
    description: str
    reported_by_name: str
    section_id: str | None = None
    equipment_code: str | None = None
    occurred_at: UtcDateTime
    received_at: UtcDateTime
    lat: Latitude | None = None
    lon: Longitude | None = None
    has_photo: bool
    photo_url: str | None = None  # ADD-05: signed, expiring link
    status: Literal["open", "resolved"]
    acknowledged_by_name: str | None = None
    acknowledged_at: UtcDateTime | None = None
    resolved_by_name: str | None = None
    resolved_at: UtcDateTime | None = None
    resolution_note: str | None = None
    loss: ProblemLoss | None = None
    # ADD-77: whole minutes from occurred_at to resolved_at; null while open.
    duration_min: Annotated[int, Field(ge=0)] | None = None


class DelayNoteOut(BaseModel):
    """ADD-04."""

    id: str
    deployment_id: str
    equipment_code: str
    section_id: str
    reason: str
    reported_by_name: str
    occurred_at: UtcDateTime
    received_at: UtcDateTime
    late: bool


class ResolveProblemReportRequest(BaseModel):
    note: Text


# --- shift requests (SCP-09) -------------------------------------------------------------------


class RequestContent(BaseModel):
    """What was first asked, before the supervisor changed it (ADD-11)."""

    kind: ShiftRequestKind
    note: str
    estimated_value: Money | None


class ShiftRequestOut(BaseModel):
    id: str
    section_id: str
    shift_id: str | None = None
    kind: ShiftRequestKind
    for_employee: PersonRef | None = None
    note: str
    has_photo: bool
    photo_url: str | None = None
    estimated_value: Money | None = None
    original: RequestContent | None = None
    adjusted_by_name: str | None = None
    adjusted_at: UtcDateTime | None = None
    adjustment_reason: str | None = None
    escalated_by_name: str | None = None
    escalated_at: UtcDateTime | None = None
    rejected_stage: Literal["supervisor", "management"] | None = None
    cash_request_id: str | None = None
    state: ShiftRequestState
    requested_by_name: str
    requested_at: UtcDateTime
    mine: bool
    decided_by_name: str | None = None
    decided_at: UtcDateTime | None = None
    decision_note: str | None = None


class CreateShiftRequestRequest(BaseModel):
    section_id: Annotated[str, Field(min_length=1)]
    kind: ShiftRequestKind
    for_employee_id: str | None = None
    note: Text
    photo: str | None = None
    estimated_value: Money | None = None


class RequestChanges(BaseModel):
    kind: ShiftRequestKind
    note: Text
    estimated_value: Money | None = None


class EscalateShiftRequestRequest(BaseModel):
    """ADD-11: pass a request to the Project Manager, optionally adjusted (with the reason)."""

    changes: RequestChanges | None = None
    reason: str | None = None


class ShiftRequestDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected", "fulfilled"]
    note: str | None = None


# --- inspections (CQ-34) -----------------------------------------------------------------------


class InspectionItemOut(BaseModel):
    key: PrestartKey
    ok: bool
    note: str | None = None


class InspectionOut(BaseModel):
    id: str
    equipment: EquipmentRef
    section_id: str
    inspected_by_name: str
    inspected_at: UtcDateTime
    items: list[InspectionItemOut]
    result: Literal["pass", "defects"]
    defects_note: str | None = None


class InspectionItemIn(BaseModel):
    key: PrestartKey
    ok: bool
    note: str | None = None


class CreateInspectionRequest(BaseModel):
    equipment_id: Annotated[str, Field(min_length=1)]
    section_id: Annotated[str, Field(min_length=1)]
    inspected_at: UtcDateTime
    items: list[InspectionItemIn]
    defects_note: str | None = None


# --- checklists, assignment confirmation, my day (CQ-35) -----------------------------------------


class ChecklistItem(BaseModel):
    key: str
    ok: bool


class ChecklistOut(BaseModel):
    id: str
    kind: ChecklistKind
    shift_id: str
    deployment_id: str | None = None
    completed_at: UtcDateTime
    items: list[ChecklistItem]
    ppe_ok: bool | None = None
    ppe_missing: str | None = None
    handover_to_name: str | None = None
    note: str | None = None


class CreateChecklistRequest(BaseModel):
    kind: ChecklistKind
    shift_id: Annotated[str, Field(min_length=1)]
    deployment_id: str | None = None
    items: list[ChecklistItem]
    ppe_ok: bool | None = None
    ppe_missing: str | None = None
    handover_to_name: str | None = None
    note: str | None = None


class AssignmentConfirmationOut(BaseModel):
    deployment_id: str
    confirmed_at: UtcDateTime
    confirmed_by_name: str


class Task(BaseModel):
    key: str
    label: str
    done: bool
    # #41 (CQ-57): a task from the supervisor carries its id, who gave it and who ticked it when.
    id: str | None = None
    assigned_by_name: str | None = None
    done_at: UtcDateTime | None = None
    done_by_name: str | None = None


class DayChecklists(BaseModel):
    start_of_shift: ChecklistOut | None
    end_of_shift: ChecklistOut | None


class Progress(BaseModel):
    equipment_code: str
    cycles_accepted: Annotated[int, Field(ge=0)] | None
    cycles_expected: Annotated[int, Field(ge=0)] | None
    camera_estimate_t: EstimateValue
    expected_t: EstimateValue
    measured_t: EstimateValue


class CrewAssignmentOut(BaseModel):
    """A worker's machine or job for the shift. `source` "release" comes from a release (operator)."""

    source: Literal["release", "crew_list"]
    equipment: EquipmentRef | None
    task: str | None
    deployment_id: str | None
    assigned_by_name: str
    assigned_at: UtcDateTime
    confirmed_at: UtcDateTime | None


class MyDay(BaseModel):
    date: dt.date
    shift_id: str | None
    shift_status: Literal["no_shift", "not_clocked_in", "on_shift", "clocked_out"]
    shift_start_at: UtcDateTime | None
    shift_finish_at: UtcDateTime | None
    deployment_id: str | None
    supervisor_name: str | None
    work_area_name: str | None
    assignment_confirmed_at: UtcDateTime | None
    tasks: list[Task]
    checklists: DayChecklists
    progress: Progress | None
    alerts: list[NotificationOut]
    # #24 (CQ-56): the machine or job from the supervisor's crew list (workers without a release).
    crew_assignment: CrewAssignmentOut | None = None
    shift_started_at: UtcDateTime | None = None
    # CONTRACT-PROPOSAL (CQ-66): ADD-40 whether the worker may clock themselves in (employee_self_clock).
    self_clock: bool | None = None
    # CONTRACT-PROPOSAL (CQ-68): ADD-48 what my machine does when today.
    task_plan: list[TaskPlanItem] | None = None


# --- shift close (CQ-37, SCP-11) -----------------------------------------------------------------


class ShiftCloseItem(BaseModel):
    kind: str
    message: str
    link: str | None = None


class ShiftCloseCheck(BaseModel):
    shift_id: str
    section_id: str
    blockers: list[ShiftCloseItem]
    warnings: list[ShiftCloseItem]
    closed_at: UtcDateTime | None
    closed_by_name: str | None
    handover_note: str | None
    handover_to_name: str | None
    # #40 / ADD-20 (CQ-55): the actual hours, who takes over and whether they accepted.
    started_at: UtcDateTime | None = None
    ended_at: UtcDateTime | None = None
    handover_to_id: str | None = None
    handover_accepted_at: UtcDateTime | None = None
    handover_accepted_by_name: str | None = None


class CloseShiftRequest(BaseModel):
    section_id: Annotated[str, Field(min_length=1)]
    handover_note: Text
    handover_to_name: str | None = None
    # ADD-20: a named user who accepts the handover; #40: when the section's shift actually ended.
    handover_to_id: str | None = None
    ended_at: UtcDateTime | None = None


class AcceptHandoverRequest(BaseModel):
    section_id: Annotated[str, Field(min_length=1)]


class ShiftClosureOut(BaseModel):
    """ADD-20 (CQ-55): a closed section shift and its handover, for the PM and the person taking over."""

    shift_id: str
    shift_date: dt.date
    shift_kind: Literal["day", "night"]
    section_id: str
    started_at: UtcDateTime | None
    ended_at: UtcDateTime | None
    closed_at: UtcDateTime
    closed_by_name: str
    handover_note: str
    handover_to_id: str | None
    handover_to_name: str | None
    handover_accepted_at: UtcDateTime | None
    handover_accepted_by_name: str | None
    for_me: bool
