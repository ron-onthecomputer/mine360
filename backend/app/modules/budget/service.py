"""Weekly budget plans (ADD-38) and the budget check of a cash request (ADD-39).

Mock: packages/mocks/src/budget.ts and handlers/budget.ts. The Site manager plans a date range with
one line per category; the Boss approves or rejects each line (never their own, INV-21). Only an
approved line is budget. A cash request within what remains of its category's approved line is
approved at once by the System; otherwise it waits for the Boss. Amounts are Decimal.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.money import Money, money
from app.core.pagination import PageParams, paginate
from app.modules.budget.models import BudgetLine, BudgetPlan
from app.modules.budget.schemas import (
    BUDGET_MAX_DAYS,
    BudgetLineDecisionRequest,
    BudgetLineInput,
    BudgetLineOut,
    BudgetPlanOut,
    CashBudgetCheck,
    CreateBudgetPlanRequest,
)
from app.modules.cash.models import CashEvent, CashRequest
from app.modules.notifications.service import notify

CATEGORY_LABELS = {
    "fuel": "Fuel",
    "food": "Food",
    "parts": "Parts",
    "ppe": "PPE",
    "transport": "Transport",
    "other": "Other",
    "salaries": "Salaries",
}
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
# States in which an approval stands, so the cash counts against its budget line.
COUNTED = ("approved", "released", "partially_accounted", "accounted", "closed")


def period_label(starts_on: dt.date, ends_on: dt.date) -> str:
    """ "7–13 Dec", "28 Nov–4 Dec" (as packages/domain formatDateRange)."""
    first, last = MONTHS[starts_on.month - 1], MONTHS[ends_on.month - 1]
    if starts_on.year != ends_on.year:
        return f"{starts_on.day} {first} {starts_on.year}–{ends_on.day} {last} {ends_on.year}"
    if starts_on.month != ends_on.month:
        return f"{starts_on.day} {first}–{ends_on.day} {last}"
    return f"{starts_on.day}–{ends_on.day} {last}"


# --- spent and views ---------------------------------------------------------------------------


async def approved_amounts(session: AsyncSession, rows: Sequence[CashRequest]) -> dict[str, Decimal]:
    """Each request's last approved amount (an approval may lower it), else the requested amount."""
    ids = [r.id for r in rows]
    approved: dict[str, Decimal] = {}
    if ids:
        events = (
            await session.execute(
                select(CashEvent)
                .where(CashEvent.cash_request_id.in_(ids), CashEvent.kind == "approved")
                .order_by(CashEvent.occurred_at, CashEvent.position)
            )
        ).scalars()
        for event in events:
            if event.amount is not None:
                approved[event.cash_request_id] = event.amount
    # additions.md §L: an approved change after release adds its extra to the request's approval.
    extras = {
        r.id: sum(
            (Decimal(a["extra"]["amount"]) for a in r.amendments or [] if a["status"] in ("approved", "released")),
            Decimal(0),
        )
        for r in rows
    }
    return {r.id: approved.get(r.id, r.amount - extras[r.id]) + extras[r.id] for r in rows}


async def spent_on_lines(session: AsyncSession, line_ids: Sequence[str]) -> dict[str, Decimal]:
    if not line_ids:
        return {}
    rows = list(
        (
            await session.execute(
                select(CashRequest).where(CashRequest.budget_line_id.in_(line_ids), CashRequest.state.in_(COUNTED))
            )
        ).scalars()
    )
    amounts = await approved_amounts(session, rows)
    spent = dict.fromkeys(line_ids, Decimal("0"))
    for row in rows:
        if row.budget_line_id is not None:
            spent[row.budget_line_id] += amounts[row.id]
    # additions.md §L: the salaries line is spent by approved pay runs ending within the plan's period.
    from app.modules.payroll.service import approved_salaries

    salary_lines = (
        await session.execute(
            select(BudgetLine, BudgetPlan)
            .join(BudgetPlan, BudgetPlan.id == BudgetLine.plan_id)
            .where(BudgetLine.id.in_(line_ids), BudgetLine.category == "salaries")
        )
    ).all()
    for line, plan in salary_lines:
        spent[line.id] += await approved_salaries(session, plan.site_id, plan.starts_on, plan.ends_on, plan.currency)
    return spent


async def _lines(session: AsyncSession, plan_id: str) -> list[BudgetLine]:
    return list(
        (
            await session.execute(
                select(BudgetLine).where(BudgetLine.plan_id == plan_id).order_by(BudgetLine.proposed_at, BudgetLine.id)
            )
        ).scalars()
    )


async def plan_view(session: AsyncSession, plan: BudgetPlan) -> BudgetPlanOut:
    lines = await _lines(session, plan.id)
    spent = await spent_on_lines(session, [line.id for line in lines])
    return BudgetPlanOut(
        id=plan.id,
        starts_on=plan.starts_on,
        ends_on=plan.ends_on,
        currency=plan.currency,
        note=plan.note,
        created_by_name=plan.created_by_name,
        created_at=plan.created_at,
        lines=[
            BudgetLineOut(
                id=line.id,
                category=line.category,
                amount=money(line.amount, plan.currency),
                state=line.state,
                proposed_by_name=line.proposed_by_name,
                proposed_at=line.proposed_at,
                decided_by_name=line.decided_by_name,
                decided_at=line.decided_at,
                decision_note=line.decision_note,
                spent=money(spent[line.id], plan.currency),
                remaining=money(line.amount - spent[line.id], plan.currency) if line.state == "approved" else None,
            )
            for line in lines
        ],
    )


# --- the check of a cash request (ADD-39) --------------------------------------------------------


async def plan_on(session: AsyncSession, site_id: str, day: dt.date, currency: str) -> BudgetPlan | None:
    return (
        await session.execute(
            select(BudgetPlan).where(
                BudgetPlan.site_id == site_id,
                BudgetPlan.currency == currency,
                BudgetPlan.starts_on <= day,
                BudgetPlan.ends_on >= day,
            )
        )
    ).scalar_one_or_none()


async def check_budget(
    session: AsyncSession, site_id: str, category: str, amount: Money, day: dt.date
) -> CashBudgetCheck:
    """Is this amount within what remains of the approved line for the category on that day? The
    line is locked, so two requests at once cannot both take the last of it."""
    plan = await plan_on(session, site_id, day, amount.currency)
    line = None
    if plan is not None:
        line = (
            await session.execute(
                select(BudgetLine)
                .where(BudgetLine.plan_id == plan.id, BudgetLine.category == category, BudgetLine.state == "approved")
                .with_for_update()
            )
        ).scalar_one_or_none()
    if plan is None or line is None:
        return CashBudgetCheck(
            category=category, plan_id=plan.id if plan else None, line_id=None,
            starts_on=plan.starts_on if plan else None, ends_on=plan.ends_on if plan else None, budget=None,
            spent=money(0, amount.currency), remaining=None, within=False, overrun=amount,
        )  # fmt: skip
    spent = (await spent_on_lines(session, [line.id]))[line.id]
    remaining = line.amount - spent
    within = amount.value <= remaining
    over = amount.value - max(remaining, Decimal("0"))
    return CashBudgetCheck(
        category=category, plan_id=plan.id, line_id=line.id, starts_on=plan.starts_on, ends_on=plan.ends_on,
        budget=money(line.amount, amount.currency), spent=money(spent, amount.currency),
        remaining=money(remaining, amount.currency), within=within,
        overrun=None if within else money(over, amount.currency),
    )  # fmt: skip


def within_note(check: CashBudgetCheck) -> str:
    label = CATEGORY_LABELS[check.category]
    if check.starts_on is None or check.ends_on is None:
        return f"Within budget ({label})"
    return f"Within budget ({label}, {period_label(check.starts_on, check.ends_on)})"


def over_note(check: CashBudgetCheck, amount: Money) -> str:
    label = CATEGORY_LABELS[check.category]
    if check.budget is None:
        return f"No approved {label} budget for this week."
    over = check.overrun.amount if check.overrun else amount.amount
    return f"{label} is over budget by {over} {amount.currency}."


# --- reads -------------------------------------------------------------------------------------


async def list_plans(
    session: AsyncSession, user: AuthUser, params: PageParams, *, date_from: dt.date | None, date_to: dt.date | None
) -> tuple[list[BudgetPlanOut], str | None]:
    statement = select(BudgetPlan).where(BudgetPlan.site_id == user.site_id)
    if date_from is not None:
        statement = statement.where(BudgetPlan.ends_on >= date_from)
    if date_to is not None:
        statement = statement.where(BudgetPlan.starts_on <= date_to)
    rows, cursor = await paginate(session, statement, sort=BudgetPlan.starts_on, id_column=BudgetPlan.id, params=params)
    return [await plan_view(session, r) for r in rows], cursor


async def _find_plan(session: AsyncSession, user: AuthUser, plan_id: str, *, lock: bool = False) -> BudgetPlan:
    statement = select(BudgetPlan).where(BudgetPlan.id == plan_id, BudgetPlan.site_id == user.site_id)
    if lock:
        statement = statement.with_for_update()
    plan = (await session.execute(statement)).scalar_one_or_none()
    if plan is None:
        raise not_found("Budget plan")
    return plan


# --- commands ----------------------------------------------------------------------------------


def _check_line(line: BudgetLineInput, currency: str, prefix: str) -> None:
    field = f"{prefix}." if prefix else ""
    if line.amount.currency != currency:
        raise Problem(
            "VALIDATION_ERROR", f"Use {currency} for this plan.", [(f"{field}amount.currency", f"Use {currency}")]
        )
    if line.amount.value <= 0:
        raise Problem(
            "VALIDATION_ERROR",
            "The amount must be more than zero.",
            [(f"{field}amount.amount", "Must be more than zero")],
        )


def _new_line(user: AuthUser, plan_id: str, line: BudgetLineInput, now: datetime) -> BudgetLine:
    return BudgetLine(
        id=new_id(), plan_id=plan_id, category=line.category, amount=line.amount.value, state="pending",
        proposed_by_id=user.id, proposed_by_name=user.name, proposed_at=now,
    )  # fmt: skip


async def _tell_the_boss(session: AsyncSession, user: AuthUser, plan: BudgetPlan, body: str, now: datetime) -> None:
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="budget_approval_needed", severity="info",
        title=f"Budget to approve: {period_label(plan.starts_on, plan.ends_on)}", body=body, link="/cash/budget",
        recipient_role="boss", now=now,
    )  # fmt: skip


async def create_plan(
    session: AsyncSession, user: AuthUser, body: CreateBudgetPlanRequest, *, now: datetime, app: str | None
) -> BudgetPlanOut:
    days = (body.ends_on - body.starts_on).days + 1
    if days < 1:
        raise Problem(
            "VALIDATION_ERROR", "The last day is before the first.", [("ends_on", "Cannot be before the first day")]
        )
    if days > BUDGET_MAX_DAYS:
        raise Problem(
            "VALIDATION_ERROR", "A plan covers at most 31 days.", [("ends_on", f"At most {BUDGET_MAX_DAYS} days")]
        )
    if body.ends_on < local_date(now):
        raise Problem("VALIDATION_ERROR", "That period is over.", [("ends_on", "Cannot be in the past")])
    overlap = (
        await session.execute(
            select(BudgetPlan)
            .where(
                BudgetPlan.site_id == user.site_id,
                BudgetPlan.currency == body.currency,
                BudgetPlan.starts_on <= body.ends_on,
                BudgetPlan.ends_on >= body.starts_on,
            )
            .order_by(BudgetPlan.starts_on)
            .limit(1)
        )
    ).scalar_one_or_none()
    if overlap is not None:
        message = f"Overlaps the plan for {period_label(overlap.starts_on, overlap.ends_on)}"
        raise Problem("VALIDATION_ERROR", f"{message}.", [("starts_on", message)])
    seen: set[str] = set()
    for i, line in enumerate(body.lines):
        _check_line(line, body.currency, f"lines[{i}]")
        if line.category in seen:
            raise Problem(
                "VALIDATION_ERROR", "One line per category.", [(f"lines[{i}].category", "Already in this plan")]
            )
        seen.add(line.category)
    plan = BudgetPlan(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, starts_on=body.starts_on, ends_on=body.ends_on,
        currency=body.currency, note=(body.note or "").strip() or None, created_by_id=user.id,
        created_by_name=user.name, created_at=now,
    )  # fmt: skip
    session.add(plan)
    await session.flush()
    for line in body.lines:
        session.add(_new_line(user, plan.id, line, now))
    count = len(body.lines)
    await _tell_the_boss(session, user, plan, f"{user.name} planned {count} {'line' if count == 1 else 'lines'}.", now)
    record_audit(
        session, at=now, action="budget.plan", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="budget_plan", target_id=plan.id,
        after={"starts_on": body.starts_on.isoformat(), "ends_on": body.ends_on.isoformat(), "lines": count},
    )  # fmt: skip
    await session.flush()
    return await plan_view(session, plan)


async def add_line(
    session: AsyncSession, user: AuthUser, plan_id: str, body: BudgetLineInput, *, now: datetime, app: str | None
) -> BudgetPlanOut:
    plan = await _find_plan(session, user, plan_id, lock=True)
    if plan.ends_on < local_date(now):
        raise Problem("SEQUENCE_VIOLATION", "This plan's period is over.")
    _check_line(body, plan.currency, "")
    open_line = next(
        (
            line
            for line in await _lines(session, plan.id)
            if line.category == body.category and line.state != "rejected"
        ),
        None,
    )
    if open_line is not None:
        which = "an approved" if open_line.state == "approved" else "a pending"
        message = f"{CATEGORY_LABELS[body.category]} already has {which} line"
        raise Problem("VALIDATION_ERROR", f"{message}.", [("category", message)])
    line = _new_line(user, plan.id, body, now)
    session.add(line)
    await _tell_the_boss(
        session,
        user,
        plan,
        f"{user.name} proposed {CATEGORY_LABELS[body.category]}: {body.amount.amount} {plan.currency}.",
        now,
    )
    record_audit(
        session, at=now, action="budget.line", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="budget_line", target_id=line.id,
        after={"category": body.category, "amount": body.amount.amount},
    )  # fmt: skip
    await session.flush()
    return await plan_view(session, plan)


async def decide_line(
    session: AsyncSession, user: AuthUser, plan_id: str, line_id: str, body: BudgetLineDecisionRequest, *,
    now: datetime, app: str | None,
) -> BudgetPlanOut:  # fmt: skip
    plan = await _find_plan(session, user, plan_id)
    line = (
        await session.execute(
            select(BudgetLine).where(BudgetLine.id == line_id, BudgetLine.plan_id == plan.id).with_for_update()
        )
    ).scalar_one_or_none()
    if line is None:
        raise not_found("Budget line")
    # INV-21: nobody decides what they proposed.
    if line.proposed_by_id == user.id:
        raise Problem("FORBIDDEN", "You proposed this line: someone else decides it.")
    if line.state != "pending":
        raise Problem("SEQUENCE_VIOLATION", f"This line is already {line.state}.")
    note = (body.note or "").strip() or None
    if body.decision == "rejected" and note is None:
        raise Problem("VALIDATION_ERROR", "Say why the line is rejected.", [("note", "A reason is required")])
    line.state = body.decision
    line.decided_by_id = user.id
    line.decided_by_name = user.name
    line.decided_at = now
    line.decision_note = note
    record_audit(
        session, at=now, action=f"budget.{body.decision}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="budget_line", target_id=line.id, after={"note": note},
    )  # fmt: skip
    await session.flush()
    return await plan_view(session, plan)
