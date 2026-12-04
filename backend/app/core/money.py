"""Money on the wire: {amount: decimal string, currency: USD | ZWG}. Decimal in code, never float."""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, StringConstraints

Currency = Literal["USD", "ZWG"]
DecimalString = Annotated[str, StringConstraints(pattern=r"^-?\d+(\.\d+)?$")]
CENT = Decimal("0.01")


class Money(BaseModel):
    amount: DecimalString
    currency: Currency

    @property
    def value(self) -> Decimal:
        return Decimal(self.amount)


def money(value: Decimal | int | float | str, currency: str) -> Money:
    """A Money with two decimals ("200.00")."""
    amount = Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)
    return Money(amount=f"{amount:.2f}", currency=currency)


def zero(currency: str) -> Money:
    return money(0, currency)
