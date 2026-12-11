"""Wire models mirroring packages/schemas/src/wash-plant.ts (CONTRACT-PROPOSAL, CQ-74)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.types import UtcDateTime
from app.modules.estimates.schemas import EstimateValue

Grade = Literal["high", "low"]
LimitFactor = Literal["stockpile", "throughput", "loading_capacity"]
WeighingKind = Literal["concentrate", "gold_recovered", "cleaned_gold"]
CleanStatus = Literal["planned", "in_progress", "finished", "handed_over"]
NonNegative = Annotated[float, Field(ge=0)]
Positive = Annotated[float, Field(gt=0)]


class WashPlantSettingsOut(BaseModel):
    throughput_tph: Positive | None
    loading_capacity_tph: Positive | None
    planned_stoppage_h: NonNegative | None
    recovery_pct: Annotated[float, Field(gt=0, le=100)] | None
    version: Annotated[int, Field(ge=0)]
    updated_by_name: str | None
    updated_at: UtcDateTime | None


class UpdateWashPlantSettingsRequest(BaseModel):
    throughput_tph: Annotated[float, Field(gt=0, le=1000)] | None
    loading_capacity_tph: Annotated[float, Field(gt=0, le=1000)] | None
    planned_stoppage_h: Annotated[float, Field(ge=0, le=24)] | None
    recovery_pct: Annotated[float, Field(gt=0, le=100)] | None
    version: Annotated[int, Field(ge=0)]


class WashPlantLimit(BaseModel):
    factor: LimitFactor
    max_t: NonNegative | None
    configured: bool
    basis: str


class ObservedFigure(BaseModel):
    value: NonNegative | None
    runs: Annotated[int, Field(ge=0)]
    assumptions: list[str]


class PileRef(BaseModel):
    id: str
    name: str
    grade: Grade


class WashPlantLimits(BaseModel):
    shift_id: str
    date: dt.date
    pile: PileRef | None
    stockpile_available_t: EstimateValue
    shift_h: NonNegative
    planned_stoppage_h: NonNegative | None
    operating_h: NonNegative
    throughput_tph: Positive | None
    observed_tph: ObservedFigure
    loading_capacity_tph: Positive | None
    recovery_pct: Positive | None
    observed_recovery_pct: ObservedFigure
    pile_grade_g_per_t: NonNegative | None
    grade_basis: str
    limits: list[WashPlantLimit]
    limiting_factor: LimitFactor | None
    max_processable_t: NonNegative | None


class WashPlantTargetOut(BaseModel):
    shift_id: str
    pile: PileRef
    planned_feed_t: NonNegative
    planned_processed_t: NonNegative
    note: str | None
    limiting_factor: LimitFactor | None
    max_processable_t: NonNegative | None
    expected_gold_g: EstimateValue
    set_by_name: str
    set_at: UtcDateTime


class SetWashPlantTargetRequest(BaseModel):
    pile_id: str
    planned_feed_t: Annotated[float, Field(ge=0, le=100000)]
    planned_processed_t: Annotated[float, Field(ge=0, le=100000)]
    note: Annotated[str, Field(max_length=500)] | None = None


class ShiftBrief(BaseModel):
    id: str
    kind: Literal["day", "night"]
    starts_at: UtcDateTime
    ends_at: UtcDateTime


class WashPlantShiftRow(BaseModel):
    shift: ShiftBrief
    target: WashPlantTargetOut | None


class WashPlantDay(BaseModel):
    date: dt.date
    shifts: list[WashPlantShiftRow]
    target_feed_t: NonNegative | None
    target_processed_t: NonNegative | None
    actual_fed_t: EstimateValue
    actual_processed_t: EstimateValue
    expected_gold_g: EstimateValue
    measured_gold_g: EstimateValue


class CleanWeighingOut(BaseModel):
    id: str
    kind: WeighingKind
    quantity: NonNegative
    unit: Literal["kg", "g"]
    method: str
    place: str | None
    evidence: str | None
    weighed_by_name: str
    weighed_at: UtcDateTime
    verified_by_name: str | None
    verified_at: UtcDateTime | None


class CleanProductionRunOut(BaseModel):
    id: str
    date: dt.date
    pile: PileRef
    tonnes_fed: NonNegative | None
    gold_g: NonNegative | None


class PersonRef(BaseModel):
    id: str
    name: str


class CleanProductionHandover(BaseModel):
    released_by_name: str
    received_by: PersonRef
    handed_at: UtcDateTime
    destination: str


class CleanProductionDifference(BaseModel):
    kind: Literal["recovered_vs_expected", "cleaned_vs_recovered"]
    message: str


class CleanProductionOut(BaseModel):
    id: str
    status: CleanStatus
    planned_date: dt.date
    planned_start_at: UtcDateTime
    people: list[PersonRef]
    runs: list[CleanProductionRunOut]
    source_material: str | None
    expected_gold_g: EstimateValue
    started_at: UtcDateTime | None
    finished_at: UtcDateTime | None
    interruptions: str | None
    weighings: list[CleanWeighingOut]
    handover: CleanProductionHandover | None
    differences: list[CleanProductionDifference]
    explanation: str | None
    planned_by_name: str
    created_at: UtcDateTime


class CreateCleanProductionRequest(BaseModel):
    planned_date: dt.date
    planned_start_at: UtcDateTime
    run_ids: Annotated[list[str], Field(min_length=1)]
    people_ids: Annotated[list[str], Field(min_length=1)]
    source_material: Annotated[str, Field(max_length=200)] | None = None


class CleanProductionTimeRequest(BaseModel):
    occurred_at: UtcDateTime
    interruptions: Annotated[str, Field(max_length=500)] | None = None


class RecordCleanWeighingRequest(BaseModel):
    kind: WeighingKind
    quantity: Annotated[float, Field(ge=0, le=1_000_000)]
    method: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    place: Annotated[str, Field(max_length=200)] | None = None
    evidence: Annotated[str, Field(max_length=300)] | None = None


class ExplainCleanProductionRequest(BaseModel):
    explanation: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=1000)]


class HandOverCleanProductionRequest(BaseModel):
    received_by_id: str
    destination: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    occurred_at: UtcDateTime
