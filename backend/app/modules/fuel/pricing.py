"""Diesel prices and the cost of fuel in the tanks (additions.md §L, CQ-84; mock: packages/mocks/src/fuel-pricing.ts).

- Each delivery's price comes from its supplier document: the Fuel Controller records it, the cashier
  (never the recorder) verifies it. A quotation supports approval, the invoice reconciliation; both
  are kept and the newest invoice wins, so a price difference stays visible.
- Fuel leaves a tank **oldest delivery first** (the client's choice): an issue costs the price of the
  oldest litres still in the tank. Fuel in the tank before any priced delivery, or found by a count, has
  no price ("not recorded"), never 0.
- Fuel beyond the plan is valued at the price of the next litres to leave the site's main tank and put
  through the approval limits in USD (one executive up to the limit, two above; two when no price).
  It is approved on the fuel request itself: issuing depot fuel is not a new supplier payment.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.money import CENT, Money, money
from app.modules.cash import approvals
from app.modules.fuel.models import FuelMovement, FuelPrice, FuelTank
from app.modules.fuel.schemas import (
    FuelMoneyCheck,
    FuelPriceInput,
    FuelPriceOut,
    StockLayer,
    TankStockValue,
)

EPSILON = 1e-6


@dataclass
class Layer:
    movement_id: str | None
    delivered_at: datetime | None
    litres: float
    price: FuelPrice | None


def price_view(p: FuelPrice) -> FuelPriceOut:
    return FuelPriceOut(
        id=p.id, movement_id=p.movement_id, kind=p.kind, supplier=p.supplier, reference=p.reference,
        document_date=p.document_date, usd_per_l=f"{p.usd_per_l.normalize():f}", recorded_by_name=p.recorded_by_name,
        recorded_at=p.recorded_at, verified_by_name=p.verified_by_name, verified_at=p.verified_at,
    )  # fmt: skip


async def prices_of(session: AsyncSession, movement_ids: list[str]) -> dict[str, list[FuelPrice]]:
    out: dict[str, list[FuelPrice]] = defaultdict(list)
    if movement_ids:
        rows = await session.execute(
            select(FuelPrice).where(FuelPrice.movement_id.in_(movement_ids)).order_by(FuelPrice.recorded_at)
        )
        for p in rows.scalars():
            out[p.movement_id].append(p)
    return out


def effective(prices: list[FuelPrice]) -> FuelPrice | None:
    """The newest invoice, else the newest quotation."""
    invoices = [p for p in prices if p.kind == "invoice"]
    pool = invoices or prices
    return max(pool, key=lambda p: p.recorded_at) if pool else None


async def layers(session: AsyncSession, tank: FuelTank) -> list[Layer]:
    """What is still in the tank, oldest delivery first."""
    movements = list(
        (
            await session.execute(
                select(FuelMovement)
                .where(FuelMovement.tank_id == tank.id)
                .order_by(FuelMovement.occurred_at, FuelMovement.created_at, FuelMovement.id)
            )
        ).scalars()
    )
    prices = await prices_of(session, [m.id for m in movements if m.kind == "delivery"])
    net = sum(m.litres if m.kind in ("delivery", "count_adjustment") else -m.litres for m in movements)
    queue: list[Layer] = []
    before = float(tank.book_balance_l) - float(net)
    if before > EPSILON:
        queue.append(Layer(None, None, before, None))

    def take(litres: float) -> None:
        while litres > EPSILON and queue:
            head = queue[0]
            used = min(head.litres, litres)
            head.litres -= used
            litres -= used
            if head.litres <= EPSILON:
                queue.pop(0)

    for m in movements:
        if m.kind == "delivery":
            queue.append(Layer(m.id, m.occurred_at, float(m.litres), effective(prices.get(m.id, []))))
        elif m.kind == "issue":
            take(float(m.litres))
        elif m.litres < 0:
            take(-float(m.litres))
        elif m.litres > 0:
            # Fuel found by a count has no supplier price.
            queue.append(Layer(None, m.occurred_at, float(m.litres), None))
    return queue


def _value(litres: float, price: FuelPrice | None) -> Decimal | None:
    if price is None:
        return None
    return (Decimal(str(round(litres, 1))) * price.usd_per_l).quantize(CENT, rounding=ROUND_HALF_UP)


def _money_or_none(value: Decimal | None) -> Money | None:
    return money(value, "USD") if value is not None else None


async def stock_value(session: AsyncSession, user: AuthUser) -> list[TankStockValue]:
    tanks = list(
        (
            await session.execute(select(FuelTank).where(FuelTank.site_id == user.site_id).order_by(FuelTank.name))
        ).scalars()
    )
    out: list[TankStockValue] = []
    for tank in tanks:
        rows = await layers(session, tank)
        priced = sum(x.litres for x in rows if x.price is not None)
        total = sum((_value(x.litres, x.price) or Decimal(0) for x in rows), Decimal(0))
        out.append(
            TankStockValue(
                tank_id=tank.id, name=tank.name, book_balance_l=float(tank.book_balance_l), priced_l=round(priced, 1),
                unpriced_l=round(sum(x.litres for x in rows) - priced, 1), value=money(total, "USD"),
                layers=[
                    StockLayer(
                        movement_id=x.movement_id, delivered_at=x.delivered_at,
                        supplier=x.price.supplier if x.price else None,
                        reference=x.price.reference if x.price else None, litres=round(x.litres, 1),
                        usd_per_l=f"{x.price.usd_per_l.normalize():f}" if x.price else None,
                        price_kind=x.price.kind if x.price else None,
                        verified=bool(x.price and x.price.verified_at), value=_money_or_none(_value(x.litres, x.price)),
                    )
                    for x in rows
                ],
            )
        )  # fmt: skip
    return out


async def main_tank(session: AsyncSession, site_id: str) -> FuelTank | None:
    return (
        (
            await session.execute(
                select(FuelTank).where(FuelTank.site_id == site_id).order_by(FuelTank.capacity_l.desc(), FuelTank.id)
            )
        )
        .scalars()
        .first()
    )


async def money_check(session: AsyncSession, site_id: str, litres: float) -> dict[str, object]:
    """The USD value of `litres` leaving the main tank next (oldest first) and who must approve."""
    limit = approvals.limit_usd()
    tank = await main_tank(session, site_id)
    queue = await layers(session, tank) if tank is not None else []
    left = litres
    value: Decimal | None = Decimal(0)
    basis: list[str] = []
    for x in queue:
        if left <= EPSILON:
            break
        used = min(x.litres, left)
        left -= used
        part = _value(used, x.price)
        if x.price is None or part is None:
            value = None
            basis.append(f"{used:g} L with no recorded price (fuel before priced deliveries)")
        else:
            value = value + part if value is not None else None
            basis.append(
                f"{used:g} L at USD {x.price.usd_per_l.normalize():f}/L ({x.price.kind} {x.price.reference}, "
                f"{x.price.supplier})"
            )
    if left > EPSILON:
        value = None
        basis.append(f"{left:g} L more than is in the tank")
    basis.insert(0, "Oldest delivery first, from the main tank" if tank else "No fuel tank recorded")
    if value is None:
        basis.append("No complete price: two executives approve")
    required = 2 if value is None or value > limit else 1
    return {
        "usd_per_l": f"{(value / Decimal(str(litres))).quantize(Decimal('0.0001'), rounding=ROUND_HALF_UP):f}"
        if value is not None and litres > 0 else None,
        "value": {"amount": f"{value:.2f}", "currency": "USD"} if value is not None else None,
        "basis": basis, "required": required, "limit_usd": {"amount": f"{limit:.2f}", "currency": "USD"},
        "approvals": [],
    }  # fmt: skip


def money_check_view(data: dict[str, object] | None) -> FuelMoneyCheck | None:
    if data is None:
        return None
    return FuelMoneyCheck.model_validate(
        {**data, "approvals": [{"by_name": a["by_name"], "at": a["at"]} for a in data.get("approvals", [])]}  # type: ignore[attr-defined]
    )


def _price_row(user: AuthUser, movement: FuelMovement, body: FuelPriceInput, now: datetime) -> FuelPrice:
    try:
        price = Decimal(body.usd_per_l)
    except ArithmeticError as error:  # pragma: no cover - the pattern already checks it
        raise Problem("VALIDATION_ERROR", "Enter a price.", [("usd_per_l", "e.g. 1.55")]) from error
    if price <= 0:
        raise Problem("VALIDATION_ERROR", "More than zero.", [("usd_per_l", "Must be more than zero")])
    if body.document_date > local_date(now):
        raise Problem("VALIDATION_ERROR", "Not in the future.", [("document_date", "Cannot be in the future")])
    return FuelPrice(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, movement_id=movement.id, kind=body.kind,
        supplier=body.supplier, reference=body.reference, document_date=body.document_date, usd_per_l=price,
        recorded_by_id=user.id, recorded_by_name=user.name, recorded_at=now,
    )  # fmt: skip


def add_price(
    session: AsyncSession, user: AuthUser, movement: FuelMovement, body: FuelPriceInput, now: datetime
) -> FuelPrice:
    row = _price_row(user, movement, body, now)
    session.add(row)
    return row


async def record_price(
    session: AsyncSession, user: AuthUser, movement_id: str, body: FuelPriceInput, *, now: datetime, app: str | None
) -> FuelPriceOut:
    movement = await session.get(FuelMovement, movement_id)
    if movement is None or movement.site_id != user.site_id:
        raise not_found("Fuel movement")
    if movement.kind != "delivery":
        raise Problem("VALIDATION_ERROR", "Prices are for deliveries.", [("movement_id", "Not a delivery")])
    row = add_price(session, user, movement, body, now)
    record_audit(
        session, at=now, action="fuel.price", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="fuel_movement", target_id=movement.id, after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return price_view(row)


async def verify_price(
    session: AsyncSession, user: AuthUser, price_id: str, *, now: datetime, app: str | None
) -> FuelPriceOut:
    row = await session.get(FuelPrice, price_id, with_for_update=True)
    if row is None or row.site_id != user.site_id:
        raise not_found("Fuel price")
    if row.verified_at is not None:
        raise Problem("SEQUENCE_VIOLATION", f"Already verified by {row.verified_by_name}.")
    # Two people: whoever recorded the price never verifies it (also a DB CHECK).
    if row.recorded_by_id == user.id:
        raise Problem("FORBIDDEN", "You recorded this price: the cashier verifies it.")
    row.verified_by_id, row.verified_by_name, row.verified_at = user.id, user.name, now
    record_audit(
        session, at=now, action="fuel.price_verified", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="fuel_price", target_id=row.id,
    )  # fmt: skip
    await session.flush()
    return price_view(row)
