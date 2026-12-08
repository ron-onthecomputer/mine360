"""Wire models mirroring packages/schemas/src/planning.ts (CONTRACT-PROPOSAL, CQ-68)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.core.types import UtcDateTime
from app.modules.estimates.schemas import EstimateValue
from app.modules.stockpiles.schemas import ActualTonnesPerLitre

OreGradeLabel = Literal["high", "low"]
ExcavatorTaskKind = Literal["scraping", "loading_tippers", "stockpiling", "road_work", "other"]
NonNegative = Annotated[float, Field(ge=0)]


class Ref(BaseModel):
    id: str
    name: str


class OreGradingOut(BaseModel):
    """ADD-43: rock % = 100 − sand %; `current` = the latest grading of its area and date."""

    id: str
    date: dt.date
    work_area: Ref
    sand_pct: Annotated[float, Field(ge=0, le=100)]
    rock_pct: Annotated[float, Field(ge=0, le=100)]
    grade_g_per_t: NonNegative
    label: OreGradeLabel
    geologist_name: str
    note: str | None = None
    entered_by_name: str
    entered_at: UtcDateTime
    current: bool


class CreateOreGradingRequest(BaseModel):
    date: dt.date
    work_area_id: str
    sand_pct: Annotated[float, Field(ge=0, le=100)]
    grade_g_per_t: NonNegative
    label: OreGradeLabel
    geologist_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    note: str | None = None


class EquipmentRef(BaseModel):
    id: str
    code: str


class FuelPlanLineOut(BaseModel):
    equipment: EquipmentRef
    category: str
    fuel_l: NonNegative
    oil_l: NonNegative
    grease_kg: NonNegative


class AreaGrading(BaseModel):
    grade_g_per_t: NonNegative
    label: OreGradeLabel
    sand_pct: float


class AreaPlanLineOut(BaseModel):
    work_area: Ref
    planned_t: Annotated[float, Field(gt=0)]
    grading: AreaGrading | None
    expected_gold_g: NonNegative | None


class PlanTotals(BaseModel):
    fuel_l: NonNegative
    oil_l: NonNegative
    grease_kg: NonNegative
    expected_t: NonNegative
    expected_gold_g: NonNegative | None
    planned_t_per_l: NonNegative | None


class DayOutput(BaseModel):
    forecast_t: EstimateValue
    forecast_gold_g: EstimateValue
    measured_t: EstimateValue


class DailyPlanOut(BaseModel):
    date: dt.date
    note: str | None = None
    set_by_name: str
    set_at: UtcDateTime
    fuel_lines: list[FuelPlanLineOut]
    area_lines: list[AreaPlanLineOut]
    totals: PlanTotals
    baseline_t_per_l: Annotated[float, Field(gt=0)] | None
    output: DayOutput
    # CQ-69 (ADD-53): what the day actually moved per litre, once it has started.
    actual: ActualTonnesPerLitre | None = None


class ProductionPlanPeriod(BaseModel):
    """A week (or any period) is the sum of its days (ADD-44)."""

    model_config = ConfigDict(populate_by_name=True)

    from_: dt.date = Field(alias="from", serialization_alias="from")
    to: dt.date
    baseline_t_per_l: Annotated[float, Field(gt=0)] | None
    days: list[DailyPlanOut]
    totals: PlanTotals


class FuelLineInput(BaseModel):
    equipment_id: str
    fuel_l: NonNegative
    oil_l: NonNegative
    grease_kg: NonNegative


class AreaLineInput(BaseModel):
    work_area_id: str
    planned_t: Annotated[float, Field(gt=0)]


class SetDailyPlanRequest(BaseModel):
    note: str | None = None
    fuel_lines: list[FuelLineInput]
    area_lines: list[AreaLineInput]


class TaskPlanItem(BaseModel):
    id: str
    kind: ExcavatorTaskKind
    other_text: str | None = None
    from_at: UtcDateTime
    to_at: UtcDateTime


class DeploymentTaskPlanOut(BaseModel):
    deployment_id: str
    tasks: list[TaskPlanItem]
    set_by_name: str | None
    set_at: UtcDateTime | None


class TaskInput(BaseModel):
    kind: ExcavatorTaskKind
    other_text: str | None = None
    from_at: UtcDateTime
    to_at: UtcDateTime


class SetTaskPlanRequest(BaseModel):
    tasks: list[TaskInput]


class FuelPlanCheck(BaseModel):
    """ADD-58: a fuel request against the machine's planned litres for the day."""

    date: dt.date
    planned_l: NonNegative | None
    committed_l: NonNegative
    remaining_l: float | None
    within: bool
    over_l: NonNegative | None
