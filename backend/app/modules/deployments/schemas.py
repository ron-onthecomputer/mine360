"""Wire models mirroring packages/schemas/src/deployments.ts."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.types import UtcDateTime
from app.modules.equipment.schemas import OperatingProfileOut

DeploymentStatus = Literal["released", "departed", "working", "paused", "finished", "returned", "cancelled"]
EventKind = Literal[
    "released", "departed", "work_started", "paused", "resumed", "fuel_added", "finished", "returned", "cancelled",
    "operator_changed",
]  # fmt: skip
TimeSource = Literal["manual", "camera", "gps", "system"]
MeasurementStatus = Literal["measured", "not_yet_available", "not_measurable"]
NonNegative = Annotated[float, Field(ge=0)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class EquipmentRef(BaseModel):
    id: str
    code: str


class SupportRef(EquipmentRef):
    role: str


class OperatorRef(BaseModel):
    id: str
    name: str


class WorkArea(BaseModel):
    id: str
    name: str


class DeploymentOut(BaseModel):
    id: str
    shift_id: str
    section_id: str
    primary_equipment: EquipmentRef
    operator: OperatorRef
    support_equipment: list[SupportRef]
    support_unavailable_reason: str | None = None
    status: DeploymentStatus
    planned_start_at: UtcDateTime
    planned_finish_at: UtcDateTime
    one_way_distance_km: NonNegative
    planned_working_h: NonNegative
    planned_idle_h: NonNegative
    fuel_at_release_l: NonNegative
    fuel_check_method: str
    departure_alert_after_min: Annotated[int, Field(ge=0)]
    low_fuel_warning_margin_l: NonNegative
    cancel_reason: str | None = None
    # CONTRACT-PROPOSAL (CQ-39)
    work_area: WorkArea | None = None
    supervisor_expected_t: NonNegative | None = None
    # INV-05: operating figures frozen at release.
    snapshot: OperatingProfileOut


class DeploymentEventOut(BaseModel):
    id: str
    kind: EventKind
    occurred_at: UtcDateTime
    recorded_at: UtcDateTime
    source: TimeSource
    reported_by_name: str | None = None
    camera_observation_id: str | None = None
    payload: dict[str, Any]


class PauseOut(BaseModel):
    """CONTRACT-PROPOSAL: the contract has no Pause entity; /pauses/{pid}/end needs its id."""

    id: str
    deployment_id: str
    reason: str
    engine_running: bool
    started_at: UtcDateTime
    ended_at: UtcDateTime | None


# --- requests ----------------------------------------------------------------------------------


class ReleaseDeploymentRequest(BaseModel):
    shift_id: Annotated[str, Field(min_length=1)]
    section_id: Annotated[str, Field(min_length=1)]
    primary_equipment_id: Annotated[str, Field(min_length=1)]
    operator_id: Annotated[str, Field(min_length=1)]
    support_equipment_ids: list[Annotated[str, Field(min_length=1)]]
    support_unavailable_reason: str | None = None
    planned_start_at: UtcDateTime
    planned_finish_at: UtcDateTime
    one_way_distance_km: NonNegative
    planned_working_h: NonNegative
    planned_idle_h: NonNegative
    fuel_at_release_l: NonNegative
    fuel_check_method: Annotated[str, Field(min_length=1)]
    departure_alert_after_min: Annotated[int, Field(ge=0)]
    low_fuel_warning_margin_l: NonNegative
    # CONTRACT-PROPOSAL (CQ-39)
    work_area_id: str | None = None
    expected_output_t: NonNegative | None = None


class CancelDeploymentRequest(BaseModel):
    reason: Reason  # INV-08


class ChangeOperatorRequest(BaseModel):
    """ADD-76 (CQ-75): a new operator takes over mid-shift; the reason is required."""

    operator_id: str
    occurred_at: UtcDateTime
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class OperatorPeriod(BaseModel):
    """ADD-76: one operator's period on a deployment; the last one is open."""

    operator: OperatorRef
    from_: UtcDateTime = Field(alias="from", serialization_alias="from")
    to: UtcDateTime | None
    changed_by_name: str | None
    reason: str | None

    model_config = {"populate_by_name": True, "serialize_by_alias": True}


class DepartDeploymentRequest(BaseModel):
    occurred_at: UtcDateTime
    note: str | None = None


class OccurredAtRequest(BaseModel):
    occurred_at: UtcDateTime


class StartPauseRequest(BaseModel):
    """INV-12: a reason and the engine state are required."""

    reason: Reason
    engine_running: bool
    started_at: UtcDateTime


class EndPauseRequest(BaseModel):
    ended_at: UtcDateTime


class FuelAddedRequest(BaseModel):
    litres: Annotated[float, Field(gt=0)]
    occurred_at: UtcDateTime
    note: str


class MeasurementInput(BaseModel):
    """INV-10: (quantity + unit + method) or (status + reason).

    Fields are optional on purpose: the rule is checked by the service so a breach answers
    MEASUREMENT_REQUIRED_OR_REASON with field errors, as the contract asks.
    """

    status: MeasurementStatus | None = None
    quantity: NonNegative | None = None
    unit: Literal["t", "m3"] | None = None
    method: str | None = None
    reason_if_missing: str | None = None


class RecordMeasurementRequest(BaseModel):
    """ADD-08: the figure that was not yet available at the finish."""

    measurement: MeasurementInput | None = None


class FinishDeploymentRequest(BaseModel):
    occurred_at: UtcDateTime
    measurement: MeasurementInput | None = None
