"""Wire models mirroring packages/schemas/src/cash.ts."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.money import DecimalString, Money
from app.core.types import UtcDateTime
from app.modules.budget.schemas import BudgetCategory, CashBudgetCheck

CashState = Literal["requested", "approved", "rejected", "released", "partially_accounted", "accounted", "closed"]


Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class CashFieldChange(BaseModel):
    """ADD-63/67 (CQ-72): one field a revision changed, old and new as text."""

    field: str
    old: str | None
    new: str | None


class CashEventOut(BaseModel):
    id: str
    kind: str
    amount: Money | None = None
    actor_name: str
    occurred_at: UtcDateTime
    note: str | None = None
    # CQ-72: the version an approval or revision applies to, and what a revision changed.
    version: int | None = None
    changes: list[CashFieldChange] | None = None


class CashLine(BaseModel):
    description: Text
    amount: Money
    # CQ-73 (ADD-65): goods carry a quantity, so deliveries can be partial.
    quantity: float | None = Field(default=None, gt=0)
    unit: Text | None = None


CashFulfilment = Literal["cash_release", "direct_purchase"]
# additions.md §L (CQ-82): "closed_short" = everything received or closed by an executive's approval.
DeliveryStatus = Literal[
    "not_applicable", "awaiting_delivery", "awaiting_receipt", "partly_received", "received", "closed_short"
]


class DeliveryLine(BaseModel):
    line_index: int = Field(ge=0)
    quantity: float = Field(gt=0)


class ReceivedLine(BaseModel):
    line_index: int = Field(ge=0)
    accepted: float = Field(ge=0)
    damaged: float = Field(ge=0)
    short: float = Field(ge=0)


class DeliveryReceipt(BaseModel):
    received_by_name: str
    received_at: UtcDateTime
    note: str | None
    lines: list[ReceivedLine]


class CashDeliveryOut(BaseModel):
    """ADD-65: delivered on site and received are separate steps by different people."""

    id: str
    delivered_by_name: str
    delivered_at: UtcDateTime
    note: str | None
    lines: list[DeliveryLine]
    received: DeliveryReceipt | None


CashChargeKind = Literal["transport", "delivery", "fees", "other"]


class CashCharge(BaseModel):
    kind: CashChargeKind
    description: str | None = None
    amount: Money


class CashApproval(BaseModel):
    by_id: str
    by_name: str
    at: UtcDateTime
    version: int


class ExchangeRateUsed(BaseModel):
    zwg_per_usd: DecimalString
    date: dt.date
    source: str


class CombinedRequest(BaseModel):
    id: str
    purpose: str
    amount: Money
    requested_at: UtcDateTime


class CashApprovalStatus(BaseModel):
    """ADD-60 (CQ-72): who must approve. 0 within the budget; else 1 up to the limit, 2 different executives above."""

    required: int = Field(ge=0, le=2)
    reason: Literal["within_budget", "unplanned", "over_budget"]
    limit_usd: Money
    total_usd: Money | None
    combined_total_usd: Money | None
    combined_with: list[CombinedRequest]
    rate: ExchangeRateUsed | None
    approvals: list[CashApproval]
    blocked_reason: str | None


class ReceiptOut(BaseModel):
    id: str
    amount: Money
    file_url: str
    status: Literal["submitted", "verified", "rejected"]
    verified_by_name: str | None = None
    # CQ-59 (ADD-28): a receipt or a supplier's invoice.
    kind: Literal["receipt", "invoice"] | None = None


class CashRequestOut(BaseModel):
    """INV-17: request, approval, release, receipts, verification and returned balance stay distinct."""

    id: str
    section_id: str
    requested_by_name: str
    purpose: str
    amount: Money
    state: CashState
    released: Money
    verified: Money
    returned: Money
    unexplained: Money
    events: list[CashEventOut]
    receipts: list[ReceiptOut]
    # CONTRACT-PROPOSAL (CQ-67): ADD-39 the budget category and the check made when it was requested.
    category: BudgetCategory | None = None
    budget_check: CashBudgetCheck | None = None
    # CONTRACT-PROPOSAL (CQ-72): ADD-60–63 supplier, items, charges, version and who must approve.
    supplier: str | None = None
    lines: list[CashLine] | None = None
    charges: list[CashCharge] | None = None
    version: int | None = None
    approval: CashApprovalStatus | None = None
    # CQ-73 (ADD-64/65): how the money goes out and where the goods are.
    fulfilment: CashFulfilment | None = None
    payment_reference: str | None = None
    deliveries: list[CashDeliveryOut] | None = None
    delivery_status: DeliveryStatus | None = None
    # CONTRACT-PROPOSAL (CQ-82): additions.md §L changes after release, closures and supplier obligations.
    amendments: list[CashAmendment] | None = None
    closures: list[CashClosure] | None = None
    obligations: list[SupplierObligationOut] | None = None


class AmendmentApproval(BaseModel):
    by_name: str
    at: UtcDateTime


class CashAmendment(BaseModel):
    """additions.md §L (CQ-82): a change after release, linked to the request: the released money
    stays; the extra needs approval at the level of the new total before it is released."""

    id: str
    version: int
    extra: Money
    new_total: Money
    reason: str
    lines: list[CashLine] | None
    charges: list[CashCharge] | None
    requested_by_name: str
    requested_at: UtcDateTime
    status: Literal["requested", "approved", "rejected", "released"]
    approvals_required: int = Field(ge=0, le=2)
    approvals: list[AmendmentApproval]
    total_usd: Money | None
    within_budget: bool
    decided_by_name: str | None
    decided_at: UtcDateTime | None
    decision_note: str | None


class ClosureLine(BaseModel):
    line_index: int = Field(ge=0)
    quantity: float = Field(gt=0)


class CashClosure(BaseModel):
    """additions.md §L (CQ-82): the Site manager proposes closing quantities that will never arrive;
    an executive approves the financial closure. Partial deliveries stay as recorded."""

    id: str
    lines: list[ClosureLine]
    reason: str
    value: Money | None
    proposed_by_name: str
    proposed_at: UtcDateTime
    status: Literal["proposed", "approved", "rejected"]
    decided_by_name: str | None
    decided_at: UtcDateTime | None
    decision_note: str | None


ObligationKind = Literal["replacement", "refund", "credit"]
ObligationSettlement = Literal["replaced", "refunded", "credited", "waived"]


class SupplierObligationOut(BaseModel):
    """additions.md §L (CQ-82): what a supplier still owes. Open until settled or waived."""

    id: str
    cash_request_id: str
    purpose: str
    supplier: str | None
    kind: ObligationKind
    line_index: int | None
    item: str | None
    quantity: float | None
    amount: Money | None
    reason: str
    status: Literal["open", "settled", "waived"]
    raised_by_name: str
    raised_at: UtcDateTime
    settlement: ObligationSettlement | None
    settled_by_name: str | None
    settled_at: UtcDateTime | None
    settlement_note: str | None
    settlement_reference: str | None
    into_site_cash: bool


class CreateCashRequestRequest(BaseModel):
    section_id: str
    purpose: Text
    amount: Money
    # ADD-39 (CQ-67): within the remaining approved budget it is approved at once; otherwise the Boss decides.
    category: BudgetCategory
    # CQ-72 (ADD-62): when items or charges are given, amount is their sum.
    supplier: Text | None = None
    lines: list[CashLine] | None = None
    charges: list[CashCharge] | None = None
    # CQ-73 (ADD-64): a direct purchase needs a supplier.
    fulfilment: CashFulfilment | None = None


class ReviseCashRequestRequest(BaseModel):
    """ADD-63 (CQ-72): a material change before release; a new version needs fresh approval."""

    reason: Text
    purpose: Text | None = None
    amount: Money | None = None
    supplier: Text | None = None
    lines: list[CashLine] | None = None
    charges: list[CashCharge] | None = None


class ExchangeRateOut(BaseModel):
    id: str
    date: dt.date
    zwg_per_usd: DecimalString
    source: str
    recorded_by_name: str
    recorded_at: UtcDateTime


class CreateExchangeRateRequest(BaseModel):
    date: dt.date
    zwg_per_usd: DecimalString
    source: Text


class CashActionRequest(BaseModel):
    note: str | None = None
    amount: Money | None = None
    # CQ-73 (ADD-64): releasing a direct purchase records the payment and needs its reference.
    reference: Text | None = None


class RecordDeliveryRequest(BaseModel):
    lines: list[DeliveryLine] = Field(min_length=1)
    note: str | None = None


class ReceiveLine(BaseModel):
    line_index: int = Field(ge=0)
    accepted: float = Field(ge=0)
    damaged: float = Field(ge=0)


class ReceiveDeliveryRequest(BaseModel):
    lines: list[ReceiveLine] = Field(min_length=1)
    note: str | None = None


class ReceiptDecisionRequest(BaseModel):
    note: str | None = None
    # ADD-06: the reviewer opened the file and compared it with the request; required to verify.
    compared: bool | None = None


class AmendCashRequestRequest(BaseModel):
    """additions.md §L (CQ-82): the extra amount (and optionally its items and charges) and why."""

    reason: Text
    extra: Money
    lines: list[CashLine] | None = None
    charges: list[CashCharge] | None = None


class DecisionRequest(BaseModel):
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None


class ProposeClosureRequest(BaseModel):
    lines: Annotated[list[ClosureLine], Field(min_length=1)]
    reason: Text


class RaiseObligationRequest(BaseModel):
    kind: ObligationKind
    reason: Text
    line_index: int | None = Field(default=None, ge=0)
    quantity: float | None = Field(default=None, gt=0)
    amount: Money | None = None


class SettleObligationRequest(BaseModel):
    settlement: Literal["replaced", "refunded", "credited"]
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None
    reference: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] | None = None
    # A refund handed to the cashier goes into site cash.
    into_site_cash: bool = False


class WaiveObligationRequest(BaseModel):
    reason: Text
