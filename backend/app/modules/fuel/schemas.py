"""Wire models mirroring packages/schemas/src/fuel.ts and requests.ts (fuel requests)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.money import DecimalString, Money
from app.core.types import UtcDateTime
from app.modules.deployments.schemas import EquipmentRef
from app.modules.planning.schemas import FuelPlanCheck

NonNegative = Annotated[float, Field(ge=0)]
Positive = Annotated[float, Field(gt=0)]
FuelRequestState = Literal["requested", "approved", "rejected", "received"]


class LastCount(BaseModel):
    litres: NonNegative
    counted_at: UtcDateTime


class FuelTankOut(BaseModel):
    id: str
    name: str
    capacity_l: NonNegative
    book_balance_l: float
    last_count: LastCount | None = None


class IssueEstimate(BaseModel):
    """CQ-61 (ADD-26): what one fuel issue buys, an estimate with its assumptions (never a ledger figure,
    INV-18). usable = level after − low-fuel threshold; working hours = (usable − travel there and back −
    idle) ÷ working L/h; output = working hours × cycles per hour × bucket × fill × density."""

    level_after_l: float
    usable_l: float
    travel_l: float
    idle_l: float
    working_h: float | None
    next_refill_at: UtcDateTime | None
    expected_output_t: float | None
    assumptions: list[str]
    available: bool


class FuelPriceOut(BaseModel):
    """CQ-84: a delivery's price from its supplier document, verified by the cashier."""

    id: str
    movement_id: str
    kind: Literal["quotation", "invoice"]
    supplier: str
    reference: str
    document_date: dt.date
    usd_per_l: DecimalString
    recorded_by_name: str
    recorded_at: UtcDateTime
    verified_by_name: str | None
    verified_at: UtcDateTime | None


class FuelPriceInput(BaseModel):
    kind: Literal["quotation", "invoice"]
    supplier: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    document_date: dt.date
    usd_per_l: DecimalString


class StockLayer(BaseModel):
    """Litres still in the tank from one delivery, oldest first, at its price (null: not recorded)."""

    movement_id: str | None
    delivered_at: UtcDateTime | None
    supplier: str | None
    reference: str | None
    litres: float
    usd_per_l: DecimalString | None
    price_kind: Literal["quotation", "invoice"] | None
    verified: bool
    value: Money | None


class TankStockValue(BaseModel):
    tank_id: str
    name: str
    book_balance_l: float
    priced_l: float
    unpriced_l: float
    value: Money
    layers: list[StockLayer]


class FuelMoneyApproval(BaseModel):
    by_name: str
    at: UtcDateTime


class FuelMoneyCheck(BaseModel):
    """CQ-84: fuel beyond the plan in USD at the oldest litres' prices; the approval limits apply."""

    usd_per_l: DecimalString | None
    value: Money | None
    basis: list[str]
    required: Annotated[int, Field(ge=1, le=2)]
    limit_usd: Money
    approvals: list[FuelMoneyApproval]


class FuelMovementOut(BaseModel):
    id: str
    tank_id: str
    kind: Literal["delivery", "issue", "count_adjustment"]
    litres: float
    equipment_code: str | None = None
    deployment_id: str | None = None
    occurred_at: UtcDateTime
    recorded_by_name: str
    evidence: str | None = None
    level_after_l: float | None = None
    issue_estimate: IssueEstimate | None = None
    # CQ-68 (ADD-58): an issue past the machine's fuel plan for the day, flagged for the Boss.
    beyond_plan: bool | None = None
    # CQ-84 (additions.md §L): a delivery's prices (quotation and invoice), oldest first.
    prices: list[FuelPriceOut] | None = None


class CreateFuelMovementRequest(BaseModel):
    """CONTRACT-PROPOSAL: physical counts go to POST /fuel/counts."""

    tank_id: Annotated[str, Field(min_length=1)]
    kind: Literal["delivery", "issue"]
    litres: Positive
    equipment_id: str | None = None
    deployment_id: str | None = None
    occurred_at: UtcDateTime
    evidence: str | None = None
    # ADD-26: the machine's tank level just after the issue (optional, improves the estimate).
    level_after_l: NonNegative | None = None
    # CQ-84: a delivery's price from its supplier document.
    price: FuelPriceInput | None = None


class CreateFuelCountRequest(BaseModel):
    tank_id: Annotated[str, Field(min_length=1)]
    litres: NonNegative
    counted_at: UtcDateTime


class FuelReconRow(BaseModel):
    """INV-18: separate columns, never merged; sensor_l is null without a sensor."""

    equipment_code: str
    date: dt.date
    issued_l: float
    field_recorded_l: float
    estimated_l: float
    sensor_l: float | None
    variance_flag: bool


class FuelReceived(BaseModel):
    litres: Positive
    received_at: UtcDateTime
    confirmed_by_name: str
    lasts_until_at: UtcDateTime | None
    lasts_assumptions: list[str]


class FuelRequestOut(BaseModel):
    """CONTRACT-PROPOSAL (CQ-32)."""

    id: str
    section_id: str
    equipment: EquipmentRef
    deployment_id: str | None = None
    litres_requested: Positive
    reason: str
    low_fuel: bool
    state: FuelRequestState
    requested_by_name: str
    requested_at: UtcDateTime
    decided_by_name: str | None = None
    decided_at: UtcDateTime | None = None
    decision_note: str | None = None
    received: FuelReceived | None = None
    # CQ-68 (ADD-58): the check against the machine's fuel plan for the day.
    plan_check: FuelPlanCheck | None = None
    # CQ-84 (additions.md §L): beyond the plan, its USD value and who must approve.
    money_check: FuelMoneyCheck | None = None


class CreateFuelRequestRequest(BaseModel):
    section_id: Annotated[str, Field(min_length=1)]
    equipment_id: Annotated[str, Field(min_length=1)]
    deployment_id: str | None = None
    litres: Positive
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    low_fuel: bool


class FuelRequestDecisionRequest(BaseModel):
    note: str | None = None


class FuelReceivedRequest(BaseModel):
    litres: Positive
    received_at: UtcDateTime
