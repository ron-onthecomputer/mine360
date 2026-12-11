"""Wire models mirroring packages/schemas/src/hire.ts (CONTRACT-PROPOSAL, CQ-76)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.money import Currency, DecimalString, Money
from app.core.types import UtcDateTime

RateBasis = Literal["hourly", "daily", "weekly", "other"]
StandbyRule = Literal["not_charged", "full_rate", "part_rate"]
BreakdownRule = Literal["not_charged", "charged"]
Party = Literal["owner", "site"]
NonNegative = Annotated[float, Field(ge=0)]
Hours = Annotated[float, Field(ge=0, le=24)]


class EquipmentRef(BaseModel):
    id: str
    code: str


class HireAgreementOut(BaseModel):
    id: str
    equipment: EquipmentRef
    supplier: str
    reference: str
    document: str | None
    starts_on: dt.date
    ends_on: dt.date | None
    rate: Money
    rate_basis: RateBasis
    rate_basis_note: str | None
    minimum_hours_per_day: NonNegative | None
    standby_rule: StandbyRule
    standby_pct: Annotated[float, Field(gt=0, le=100)] | None
    breakdown_rule: BreakdownRule
    overtime_rule: str | None
    fuel_by: Party
    maintenance_by: Party
    opening_meter_h: NonNegative | None
    closing_meter_h: NonNegative | None
    status: Literal["active", "ended"]
    created_by_name: str
    created_at: UtcDateTime


class Chargeable(BaseModel):
    quantity: NonNegative
    unit: Literal["h", "day"]


class HireTimeEntryOut(BaseModel):
    id: str
    date: dt.date
    meter_start_h: NonNegative | None
    meter_end_h: NonNegative | None
    working_h: NonNegative
    standby_h: NonNegative
    breakdown_h: NonNegative
    note: str | None
    recorded_by_name: str
    recorded_at: UtcDateTime
    verified_by_name: str | None
    verified_at: UtcDateTime | None
    chargeable: Chargeable
    cost: Money | None
    basis: list[str]
    # additions.md §L (CQ-86): overtime hours under the terms in force that day (null: no terms).
    overtime_h: NonNegative | None


class HireMoneyOut(BaseModel):
    id: str
    reference: str
    date: dt.date
    amount: Money
    recorded_by_name: str
    recorded_at: UtcDateTime


class HireTotals(BaseModel):
    # additions.md §L (CQ-86): verified overtime hours (null when the agreement has no overtime terms).
    overtime_h: NonNegative | None
    productive_h: NonNegative
    chargeable: Chargeable
    cost_incurred: Money | None
    unverified_entries: Annotated[int, Field(ge=0)]
    invoiced: Money
    paid: Money
    balance: Money


class HireOvertimeTermsOut(BaseModel):
    """additions.md §L (CQ-86): structured overtime terms from a date."""

    id: str
    effective_from: dt.date
    included_hours_per_day: Annotated[float, Field(gt=0, le=24)]
    hours_basis: Literal["working", "chargeable"]
    overtime_rate: Money | None
    multiplier: Annotated[float, Field(gt=0)] | None
    rounding: Literal["none", "quarter_hour", "half_hour", "hour"]
    note: str | None
    recorded_by_name: str
    recorded_at: UtcDateTime


class CreateHireOvertimeTermsRequest(BaseModel):
    effective_from: dt.date
    included_hours_per_day: Annotated[float, Field(gt=0, le=24)]
    hours_basis: Literal["working", "chargeable"]
    overtime_rate: DecimalString | None = None
    multiplier: Annotated[float, Field(gt=0, le=10)] | None = None
    rounding: Literal["none", "quarter_hour", "half_hour", "hour"]
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None


class HireAgreementDetail(BaseModel):
    # additions.md §L (CQ-86): every set of overtime terms, oldest first.
    overtime_terms: list[HireOvertimeTermsOut]
    agreement: HireAgreementOut
    entries: list[HireTimeEntryOut]
    invoices: list[HireMoneyOut]
    payments: list[HireMoneyOut]
    totals: HireTotals


class HireAgreementSummary(BaseModel):
    agreement: HireAgreementOut
    totals: HireTotals


class CreateHireAgreementRequest(BaseModel):
    equipment_id: str
    supplier: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    document: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    starts_on: dt.date
    ends_on: dt.date | None = None
    currency: Currency
    rate: DecimalString
    rate_basis: RateBasis
    rate_basis_note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    minimum_hours_per_day: Hours | None = None
    standby_rule: StandbyRule
    standby_pct: Annotated[float, Field(gt=0, le=100)] | None = None
    breakdown_rule: BreakdownRule
    overtime_rule: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None
    fuel_by: Party
    maintenance_by: Party
    opening_meter_h: NonNegative | None = None


class CreateHireTimeEntryRequest(BaseModel):
    date: dt.date
    meter_start_h: NonNegative | None = None
    meter_end_h: NonNegative | None = None
    working_h: Hours
    standby_h: Hours
    breakdown_h: Hours
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None


class RecordHireMoneyRequest(BaseModel):
    reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    date: dt.date
    amount: DecimalString


class EndHireAgreementRequest(BaseModel):
    ends_on: dt.date
    closing_meter_h: NonNegative | None = None
