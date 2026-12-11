"""The Executive summary's loss, hire, kitchen and payroll sections (additions.md Phase 10, CQ-80).

ADD-83 steps 4 and 5. Mock: packages/mocks/src/executive-extras.ts. USD only; agreements or pay in
another currency are counted and left out, never converted here.
"""

from __future__ import annotations

import datetime as dt
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AuthUser
from app.core.clock import local_day_bounds
from app.core.money import money
from app.modules.equipment.models import Equipment
from app.modules.executive.schemas import (
    ExecutiveHire,
    ExecutiveKitchen,
    ExecutiveLosses,
    ExecutivePayroll,
    LossItem,
)
from app.modules.field.models import ProblemReport
from app.modules.hire import downtime
from app.modules.hire import service as hire
from app.modules.hire.models import HireAgreement
from app.modules.identity.models import Section
from app.modules.kitchen import service as kitchen
from app.modules.kitchen.models import KitchenMealPlan
from app.modules.payroll import service as payroll
from app.modules.payroll.models import PayRun


def _minutes(report: ProblemReport) -> int | None:
    if report.resolved_at is None:
        return None
    return max(0, int((report.resolved_at - report.occurred_at).total_seconds() // 60))


async def losses(
    session: AsyncSession, user: AuthUser, date_from: dt.date, date_to: dt.date, now: datetime
) -> ExecutiveLosses:
    start, _ = local_day_bounds(date_from)
    end, _ = local_day_bounds(date_to)
    problems = list(
        (
            await session.execute(
                select(ProblemReport).where(
                    ProblemReport.site_id == user.site_id,
                    ProblemReport.occurred_at >= start,
                    ProblemReport.occurred_at < end,
                )
            )
        ).scalars()
    )
    codes = {
        e: c
        for e, c in await session.execute(
            select(Equipment.id, Equipment.code).where(
                Equipment.id.in_([p.equipment_id for p in problems if p.equipment_id])
            )
        )
    }
    sections = {s: n for s, n in await session.execute(select(Section.id, Section.name))}
    ordered = sorted(problems, key=lambda p: (p.status != "open", -p.occurred_at.timestamp()))[:10]
    # additions.md §L: downtime estimates (hire cost and tonnes, apart) for every resolved stoppage.
    estimates = {p.id: await downtime.estimate(session, p, now) for p in problems}
    items = [
        LossItem(
            id=p.id,
            kind=p.kind,
            description=p.description,
            equipment_code=codes.get(p.equipment_id) if p.equipment_id else None,
            section_name=sections.get(p.section_id) if p.section_id else None,
            status=p.status,
            cause=(p.loss or {}).get("cause"),
            owner_name=((p.loss or {}).get("owner") or {}).get("name"),
            corrective_action=(p.loss or {}).get("corrective_action"),
            expected_resolution_at=(p.loss or {}).get("expected_resolution_at"),
            duration_min=_minutes(p),
            downtime=estimates[p.id],
        )
        for p in ordered
    ]
    known = [e for e in estimates.values() if e is not None]
    hire_usd = sum(
        (Decimal(e.hire_cost.amount) for e in known if e.hire_cost is not None and e.hire_cost.currency == "USD"),
        Decimal(0),
    )
    tonnes = [e.tonnes_lost for e in known if e.tonnes_lost is not None]
    open_ = [p for p in problems if p.status == "open"]
    return ExecutiveLosses(
        downtime_min=sum(_minutes(p) or 0 for p in problems),
        open=len(open_),
        open_without_owner=sum(1 for p in open_ if not p.loss),
        items=items,
        hire_cost_while_down=money(hire_usd, "USD"),
        tonnes_lost=round(sum(tonnes), 1) if tonnes else None,
    )


async def hire_in(session: AsyncSession, user: AuthUser, date_from: dt.date, date_to: dt.date) -> ExecutiveHire:
    agreements = list(
        (await session.execute(select(HireAgreement).where(HireAgreement.site_id == user.site_id))).scalars()
    )
    usd = [a for a in agreements if a.currency == "USD"]
    productive = chargeable_h = chargeable_days = 0.0
    cost = invoiced = paid = invoiced_all = paid_all = Decimal(0)
    unverified = 0
    for a in usd:
        d = await hire.detail(session, a)
        for e in d.entries:
            if not (date_from <= e.date < date_to):
                continue
            if e.verified_at is None:
                unverified += 1
                continue
            productive += e.working_h
            if e.chargeable.unit == "h":
                chargeable_h += e.chargeable.quantity
            else:
                chargeable_days += e.chargeable.quantity
            cost += Decimal(e.cost.amount) if e.cost else Decimal(0)
        for m in d.invoices:
            invoiced_all += Decimal(m.amount.amount)
            invoiced += Decimal(m.amount.amount) if date_from <= m.date < date_to else Decimal(0)
        for m in d.payments:
            paid_all += Decimal(m.amount.amount)
            paid += Decimal(m.amount.amount) if date_from <= m.date < date_to else Decimal(0)
    return ExecutiveHire(
        agreements=sum(1 for a in agreements if a.status == "active"),
        productive_h=round(productive, 2), chargeable_h=round(chargeable_h, 2),
        chargeable_days=round(chargeable_days, 2), cost_incurred=money(cost, "USD"), invoiced=money(invoiced, "USD"),
        paid=money(paid, "USD"), balance=money(invoiced_all - paid_all, "USD"), unverified_days=unverified,
        other_currency=len(agreements) - len(usd),
    )  # fmt: skip


async def kitchen_in(session: AsyncSession, user: AuthUser, date_from: dt.date, date_to: dt.date) -> ExecutiveKitchen:
    rows = list(
        (
            await session.execute(
                select(KitchenMealPlan).where(
                    KitchenMealPlan.site_id == user.site_id,
                    KitchenMealPlan.date >= date_from,
                    KitchenMealPlan.date < date_to,
                )
            )
        ).scalars()
    )
    plans = [await kitchen.plan_view(session, user, p) for p in rows]
    priced = [
        Decimal(p.estimated_cost.amount) for p in plans if p.estimated_cost and p.estimated_cost.currency == "USD"
    ]
    return ExecutiveKitchen(
        meals_planned=len(plans),
        meals_served=sum(1 for p in plans if p.status == "served"),
        portions_planned=sum(p.planned_portions for p in plans),
        served=sum(p.actuals.served for p in plans if p.actuals),
        estimated_cost=money(sum(priced, Decimal(0)), "USD") if priced else None,
        unpriced_items=sorted({name for p in plans for name in p.unpriced}),
        meals_short=sum(1 for p in plans if p.shortages),
        unusual_waste_meals=sum(1 for p in plans if p.unusual_waste),
    )


async def payroll_in(session: AsyncSession, user: AuthUser, date_from: dt.date, date_to: dt.date) -> ExecutivePayroll:
    runs = list((await session.execute(select(PayRun).where(PayRun.site_id == user.site_id))).scalars())
    adjustments, payments = await payroll.extras(session, [r.id for r in runs])
    views = {
        r.id: payroll.run_view(r, adjustments, payments, await payroll.assess(session, r, adjustments, payments))
        for r in runs
    }
    due = paid = outstanding = Decimal(0)
    for r in runs:
        if not (date_from <= r.period_to < date_to):
            continue
        for t in views[r.id].totals:
            if t.currency == "USD":
                due += Decimal(t.due.amount)
                paid += Decimal(t.paid.amount)
                outstanding += Decimal(t.outstanding.amount)
    latest = max(runs, key=lambda r: r.period_to, default=None)
    return ExecutivePayroll(
        runs_waiting=await payroll.runs_waiting_for(session, user),
        due=money(due, "USD"), paid=money(paid, "USD"), outstanding=money(outstanding, "USD"),
        employees_without_terms=views[latest.id].employees_without_terms if latest else 0,
    )  # fmt: skip
