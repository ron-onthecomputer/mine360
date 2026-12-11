"""Wire models mirroring packages/schemas/src/budget.ts (CONTRACT-PROPOSAL, CQ-67)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.core.money import Currency, Money
from app.core.types import UtcDateTime

BudgetCategory = Literal["fuel", "food", "parts", "ppe", "transport", "other", "salaries"]
BudgetLineState = Literal["pending", "approved", "rejected"]
BUDGET_MAX_DAYS = 31


class BudgetLineOut(BaseModel):
    """Only an approved line is budget. spent = approved cash counted against it; remaining = amount −
    spent for an approved line (negative when overspent), else null."""

    id: str
    category: BudgetCategory
    amount: Money
    state: BudgetLineState
    proposed_by_name: str
    proposed_at: UtcDateTime
    decided_by_name: str | None = None
    decided_at: UtcDateTime | None = None
    decision_note: str | None = None
    spent: Money
    remaining: Money | None


class BudgetPlanOut(BaseModel):
    id: str
    starts_on: dt.date
    ends_on: dt.date
    currency: Currency
    note: str | None = None
    created_by_name: str
    created_at: UtcDateTime
    lines: list[BudgetLineOut]


class BudgetLineInput(BaseModel):
    category: BudgetCategory
    amount: Money


class CreateBudgetPlanRequest(BaseModel):
    starts_on: dt.date
    ends_on: dt.date
    currency: Currency
    note: str | None = None
    lines: Annotated[list[BudgetLineInput], Field(min_length=1)]


class BudgetLineDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
    note: str | None = None


class CashBudgetCheck(BaseModel):
    """ADD-39: what the server found when the cash request was made, kept with it."""

    category: BudgetCategory
    plan_id: str | None
    line_id: str | None
    starts_on: dt.date | None
    ends_on: dt.date | None
    budget: Money | None
    spent: Money
    remaining: Money | None
    within: bool
    overrun: Money | None
