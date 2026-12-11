"""The kitchen plan (ADD-71) and kitchen stores (ADD-72).

Mock: packages/mocks/src/kitchen.ts and handlers/kitchen.ts (CQ-77). Stock comes from the ledger
(append-only); a missing price is "not configured", never 0; each person is counted once however
many tasks they have.
"""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.money import Money, money
from app.core.pagination import PageParams, paginate, paginate_list
from app.modules.crew.models import CrewAssignment, CrewTask
from app.modules.deployments.models import Deployment
from app.modules.kitchen.models import KitchenItem, KitchenMealPlan, KitchenMovement
from app.modules.kitchen.schemas import (
    ConfirmKitchenReceiptRequest,
    CreateKitchenItemRequest,
    CreateKitchenMealPlanRequest,
    CreateKitchenMovementRequest,
    ItemRef,
    KitchenActuals,
    KitchenDay,
    KitchenHeadcount,
    KitchenIngredient,
    KitchenItemOut,
    KitchenMealPlanOut,
    KitchenMovementOut,
    RecordKitchenActualsRequest,
)
from app.modules.shifts.models import AttendanceRecord, Shift

# Leftovers above this share of the planned portions are flagged as unusual waste (our setting, §F).
UNUSUAL_LEFTOVER_PCT = 15
MEAL_ORDER = ("breakfast", "lunch", "supper", "other")
CENT = Decimal("0.01")


def _r3(value: float) -> float:
    return float(Decimal(str(value)).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP))


def _fmt(value: float) -> str:
    rounded = _r3(value)
    return str(int(rounded)) if rounded.is_integer() else str(rounded)


# --- stores (ADD-72) -----------------------------------------------------------------------------


async def _movements(session: AsyncSession, item_ids: list[str]) -> dict[str, list[KitchenMovement]]:
    out: dict[str, list[KitchenMovement]] = {i: [] for i in item_ids}
    if item_ids:
        rows = await session.execute(
            select(KitchenMovement)
            .where(KitchenMovement.item_id.in_(item_ids))
            .order_by(KitchenMovement.date, KitchenMovement.recorded_at, KitchenMovement.id)
        )
        for m in rows.scalars():
            out[m.item_id].append(m)
    return out


def _balance(lines: list[KitchenMovement]) -> tuple[float, datetime | None]:
    """Ledger order: a count sets the balance; receipts add; issues take away."""
    balance = 0.0
    for m in lines:
        if m.kind == "count":
            balance = m.quantity
        elif m.kind == "receipt":
            balance += m.quantity
        else:
            balance -= m.quantity
    return _r3(balance), lines[-1].recorded_at if lines else None


def _price(item: KitchenItem) -> Money | None:
    return money(item.unit_price, item.currency) if item.unit_price is not None else None


def item_view(item: KitchenItem, lines: list[KitchenMovement]) -> KitchenItemOut:
    balance, last = _balance(lines)
    return KitchenItemOut(
        id=item.id, name=item.name, unit=item.unit, unit_price=_price(item), balance=balance, last_movement_at=last
    )


async def _items(session: AsyncSession, site_id: str) -> list[KitchenItem]:
    rows = await session.execute(
        select(KitchenItem)
        .where(KitchenItem.site_id == site_id, KitchenItem.active.is_(True))
        .order_by(KitchenItem.name)
    )
    return list(rows.scalars())


async def list_items(
    session: AsyncSession, user: AuthUser, params: PageParams
) -> tuple[list[KitchenItemOut], str | None]:
    items = await _items(session, user.site_id)
    lines = await _movements(session, [i.id for i in items])
    return paginate_list([item_view(i, lines[i.id]) for i in items], params)


async def create_item(
    session: AsyncSession, user: AuthUser, body: CreateKitchenItemRequest, *, now: datetime, app: str | None
) -> KitchenItemOut:
    if any(i.name.lower() == body.name.lower() for i in await _items(session, user.site_id)):
        raise Problem("VALIDATION_ERROR", "That item exists.", [("name", f"{body.name} is already a kitchen item")])
    price: Decimal | None = None
    if body.unit_price is not None:
        price = Decimal(body.unit_price)
        if price <= 0:
            raise Problem("VALIDATION_ERROR", "More than 0.", [("unit_price", "More than 0, or leave it empty")])
        price = price.quantize(CENT, rounding=ROUND_HALF_UP)
    item = KitchenItem(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, name=body.name, unit=body.unit,
        currency=body.currency or "USD", unit_price=price, active=True, created_at=now,
    )  # fmt: skip
    session.add(item)
    record_audit(
        session, at=now, action="kitchen.item", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="kitchen_item", target_id=item.id, after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return item_view(item, [])


def movement_view(m: KitchenMovement, item: KitchenItem | None) -> KitchenMovementOut:
    return KitchenMovementOut(
        id=m.id, item=ItemRef(id=m.item_id, name=item.name if item else m.item_id, unit=item.unit if item else ""),
        kind=m.kind, quantity=m.quantity, date=m.date, note=m.note, meal_plan_id=m.meal_plan_id,
        recorded_by_name=m.recorded_by_name, recorded_at=m.recorded_at,
    )  # fmt: skip


async def list_movements(
    session: AsyncSession, user: AuthUser, params: PageParams, *, item_id: str | None
) -> tuple[list[KitchenMovementOut], str | None]:
    items = {i.id: i for i in await _items(session, user.site_id)}
    statement = select(KitchenMovement).where(KitchenMovement.item_id.in_(list(items)))
    if item_id is not None:
        statement = statement.where(KitchenMovement.item_id == item_id)
    rows, cursor = await paginate(
        session, statement, sort=KitchenMovement.recorded_at, id_column=KitchenMovement.id, params=params
    )
    return [movement_view(m, items.get(m.item_id)) for m in rows], cursor


async def create_movement(
    session: AsyncSession, user: AuthUser, body: CreateKitchenMovementRequest, *, now: datetime, app: str | None
) -> KitchenMovementOut:
    item = await session.get(KitchenItem, body.item_id, with_for_update=True)
    if item is None or item.site_id != user.site_id or not item.active:
        raise Problem("VALIDATION_ERROR", "Choose an item.", [("item_id", "No such item")])
    if body.date > local_date(now):
        raise Problem("VALIDATION_ERROR", "That day has not come yet.", [("date", "Cannot be in the future")])
    if body.kind != "count" and body.quantity <= 0:
        raise Problem("VALIDATION_ERROR", "More than 0.", [("quantity", "More than 0")])
    if body.kind == "issue":
        balance, _ = _balance((await _movements(session, [item.id]))[item.id])
        if body.quantity > balance:
            raise Problem(
                "VALIDATION_ERROR", "Not enough in stock.", [("quantity", f"Only {_fmt(balance)} {item.unit} in stock")]
            )
    row = KitchenMovement(
        id=new_id(), item_id=item.id, kind=body.kind, quantity=body.quantity, date=body.date,
        note=(body.note or "").strip() or None, meal_plan_id=None, recorded_by_id=user.id, recorded_by_name=user.name,
        recorded_at=now,
    )  # fmt: skip
    session.add(row)
    record_audit(
        session, at=now, action=f"kitchen.{body.kind}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="kitchen_item", target_id=item.id,
        after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return movement_view(row, item)


# --- the plan (ADD-71) ---------------------------------------------------------------------------


async def crew_expected(session: AsyncSession, site_id: str, day: dt.date) -> tuple[int, list[str]]:
    """The crew expected on a date, each person once: attendance, then the day's work schedule."""
    shift_ids = list(
        (await session.execute(select(Shift.id).where(Shift.site_id == site_id, Shift.date == day))).scalars()
    )
    if not shift_ids:
        return 0, ["No shift planned for this day"]
    marks = (
        await session.execute(
            select(AttendanceRecord.employee_id, AttendanceRecord.status).where(
                AttendanceRecord.shift_id.in_(shift_ids)
            )
        )
    ).all()
    marked = {e for e, s in marks if s in ("present", "late")}
    away = {e for e, s in marks if s in ("absent", "leave")}
    scheduled: set[str] = set()
    scheduled |= set(
        (
            await session.execute(
                select(Deployment.operator_id).where(
                    Deployment.shift_id.in_(shift_ids), Deployment.status != "cancelled"
                )
            )
        ).scalars()
    )
    scheduled |= set(
        (
            await session.execute(select(CrewAssignment.employee_id).where(CrewAssignment.shift_id.in_(shift_ids)))
        ).scalars()
    )
    scheduled |= {
        e
        for e in (await session.execute(select(CrewTask.employee_id).where(CrewTask.shift_id.in_(shift_ids)))).scalars()
        if e
    }
    extra = [e for e in scheduled if e not in marked and e not in away]
    return len(marked) + len(extra), [
        f"{len(marked)} marked present or late",
        f"{len(extra)} more on the day's work schedule (releases, crew list, tasks), not yet marked",
        "Each person is counted once",
    ]


def _times(price: Money, quantity: float) -> Money:
    total = (Decimal(price.amount) * Decimal(str(quantity))).quantize(CENT, rounding=ROUND_HALF_UP)
    return money(total, price.currency)


async def plan_view(
    session: AsyncSession, user: AuthUser, plan: KitchenMealPlan, crew: tuple[int, list[str]] | None = None
) -> KitchenMealPlanOut:
    count, basis = crew or await crew_expected(session, user.site_id, plan.date)
    issued = plan.issued_at is not None
    item_ids = [str(i["item_id"]) for i in plan.ingredients]
    items = {
        i.id: i for i in (await session.execute(select(KitchenItem).where(KitchenItem.id.in_(item_ids)))).scalars()
    }
    lines = await _movements(session, item_ids)
    unpriced: list[str] = []
    shortages: list[str] = []
    cost: Money | None = None
    ingredients: list[KitchenIngredient] = []
    for ing in plan.ingredients:
        item_id = str(ing["item_id"])
        quantity = float(ing["quantity"])
        item = items.get(item_id)
        name = item.name if item else item_id
        unit = item.unit if item else ""
        available, _ = _balance(lines.get(item_id, []))
        short = 0.0 if issued else max(0.0, _r3(quantity - available))
        price = _price(item) if item else None
        line = _times(price, quantity) if price else None
        if line is None:
            unpriced.append(name)
        elif cost is not None and cost.currency != line.currency:
            unpriced.append(f"{name} (priced in {line.currency})")
        else:
            cost = line if cost is None else money(Decimal(cost.amount) + Decimal(line.amount), cost.currency)
        if short > 0:
            shortages.append(f"{name}: {_fmt(short)} {unit} short".strip())
        ingredients.append(
            KitchenIngredient(
                item=ItemRef(id=item_id, name=name, unit=unit),
                quantity=quantity,
                available=available,
                short=short,
                cost=line,
            )
        )
    actuals = KitchenActuals.model_validate(plan.actuals) if plan.actuals else None
    unusual = (
        actuals is not None
        and plan.planned_portions > 0
        and actuals.leftover_portions / plan.planned_portions * 100 > UNUSUAL_LEFTOVER_PCT
    )
    return KitchenMealPlanOut(
        id=plan.id, date=plan.date, meal=plan.meal,
        meal_label=plan.meal_label,
        headcount=KitchenHeadcount(
            crew=count, visitors=plan.visitors, contractors=plan.contractors,
            total=count + plan.visitors + plan.contractors, basis=basis,
        ),
        planned_portions=plan.planned_portions, menu=plan.menu, cook_name=plan.cook_name, ingredients=ingredients,
        estimated_cost=cost, unpriced=unpriced, shortages=shortages,
        status="served" if actuals else "received" if plan.received_at else "issued" if issued else "planned",
        issued_by_name=plan.issued_by_name, issued_at=plan.issued_at, received_by_name=plan.received_by_name,
        received_at=plan.received_at, receipt_note=plan.receipt_note, actuals=actuals, unusual_waste=unusual,
        planned_by_name=plan.planned_by_name, created_at=plan.created_at,
    )  # fmt: skip


async def day(session: AsyncSession, user: AuthUser, date: dt.date) -> KitchenDay:
    crew = await crew_expected(session, user.site_id, date)
    rows = (
        await session.execute(
            select(KitchenMealPlan).where(KitchenMealPlan.site_id == user.site_id, KitchenMealPlan.date == date)
        )
    ).scalars()
    plans = sorted(rows, key=lambda p: (MEAL_ORDER.index(p.meal), p.created_at))
    return KitchenDay(
        date=date, crew_expected=crew[0], crew_basis=crew[1],
        plans=[await plan_view(session, user, p, crew) for p in plans],
    )  # fmt: skip


async def _plan(session: AsyncSession, user: AuthUser, plan_id: str) -> KitchenMealPlan:
    plan = await session.get(KitchenMealPlan, plan_id, with_for_update=True)
    if plan is None or plan.site_id != user.site_id:
        raise not_found("Meal plan")
    return plan


def _audit(
    session: AsyncSession,
    user: AuthUser,
    plan: KitchenMealPlan,
    action: str,
    now: datetime,
    app: str | None,
    after: dict[str, Any],
) -> None:
    record_audit(
        session, at=now, action=f"kitchen.plan.{action}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="kitchen_meal_plan", target_id=plan.id, after=after,
    )  # fmt: skip


async def create_plan(
    session: AsyncSession, user: AuthUser, body: CreateKitchenMealPlanRequest, *, now: datetime, app: str | None
) -> KitchenMealPlanOut:
    if body.meal != "other":
        taken = (
            await session.execute(
                select(KitchenMealPlan.id).where(
                    KitchenMealPlan.site_id == user.site_id,
                    KitchenMealPlan.date == body.date,
                    KitchenMealPlan.meal == body.meal,
                )
            )
        ).scalar_one_or_none()
        if taken is not None:
            raise Problem(
                "VALIDATION_ERROR",
                "That meal is planned.",
                [("meal", f"{body.meal} on {body.date} is already planned")],
            )
    active = {i.id for i in await _items(session, user.site_id)}
    for i, ing in enumerate(body.ingredients):
        if ing.item_id not in active:
            raise Problem("VALIDATION_ERROR", "No such item.", [(f"ingredients[{i}].item_id", "No such item")])
    plan = KitchenMealPlan(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, date=body.date, meal=body.meal,
        meal_label=(body.meal_label or "").strip() or None, visitors=body.visitors, contractors=body.contractors,
        planned_portions=body.planned_portions, menu=body.menu, cook_name=body.cook_name,
        ingredients=[{"item_id": i.item_id, "quantity": i.quantity} for i in body.ingredients],
        planned_by_id=user.id, planned_by_name=user.name, created_at=now,
    )  # fmt: skip
    session.add(plan)
    _audit(session, user, plan, "create", now, app, body.model_dump(mode="json"))
    await session.flush()
    return await plan_view(session, user, plan)


async def issue(
    session: AsyncSession, user: AuthUser, plan_id: str, *, now: datetime, app: str | None
) -> KitchenMealPlanOut:
    """ADD-71/72: the ingredients leave the stores as issue lines against this plan; a shortage stops it."""
    plan = await _plan(session, user, plan_id)
    if plan.issued_at is not None:
        raise Problem("SEQUENCE_VIOLATION", "The ingredients were already issued.")
    view = await plan_view(session, user, plan)
    if view.shortages:
        raise Problem("SEQUENCE_VIOLATION", f"Not enough in stock: {'; '.join(view.shortages)}.")
    for ing in plan.ingredients:
        session.add(
            KitchenMovement(
                id=new_id(), item_id=str(ing["item_id"]), kind="issue", quantity=float(ing["quantity"]),
                date=plan.date, note=f"For {plan.meal} on {plan.date.isoformat()}", meal_plan_id=plan.id,
                recorded_by_id=user.id, recorded_by_name=user.name, recorded_at=now,
            )
        )  # fmt: skip
    plan.issued_by_name = user.name
    plan.issued_at = now
    _audit(session, user, plan, "issue", now, app, {"ingredients": plan.ingredients})
    await session.flush()
    return await plan_view(session, user, plan)


async def record_actuals(
    session: AsyncSession, user: AuthUser, plan_id: str, body: RecordKitchenActualsRequest, *, now: datetime,
    app: str | None,
) -> KitchenMealPlanOut:  # fmt: skip
    plan = await _plan(session, user, plan_id)
    if plan.issued_at is None:
        raise Problem("SEQUENCE_VIOLATION", "Issue the ingredients before recording the meal.")
    if plan.received_at is None:
        raise Problem("SEQUENCE_VIOLATION", "Confirm the ingredients reached the kitchen before recording the meal.")
    if plan.actuals is not None:
        raise Problem("SEQUENCE_VIOLATION", "The meal is already recorded.")
    reason = (body.reason or "").strip() or None
    if body.served != plan.planned_portions and reason is None:
        raise Problem(
            "VALIDATION_ERROR",
            "Say why.",
            [("reason", f"Served differs from the {plan.planned_portions} planned: say why")],
        )
    issued = {str(i["item_id"]): float(i["quantity"]) for i in plan.ingredients}
    for i, used in enumerate(body.ingredients_used or []):
        if used.item_id not in issued:
            raise Problem("VALIDATION_ERROR", "Not in this meal.", [(f"ingredients_used[{i}].item_id", "Not issued")])
        if used.quantity > issued[used.item_id] + 1e-9:
            message = f"At most the {_fmt(issued[used.item_id])} issued"
            raise Problem("VALIDATION_ERROR", "More than was issued.", [(f"ingredients_used[{i}].quantity", message)])
    plan.actuals = {
        "served": body.served, "leftover_portions": body.leftover_portions, "waste_kg": body.waste_kg,
        "reason": reason, "recorded_by_name": user.name, "recorded_at": now.isoformat(),
        "ingredients_used": [u.model_dump() for u in body.ingredients_used] if body.ingredients_used else None,
    }  # fmt: skip
    _audit(session, user, plan, "actuals", now, app, body.model_dump(mode="json"))
    await session.flush()
    return await plan_view(session, user, plan)


async def confirm_receipt(
    session: AsyncSession, user: AuthUser, plan_id: str, body: ConfirmKitchenReceiptRequest, *, now: datetime,
    app: str | None,
) -> KitchenMealPlanOut:  # fmt: skip
    """additions.md §L: the stores issue, the kitchen confirms. Where one person does both (granted both
    permissions), both steps still carry the name, so the history shows it."""
    plan = await _plan(session, user, plan_id)
    if plan.issued_at is None:
        raise Problem("SEQUENCE_VIOLATION", "The stores have not issued the ingredients yet.")
    if plan.received_at is not None:
        raise Problem("SEQUENCE_VIOLATION", f"Already confirmed by {plan.received_by_name}.")
    plan.received_by_name, plan.received_at = user.name, now
    plan.receipt_note = (body.note or "").strip() or None
    _audit(session, user, plan, "received", now, app, body.model_dump(mode="json"))
    await session.flush()
    return await plan_view(session, user, plan)
