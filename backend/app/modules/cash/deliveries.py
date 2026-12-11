"""Goods delivered on site and received (ADD-65, CQ-73; mock: packages/mocks/src/deliveries.ts).

"Delivered on site" and "Received" are separate records by different people; the Site manager
confirms receipt (delivery.receive). Deliveries may be partial and never exceed what was ordered;
the receiver records accepted and damaged per item and the rest is short. Approval or payment never
marks goods received, and a partial delivery never completes the request.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.cash.models import CashDelivery, CashRequest
from app.modules.cash.schemas import (
    CashDeliveryOut,
    DeliveryLine,
    DeliveryReceipt,
    DeliveryStatus,
    ReceivedLine,
)


@dataclass(frozen=True)
class LineTotal:
    index: int
    ordered: float | None
    delivered: float
    accepted: float


async def deliveries_of(session: AsyncSession, request_id: str) -> list[CashDelivery]:
    return list(
        (
            await session.execute(
                select(CashDelivery)
                .where(CashDelivery.cash_request_id == request_id)
                .order_by(CashDelivery.delivered_at, CashDelivery.id)
            )
        ).scalars()
    )


def line_totals(row: CashRequest, deliveries: Sequence[CashDelivery]) -> list[LineTotal]:
    totals: list[LineTotal] = []
    for index, line in enumerate(row.lines or []):
        delivered = sum(float(x["quantity"]) for d in deliveries for x in d.lines if x["line_index"] == index)
        accepted = sum(
            float(x["accepted"]) for d in deliveries for x in (d.received_lines or []) if x["line_index"] == index
        )
        quantity: Any = line.get("quantity")
        totals.append(LineTotal(index, float(quantity) if quantity is not None else None, delivered, accepted))
    return totals


def delivery_status(
    row: CashRequest, deliveries: Sequence[CashDelivery], closed: dict[int, float] | None = None
) -> DeliveryStatus:
    """additions.md §L: quantities closed by an executive's approval count as settled ("closed_short")."""
    closed = closed or {}
    tracked = [t for t in line_totals(row, deliveries) if t.ordered is not None]
    if not tracked:
        return "not_applicable"
    if any(d.received_at is None for d in deliveries):
        return "awaiting_receipt"
    if all(t.accepted >= (t.ordered or 0) for t in tracked):
        return "received"
    if all(t.accepted + closed.get(t.index, 0.0) >= (t.ordered or 0) - 1e-9 for t in tracked):
        return "closed_short"
    return "partly_received" if deliveries else "awaiting_delivery"


def delivery_view(delivery: CashDelivery) -> CashDeliveryOut:
    received = (
        DeliveryReceipt(
            received_by_name=delivery.received_by_name or "",
            received_at=delivery.received_at,
            note=delivery.received_note,
            lines=[ReceivedLine.model_validate(x) for x in delivery.received_lines or []],
        )
        if delivery.received_at is not None
        else None
    )
    return CashDeliveryOut(
        id=delivery.id,
        delivered_by_name=delivery.delivered_by_name,
        delivered_at=delivery.delivered_at,
        note=delivery.note,
        lines=[DeliveryLine.model_validate(x) for x in delivery.lines],
        received=received,
    )


def fmt_qty(value: float) -> str:
    return f"{value:g}"
