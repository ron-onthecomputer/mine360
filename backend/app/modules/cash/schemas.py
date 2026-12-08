"""Wire models mirroring packages/schemas/src/cash.ts."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, StringConstraints

from app.core.money import Money
from app.core.types import UtcDateTime
from app.modules.budget.schemas import BudgetCategory, CashBudgetCheck

CashState = Literal["requested", "approved", "rejected", "released", "partially_accounted", "accounted", "closed"]


class CashEventOut(BaseModel):
    id: str
    kind: str
    amount: Money | None = None
    actor_name: str
    occurred_at: UtcDateTime
    note: str | None = None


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


class CreateCashRequestRequest(BaseModel):
    section_id: str
    purpose: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    amount: Money
    # ADD-39 (CQ-67): within the remaining approved budget it is approved at once; otherwise the Boss decides.
    category: BudgetCategory


class CashActionRequest(BaseModel):
    note: str | None = None
    amount: Money | None = None


class ReceiptDecisionRequest(BaseModel):
    note: str | None = None
    # ADD-06: the reviewer opened the file and compared it with the request; required to verify.
    compared: bool | None = None
