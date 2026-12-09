"""Wire models mirroring packages/schemas/src/finance.ts (CQ-62, CQ-63, CQ-64)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.money import Money
from app.core.types import UtcDateTime
from app.modules.production.schemas import FunnelStage

CostCategory = Literal["hire", "running", "fuel", "wages", "other"]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class CostEntryOut(BaseModel):
    id: str
    date: dt.date
    category: CostCategory
    description: str
    amount: Money
    equipment_code: str | None
    supplier: str | None
    rate_basis: Literal["day", "hour"] | None
    quantity: float | None
    invoice_ref: str | None
    cash_request_id: str | None
    recorded_by_name: str
    recorded_at: UtcDateTime
    corrected: bool


class CreateCostEntryRequest(BaseModel):
    """ADD-29: append-only; a wrong entry is changed by a correction request (INV-21)."""

    date: dt.date
    category: CostCategory
    description: Text
    amount: Money
    equipment_id: str | None = None
    supplier: str | None = None
    rate_basis: Literal["day", "hour"] | None = None
    quantity: Annotated[float, Field(gt=0)] | None = None
    invoice_ref: str | None = None
    cash_request_id: str | None = None


class GoldSaleOut(BaseModel):
    id: str
    date: dt.date
    grams: float
    price_per_g: Money
    value: Money
    buyer: str | None
    reference: str | None
    recorded_by_name: str
    recorded_at: UtcDateTime


class CreateGoldSaleRequest(BaseModel):
    date: dt.date
    grams: Annotated[float, Field(gt=0)]
    price_per_g: Money
    buyer: str | None = None
    reference: str | None = None


class PnlCostLine(BaseModel):
    category: CostCategory | Literal["cash_spend"]
    label: str
    amount: Money
    entries: int


class ProfitAndLoss(BaseModel):
    """ADD-30 (CQ-63): one currency; the notes say what is not included (INV-26)."""

    from_: dt.date = Field(alias="from", serialization_alias="from")
    to: dt.date
    currency: Literal["USD", "ZWG"]
    gold_sold_g: float
    income: Money
    costs: list[PnlCostLine]
    total_costs: Money
    profit: Money
    notes: list[str]

    model_config = {"populate_by_name": True}


class ReportFuel(BaseModel):
    planned_l: float  # ADD-58 (CQ-70)
    beyond_plan_l: float  # ADD-58 (CQ-70)
    issued_l: float
    field_recorded_l: float
    estimated_l: float
    rows_needing_review: int


class ReportCash(BaseModel):
    requests: int
    requested: Money
    within_plan: Money  # ADD-56 (CQ-70): approved by the System within the budget
    outside_plan: Money  # ADD-56 (CQ-70): approved by a person outside it
    released: Money
    verified: Money
    returned: Money
    unexplained: Money


class ReportMachine(BaseModel):
    equipment_code: str
    deployments: int
    returned: int
    cancelled: int


class ReportAttendance(BaseModel):
    present: int
    late: int
    absent: int
    leave: int


class ReportAlerts(BaseModel):
    critical: int
    warning: int
    info: int


class ReportSummary(BaseModel):
    """ADD-31 (CQ-64): a period's report; stages, fuel columns and cash states stay separate."""

    from_: dt.date = Field(alias="from", serialization_alias="from")
    to: dt.date
    production: list[FunnelStage]
    fuel: ReportFuel
    cash: ReportCash
    equipment: list[ReportMachine]
    attendance: ReportAttendance
    alerts: ReportAlerts
    notes: list[str]

    model_config = {"populate_by_name": True}
