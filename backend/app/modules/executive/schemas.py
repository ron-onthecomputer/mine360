"""Wire models mirroring packages/schemas/src/executive.ts (CQ-70)."""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, Field

from app.core.money import Money
from app.modules.budget.schemas import BudgetCategory
from app.modules.estimates.schemas import EstimateValue
from app.modules.production.schemas import FunnelStage


class ExecutiveFuel(BaseModel):
    """ADD-54, ADD-58, INV-18: planned, issued, field-recorded and estimated litres apart."""

    planned_l: float
    issued_l: float
    field_recorded_l: float
    estimated_l: float
    beyond_plan_l: float
    planned_t_per_l: float | None
    actual_t_per_l: float | None
    baseline_t_per_l: float | None


class CashWaiting(BaseModel):
    count: int
    amount: Money


class ExecutiveCashCategory(BaseModel):
    category: BudgetCategory
    budget: Money | None
    within_plan: Money
    outside_plan: Money
    waiting: Money


class ExecutiveCash(BaseModel):
    """ADD-56, INV-17: USD; each state its own figure, the unexplained balance always present."""

    within_plan: Money
    outside_plan: Money
    waiting: CashWaiting
    released: Money
    verified: Money
    returned: Money
    unexplained: Money
    categories: list[ExecutiveCashCategory]


class SectionStages(BaseModel):
    section: str
    stages: list[FunnelStage]


class ExecutiveOutput(BaseModel):
    """INV-11, INV-16: the plan, the trip estimate and the stage records apart."""

    expected_t: EstimateValue
    expected_gold_g: EstimateValue
    stockpile_t: EstimateValue
    stages: list[FunnelStage]
    by_section: list[SectionStages]


class SectionRef(BaseModel):
    id: str
    name: str


class SectionProblems(BaseModel):
    section: SectionRef | None
    open: int
    critical_open: int
    resolved: int


class ExecutiveAttendance(BaseModel):
    present: int
    late: int
    absent: int
    leave: int


class ExecutiveDecisions(BaseModel):
    budget_lines: int
    cash_requests: int
    fuel_requests: int


class ExecutiveSummary(BaseModel):
    """ADD-54: a day, week or month for the Boss, [from, to)."""

    from_: dt.date = Field(alias="from", serialization_alias="from")
    to: dt.date
    fuel: ExecutiveFuel
    cash: ExecutiveCash
    output: ExecutiveOutput
    problems: list[SectionProblems]
    attendance: ExecutiveAttendance
    decisions: ExecutiveDecisions
    notes: list[str]

    model_config = {"populate_by_name": True}


class MachineRef(BaseModel):
    id: str
    code: str
    category: str


class MachinePerson(BaseModel):
    id: str
    name: str
    source: Literal["release", "crew_list"]


class MachineDayRow(BaseModel):
    """ADD-55: who ran a machine on a day, its hours, fuel and output (expected and measured apart)."""

    equipment: MachineRef
    section: SectionRef | None
    used: bool
    people: list[MachinePerson]
    deployments: int
    hours_worked: float | None
    fuel_issued_l: float
    fuel_planned_l: float | None
    expected_t: float | None
    measured_t: float | None
    not_measured_reason: str | None
    plant_fed_t: float | None


class MachineDay(BaseModel):
    date: dt.date
    rows: list[MachineDayRow]


class TrendDay(BaseModel):
    """ADD-54: one day of the Boss's trends; plan and actual apart (INV-11), a missing stage is null."""

    date: dt.date
    fuel_planned_l: float | None
    fuel_issued_l: float
    stockpiled_t: float | None
    processed_t: float | None
    gold_g: float | None


class ExecutiveTrend(BaseModel):
    from_: dt.date = Field(alias="from", serialization_alias="from")
    to: dt.date
    days: list[TrendDay]

    model_config = {"populate_by_name": True}
