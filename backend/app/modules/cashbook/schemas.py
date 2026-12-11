"""Wire models mirroring packages/schemas/src/cash-book.ts (CONTRACT-PROPOSAL, CQ-83)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, StringConstraints

from app.core.money import Currency, Money
from app.core.types import UtcDateTime

CashBookKind = Literal[
    "opening", "transfer_in", "transfer_out", "cash_released", "balance_returned", "salary_paid", "refund_received"
]


class CashBookLine(BaseModel):
    id: str
    kind: CashBookKind
    direction: Literal["in", "out"]
    amount: Money
    occurred_at: UtcDateTime
    description: str
    reference: str | None
    recorded_by_name: str
    link: str | None
    # The running balance after this line; null before the opening balance (not configured then).
    balance_after: Money | None


class CashBookBalance(BaseModel):
    currency: Currency
    opened_at: UtcDateTime | None
    opening: Money | None
    # Null until an opening balance is recorded ("Not configured", never 0).
    balance: Money | None
    period_in: Money
    period_out: Money


class CashBook(BaseModel):
    date_from: dt.date
    date_to: dt.date
    balances: list[CashBookBalance]
    lines: list[CashBookLine]


class CreateCashBookEntryRequest(BaseModel):
    kind: Literal["opening", "transfer_in", "transfer_out"]
    amount: Money
    occurred_at: dt.datetime
    reference: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] | None = None
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None
