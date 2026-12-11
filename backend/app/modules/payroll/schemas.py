"""Wire models mirroring packages/schemas/src/payroll.ts (CONTRACT-PROPOSAL, CQ-78)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.money import Currency, DecimalString, Money
from app.core.types import UtcDateTime
from app.modules.budget.schemas import CashBudgetCheck

PayBasis = Literal["hourly", "daily", "monthly", "output"]
AdjustmentKind = Literal["overtime", "allowance", "advance", "deduction"]
PayMethod = Literal["cash", "bank_transfer", "mobile_money"]
# additions.md §L (CQ-83): site cash (the cashier, reduces the cash book) or head office (does not).
FundingSource = Literal["site_cash", "head_office"]


class PersonRef(BaseModel):
    id: str
    name: str


class PayTermsOut(BaseModel):
    id: str
    employee: PersonRef
    basis: PayBasis
    rate: Money
    output_unit: str | None
    effective_from: dt.date
    effective_to: dt.date | None
    set_by_name: str
    set_at: UtcDateTime


class CreatePayTermsRequest(BaseModel):
    employee_id: str
    basis: PayBasis
    currency: Currency
    rate: DecimalString
    output_unit: Annotated[str, StringConstraints(strip_whitespace=True, max_length=16)] | None = None
    effective_from: dt.date


class PayAdjustmentOut(BaseModel):
    id: str
    kind: AdjustmentKind
    amount: Money
    note: str
    recorded_by_name: str
    recorded_at: UtcDateTime


class PayPaymentOut(BaseModel):
    id: str
    amount: Money
    date: dt.date
    reference: str
    method: PayMethod
    funding_source: FundingSource
    paid_by_name: str
    recorded_by_name: str
    recorded_at: UtcDateTime


class PayLine(BaseModel):
    employee: PersonRef
    basis: PayBasis | None
    days_present: Annotated[int, Field(ge=0)]
    hours_clocked: Annotated[float, Field(ge=0)]
    output: Annotated[float, Field(ge=0)] | None
    base: Money | None
    adjustments: list[PayAdjustmentOut]
    amount_due: Money | None
    paid: Money | None
    balance: Money | None
    payments: list[PayPaymentOut]
    breakdown: list[str]
    missing: str | None


class PayTotal(BaseModel):
    currency: Currency
    due: Money
    paid: Money
    outstanding: Money


class PayRunEvent(BaseModel):
    kind: str
    actor_name: str
    at: UtcDateTime
    note: str | None


class PayApproval(BaseModel):
    by_name: str
    at: UtcDateTime


class PayRunOut(BaseModel):
    id: str
    period_from: dt.date
    period_to: dt.date
    status: Literal["prepared", "approved", "paid"]
    version: Annotated[int, Field(gt=0)]
    lines: list[PayLine]
    totals: list[PayTotal]
    employees_without_terms: Annotated[int, Field(ge=0)]
    prepared_by_name: str
    prepared_at: UtcDateTime
    approved_by_name: str | None
    approved_at: UtcDateTime | None
    history: list[PayRunEvent]
    # additions.md §L (CQ-81): above the limit (USD) two different executives approve; the total in USD
    # (null when a ZWG amount has no rate, which then needs two); approvals of the current version.
    approvals_required: Annotated[int, Field(ge=1, le=2)]
    approvals: list[PayApproval]
    limit_usd: Money
    total_usd: Money | None
    # additions.md §L (CQ-83): the salaries line of the approved budget the run is paid from.
    budget_check: CashBudgetCheck | None


class CreatePayRunRequest(BaseModel):
    period_from: dt.date
    period_to: dt.date


class CreatePayAdjustmentRequest(BaseModel):
    employee_id: str
    kind: AdjustmentKind
    amount: DecimalString
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class CreatePayPaymentRequest(BaseModel):
    employee_id: str
    amount: DecimalString
    date: dt.date
    reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    method: PayMethod
    funding_source: FundingSource
    # Who paid, when head office paid (a name or "Head office"); site cash is paid by the recorder.
    paid_by: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None


class MyPayLine(BaseModel):
    pay_run_id: str
    period_from: dt.date
    period_to: dt.date
    approved_at: UtcDateTime
    line: PayLine
