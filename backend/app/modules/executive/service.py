"""The Executive portal's summaries (ADD-54…57), read from the existing records.

The same rules as packages/mocks/src/executive.ts: planned, estimated and measured figures stay apart
(INV-11), every stage separately (INV-16), each cash state its own figure (INV-17), and the fuel
columns apart (INV-18). Periods are half-open [from, to) in Harare days.
"""

from __future__ import annotations

import datetime as dt
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AuthUser
from app.core.clock import HARARE, local_day_bounds
from app.core.errors import Problem
from app.core.money import Money, money
from app.modules.budget.models import BudgetLine, BudgetPlan
from app.modules.budget.service import approved_amounts
from app.modules.cash import approvals
from app.modules.cash.models import CashEvent, CashRequest, Receipt
from app.modules.crew.models import CrewAssignment
from app.modules.deployments.models import Deployment, DeploymentEvent, DeploymentSupport, OutputMeasurement, Pause
from app.modules.deployments.service import estimates_for
from app.modules.equipment.models import Equipment
from app.modules.estimates.schemas import EstimateValue
from app.modules.executive import extras
from app.modules.executive.schemas import (
    CashWaiting,
    ExecutiveAttendance,
    ExecutiveCash,
    ExecutiveCashCategory,
    ExecutiveDecisions,
    ExecutiveFuel,
    ExecutiveOutput,
    ExecutiveSummary,
    ExecutiveTrend,
    MachineDay,
    MachineDayRow,
    MachinePerson,
    MachineRef,
    SectionProblems,
    SectionRef,
    SectionStages,
    TrendDay,
)
from app.modules.field.models import ProblemReport
from app.modules.fuel.models import FuelMovement, FuelRequest
from app.modules.fuel.service import reconciliation_rows
from app.modules.identity.models import Section, User
from app.modules.planning.models import DailyPlan
from app.modules.planning.service import plan_period
from app.modules.production.models import MaterialRecord
from app.modules.production.schemas import FunnelStage
from app.modules.shifts.models import AttendanceRecord, Shift
from app.modules.site.service import settings_row
from app.modules.stockpiles.models import WashPlantRun
from app.modules.stockpiles.service import actual_tonnes_per_litre

BUDGET_CATEGORIES = ("fuel", "food", "parts", "ppe", "transport", "other")
MATERIAL_STAGES = ("excavated", "loaded_to_tipper", "stockpiled", "plant_fed", "processed", "gold_recovered")
# Cash states in which an approval stands (as budget.service counts against a line).
COUNTED = ("approved", "released", "partially_accounted", "accounted", "closed")
NO_SECTION = "Not assigned to a section"
MAX_DAYS = 370
MAX_TREND_DAYS = 92


def _round(value: float, digits: int = 2) -> float:
    return round(value + 0.0, digits)


def _estimate(kind: str, value: float | None, unit: str, assumptions: list[str]) -> EstimateValue:
    return EstimateValue(
        kind=kind,
        value=None if value is None else _round(value),
        unit=unit,
        assumptions=assumptions,
        available=value is not None,
    )


def _check_period(date_from: dt.date, date_to: dt.date) -> None:
    if date_to <= date_from:
        raise Problem("VALIDATION_ERROR", "The period is empty.", [("to", "Must be after from")])
    if (date_to - date_from).days > MAX_DAYS:
        raise Problem("VALIDATION_ERROR", "At most a year at a time.", [("to", f"At most {MAX_DAYS} days")])


def _harare_day(at: datetime) -> dt.date:
    return at.astimezone(HARARE).date()


def _usd_total(values: Iterable[Decimal]) -> Money:
    return money(sum(values, Decimal("0")), "USD")


# --- shared with the period report (ADD-31) -------------------------------------------------------


async def cash_in_period(
    session: AsyncSession, site_id: str, date_from: dt.date, date_to: dt.date
) -> list[CashRequest]:
    """USD cash requests made in [from, to) (the report's rule: when the request was made)."""
    start, _ = local_day_bounds(date_from)
    end, _ = local_day_bounds(date_to)
    rows = (
        await session.execute(
            select(CashRequest).where(
                CashRequest.site_id == site_id, CashRequest.created_at >= start, CashRequest.created_at < end
            )
        )
    ).scalars()
    return [r for r in rows if r.currency == "USD"]


async def _approvers(session: AsyncSession, ids: Sequence[str]) -> dict[str, str]:
    """Each request's last approver's name ("System" within the budget, ADD-39)."""
    if not ids:
        return {}
    events = (
        await session.execute(
            select(CashEvent)
            .where(CashEvent.cash_request_id.in_(ids), CashEvent.kind == "approved")
            .order_by(CashEvent.occurred_at, CashEvent.position)
        )
    ).scalars()
    return {e.cash_request_id: e.actor_name for e in events}


async def within_outside(session: AsyncSession, rows: Sequence[CashRequest]) -> tuple[Money, Money]:
    """ADD-56: cash approved within the budget (by the System) and outside it (by a person)."""
    counted = [r for r in rows if r.state in COUNTED]
    amounts = await approved_amounts(session, counted)
    approvers = await _approvers(session, [r.id for r in counted])
    within = [amounts[r.id] for r in counted if approvers.get(r.id) == "System"]
    outside = [amounts[r.id] for r in counted if approvers.get(r.id) != "System"]
    return _usd_total(within), _usd_total(outside)


async def _issues_by_day(
    session: AsyncSession, site_id: str, date_from: dt.date, date_to: dt.date
) -> dict[dt.date, dict[str, float]]:
    """Litres issued from the store per day and machine, in [from, to)."""
    start, _ = local_day_bounds(date_from)
    end, _ = local_day_bounds(date_to)
    rows = (
        await session.execute(
            select(FuelMovement).where(
                FuelMovement.site_id == site_id,
                FuelMovement.kind == "issue",
                FuelMovement.occurred_at >= start,
                FuelMovement.occurred_at < end,
            )
        )
    ).scalars()
    by_day: dict[dt.date, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for m in rows:
        if m.equipment_id:
            by_day[_harare_day(m.occurred_at)][m.equipment_id] += abs(m.litres)
    return by_day


async def issued_litres(session: AsyncSession, site_id: str, date_from: dt.date, date_to: dt.date) -> float:
    """Litres issued from the store in [from, to): the ledger, every machine."""
    by_day = await _issues_by_day(session, site_id, date_from, date_to)
    return _round(sum(sum(day.values()) for day in by_day.values()), 1)


async def _plans(session: AsyncSession, site_id: str, date_from: dt.date, date_to: dt.date) -> list[DailyPlan]:
    return list(
        (
            await session.execute(
                select(DailyPlan).where(
                    DailyPlan.site_id == site_id, DailyPlan.date >= date_from, DailyPlan.date < date_to
                )
            )
        ).scalars()
    )


async def planned_litres(session: AsyncSession, site_id: str, date_from: dt.date, date_to: dt.date) -> float:
    """ADD-44: the planned litres of the daily plans in [from, to)."""
    plans = await _plans(session, site_id, date_from, date_to)
    return _round(sum(float(line["fuel_l"]) for p in plans for line in p.fuel_lines), 1)


async def beyond_plan_litres(session: AsyncSession, site_id: str, date_from: dt.date, date_to: dt.date) -> float:
    """ADD-58: litres issued beyond each machine's plan for the day. Only days with a plan count; on
    such a day a machine with no plan line is beyond it by all it was issued."""
    plans = {p.date: p for p in await _plans(session, site_id, date_from, date_to)}
    over = 0.0
    for day, machines in (await _issues_by_day(session, site_id, date_from, date_to)).items():
        plan = plans.get(day)
        if plan is None:
            continue
        planned = {line["equipment_id"]: float(line["fuel_l"]) for line in plan.fuel_lines}
        for equipment_id, litres in machines.items():
            over += max(0.0, litres - planned.get(equipment_id, 0.0))
    return _round(over, 1)


# --- the summary (ADD-54, ADD-56) ------------------------------------------------------------------


def _stage_totals(records: Sequence[MaterialRecord]) -> list[FunnelStage]:
    stages: list[FunnelStage] = []
    for stage in MATERIAL_STAGES:
        unit = "g" if stage == "gold_recovered" else "t"
        matching = [r.quantity for r in records if r.stage == stage and r.unit == unit]
        stages.append(FunnelStage(stage=stage, quantity=_round(sum(matching)) if matching else None, unit=unit))
    return stages


def _section_of(record: MaterialRecord) -> str:
    return record.from_section or record.to_section or NO_SECTION


async def _cash(session: AsyncSession, user: AuthUser, date_from: dt.date, date_to: dt.date) -> ExecutiveCash:
    usd = await cash_in_period(session, user.site_id, date_from, date_to)
    receipts = (
        (await session.execute(select(Receipt).where(Receipt.cash_request_id.in_([c.id for c in usd])))).scalars().all()
        if usd
        else []
    )
    verified = sum((r.amount for r in receipts if r.status == "verified"), Decimal("0"))
    released = sum((c.released for c in usd), Decimal("0"))
    returned = sum((c.returned for c in usd), Decimal("0"))
    waiting = [c for c in usd if c.state == "requested"]
    within, outside = await within_outside(session, usd)

    plans = list(
        (
            await session.execute(
                select(BudgetPlan).where(
                    BudgetPlan.site_id == user.site_id,
                    BudgetPlan.currency == "USD",
                    BudgetPlan.starts_on < date_to,
                    BudgetPlan.ends_on >= date_from,
                )
            )
        ).scalars()
    )
    lines = (
        list(
            (
                await session.execute(
                    select(BudgetLine).where(
                        BudgetLine.plan_id.in_([p.id for p in plans]), BudgetLine.state == "approved"
                    )
                )
            ).scalars()
        )
        if plans
        else []
    )
    categories: list[ExecutiveCashCategory] = []
    for category in BUDGET_CATEGORIES:
        mine = [c for c in usd if c.category == category]
        approved = [line.amount for line in lines if line.category == category]
        cat_within, cat_outside = await within_outside(session, mine)
        categories.append(
            ExecutiveCashCategory(
                category=category,
                budget=_usd_total(approved) if approved else None,
                within_plan=cat_within,
                outside_plan=cat_outside,
                waiting=_usd_total(c.amount for c in mine if c.state == "requested"),
            )
        )
    return ExecutiveCash(
        within_plan=within,
        outside_plan=outside,
        waiting=CashWaiting(count=len(waiting), amount=_usd_total(c.amount for c in waiting)),
        released=money(released, "USD"),
        verified=money(verified, "USD"),
        returned=money(returned, "USD"),
        unexplained=money(released - verified - returned, "USD"),
        categories=categories,
    )


async def summary(
    session: AsyncSession, user: AuthUser, *, date_from: dt.date, date_to: dt.date, now: datetime
) -> ExecutiveSummary:
    _check_period(date_from, date_to)
    start, _ = local_day_bounds(date_from)
    end, _ = local_day_bounds(date_to)
    today = _harare_day(now)

    # Fuel (ADD-54, ADD-58, INV-18).
    recon = [r for r in await reconciliation_rows(session, user.site_id) if date_from <= r.date < date_to]
    plan = await plan_period(session, user, date_from=date_from, date_to=date_to - dt.timedelta(days=1), now=now)
    tonnes, litres, days_counted = 0.0, 0.0, 0
    day = date_from
    while day < date_to and day <= today:
        actual = await actual_tonnes_per_litre(session, user, day)
        if actual.stockpile_t.value is not None:
            tonnes += actual.stockpile_t.value
            litres += actual.fuel_issued_l
            days_counted += 1
        day += dt.timedelta(days=1)
    baseline = (await settings_row(session, user.site_id, user.tenant_id)).baseline_t_per_l
    fuel = ExecutiveFuel(
        planned_l=await planned_litres(session, user.site_id, date_from, date_to),
        issued_l=await issued_litres(session, user.site_id, date_from, date_to),
        field_recorded_l=_round(sum(r.field_recorded_l for r in recon), 1),
        estimated_l=_round(sum(r.estimated_l for r in recon), 1),
        beyond_plan_l=await beyond_plan_litres(session, user.site_id, date_from, date_to),
        planned_t_per_l=plan.totals.planned_t_per_l,
        actual_t_per_l=_round(tonnes / litres) if litres > 0 else None,
        baseline_t_per_l=baseline,
    )

    # Output (ADD-54, INV-11, INV-16).
    records = list(
        (
            await session.execute(
                select(MaterialRecord).where(
                    MaterialRecord.site_id == user.site_id,
                    MaterialRecord.occurred_at >= start,
                    MaterialRecord.occurred_at < end,
                )
            )
        ).scalars()
    )
    sections = sorted({_section_of(r) for r in records}, key=lambda s: (s == NO_SECTION, s))
    planned_days = len(plan.days)
    plan_note = [f"Sum of {planned_days} daily plan(s)"] if planned_days else ["No production plan for the period"]
    gold_note = (
        plan_note
        if not planned_days
        else ["A planned work area has no ore grading"]
        if plan.totals.expected_gold_g is None
        else ["Planned tonnes × each area's grade (g/t)"]
    )
    output = ExecutiveOutput(
        expected_t=_estimate("expected", plan.totals.expected_t if planned_days else None, "t", plan_note),
        expected_gold_g=_estimate("expected", plan.totals.expected_gold_g if planned_days else None, "g", gold_note),
        stockpile_t=_estimate(
            "count_estimate",
            tonnes if days_counted else None,
            "t",
            [
                "The gate guard's trips × that day's average tipper load",
                f"{days_counted} day(s) with trips counted",
            ]
            if days_counted
            else ["No trips counted in the period"],
        ),
        stages=_stage_totals(records),
        by_section=[
            SectionStages(section=s, stages=_stage_totals([r for r in records if _section_of(r) == s]))
            for s in sections
        ],
    )

    # Problems by section (ADD-54).
    reports = list(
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
    names = {
        s.id: s.name for s in (await session.execute(select(Section).where(Section.site_id == user.site_id))).scalars()
    }
    problems = [
        SectionProblems(
            section=SectionRef(id=sid, name=names.get(sid, sid)) if sid else None,
            open=sum(1 for r in reports if r.section_id == sid and r.status == "open"),
            critical_open=sum(
                1 for r in reports if r.section_id == sid and r.status == "open" and r.kind == "safety_stop"
            ),
            resolved=sum(1 for r in reports if r.section_id == sid and r.status == "resolved"),
        )
        for sid in {r.section_id for r in reports}
    ]
    problems.sort(key=lambda p: (p.section is None, p.section.name if p.section else ""))

    marks = Counter(
        (
            await session.execute(
                select(AttendanceRecord.status)
                .join(Shift, Shift.id == AttendanceRecord.shift_id)
                .where(Shift.site_id == user.site_id, Shift.date >= date_from, Shift.date < date_to)
            )
        ).scalars()
    )

    # ADD-59: what waits for the Boss now (not limited to the period).
    site_plans = select(BudgetPlan.id).where(BudgetPlan.site_id == user.site_id)
    pending_lines = (
        await session.execute(
            select(BudgetLine.id).where(BudgetLine.plan_id.in_(site_plans), BudgetLine.state == "pending")
        )
    ).all()
    # ADD-83: only requests this executive can act on now; those they approved wait on someone else.
    requested = list(
        (
            await session.execute(
                select(CashRequest).where(CashRequest.site_id == user.site_id, CashRequest.state == "requested")
            )
        ).scalars()
    )
    approved_by_me: set[str] = set()
    if requested:
        events = (
            await session.execute(
                select(CashEvent).where(
                    CashEvent.cash_request_id.in_([r.id for r in requested]),
                    CashEvent.kind.in_(approvals.APPROVAL_KINDS),
                    CashEvent.actor_id == user.id,
                )
            )
        ).scalars()
        versions = {r.id: r.version for r in requested}
        approved_by_me = {e.cash_request_id for e in events if (e.version or 1) == versions[e.cash_request_id]}
    waiting_cash = [
        r
        for r in requested
        if r.requested_by_id != user.id and r.id not in approved_by_me and not (r.approval or {}).get("blocked_reason")
    ]
    # additions.md §L: a fuel request this executive already approved waits on another executive.
    waiting_fuel = [
        r
        for r in (
            await session.execute(
                select(FuelRequest).where(FuelRequest.site_id == user.site_id, FuelRequest.state == "requested")
            )
        ).scalars()
        if r.requested_by_id != user.id
        and not any(a["by_id"] == user.id for a in (r.money_check or {}).get("approvals", []))
    ]

    all_cash = (
        await session.execute(
            select(CashRequest.currency).where(
                CashRequest.site_id == user.site_id, CashRequest.created_at >= start, CashRequest.created_at < end
            )
        )
    ).scalars()
    zwg = any(currency != "USD" for currency in all_cash)
    return ExecutiveSummary(
        from_=date_from,
        to=date_to,
        fuel=fuel,
        cash=await _cash(session, user, date_from, date_to),
        output=output,
        problems=problems,
        attendance=ExecutiveAttendance(
            present=marks["present"], late=marks["late"], absent=marks["absent"], leave=marks["leave"]
        ),
        decisions=ExecutiveDecisions(
            budget_lines=len(pending_lines),
            cash_requests=len(waiting_cash),
            fuel_requests=len(waiting_fuel),
            cash_waiting_on_others=len(approved_by_me),
            pay_runs=(await extras.payroll_in(session, user, date_from, date_to)).runs_waiting,
        ),
        # additions.md Phase 10 (CQ-80): ADD-83 steps 4 and 5.
        losses=await extras.losses(session, user, date_from, date_to, now),
        hire=await extras.hire_in(session, user, date_from, date_to),
        kitchen=await extras.kitchen_in(session, user, date_from, date_to),
        payroll=await extras.payroll_in(session, user, date_from, date_to),
        notes=[
            *(["Cash totals are in USD; ZWG requests are not converted"] if zwg else []),
            "Stockpile tonnes are an estimate from the gate guard's trip counts",
        ],
    )


# --- machine responsibility (ADD-55) ---------------------------------------------------------------


async def _hours_worked(session: AsyncSession, deployment_id: str, now: datetime) -> float | None:
    """Work start to finish (or now), with the pauses left out."""
    events = list(
        (
            await session.execute(
                select(DeploymentEvent)
                .where(DeploymentEvent.deployment_id == deployment_id)
                .order_by(DeploymentEvent.occurred_at)
            )
        ).scalars()
    )
    started = next((e.occurred_at for e in events if e.kind == "work_started"), None)
    if started is None:
        return None
    finished = next((e.occurred_at for e in events if e.kind == "finished"), now)
    pauses = (await session.execute(select(Pause).where(Pause.deployment_id == deployment_id))).scalars()
    paused = sum(
        max(0.0, (min(p.ended_at or finished, finished) - max(p.started_at, started)).total_seconds()) for p in pauses
    )
    return max(0.0, ((finished - started).total_seconds() - paused) / 3600)


async def machines(session: AsyncSession, user: AuthUser, *, day: dt.date, now: datetime) -> MachineDay:
    start, end = local_day_bounds(day)
    deployments = list(
        (
            await session.execute(
                select(Deployment).where(
                    Deployment.site_id == user.site_id,
                    Deployment.status != "cancelled",
                    Deployment.planned_start_at >= start,
                    Deployment.planned_start_at < end,
                )
            )
        ).scalars()
    )
    supported = (
        set(
            (
                await session.execute(
                    select(DeploymentSupport.equipment_id).where(
                        DeploymentSupport.deployment_id.in_([d.id for d in deployments])
                    )
                )
            ).scalars()
        )
        if deployments
        else set()
    )
    shift_ids = select(Shift.id).where(Shift.site_id == user.site_id, Shift.date == day)
    crew = list(
        (
            await session.execute(
                select(CrewAssignment, User.name)
                .join(User, User.id == CrewAssignment.employee_id)
                .where(CrewAssignment.shift_id.in_(shift_ids), CrewAssignment.equipment_id.is_not(None))
            )
        ).all()
    )
    issues = (await _issues_by_day(session, user.site_id, day, day + dt.timedelta(days=1))).get(day, {})
    plan = (
        await session.execute(select(DailyPlan).where(DailyPlan.site_id == user.site_id, DailyPlan.date == day))
    ).scalar_one_or_none()
    planned = {line["equipment_id"]: float(line["fuel_l"]) for line in plan.fuel_lines} if plan else {}
    runs = list(
        (
            await session.execute(
                select(WashPlantRun).where(WashPlantRun.site_id == user.site_id, WashPlantRun.date == day)
            )
        ).scalars()
    )
    fed = [r.tonnes_fed for r in runs if r.tonnes_fed is not None]
    sections = {
        s.id: s.name for s in (await session.execute(select(Section).where(Section.site_id == user.site_id))).scalars()
    }
    register = (
        await session.execute(select(Equipment).where(Equipment.site_id == user.site_id).order_by(Equipment.code))
    ).scalars()

    rows: list[MachineDayRow] = []
    for machine in register:
        primary = [d for d in deployments if d.primary_equipment_id == machine.id]
        people: list[MachinePerson] = []
        for d in primary:
            if all(p.id != d.operator_id for p in people):
                people.append(MachinePerson(id=d.operator_id, name=d.operator_name, source="release"))
        for assignment, name in crew:
            if assignment.equipment_id == machine.id and all(p.id != assignment.employee_id for p in people):
                people.append(MachinePerson(id=assignment.employee_id, name=name, source="crew_list"))

        hours: float | None = None
        expected: float | None = None
        measured: float | None = None
        reason: str | None = None
        for d in primary:
            worked = await _hours_worked(session, d.id, now)
            if worked is not None:
                hours = (hours or 0.0) + worked
            estimates = await estimates_for(session, d, now)
            if estimates.output.expected_t.value is not None:
                expected = (expected or 0.0) + estimates.output.expected_t.value
            m = await session.get(OutputMeasurement, d.id)
            if m is not None and m.status == "measured" and m.quantity is not None and m.unit == "t":
                measured = (measured or 0.0) + float(m.quantity)
            elif m is not None and m.status != "measured":
                reason = m.reason_if_missing
        plant_fed = _round(sum(fed)) if machine.category == "wash_plant" and fed else None
        fuel = issues.get(machine.id, 0.0)
        section_name = sections.get(machine.section_id) if machine.section_id else None
        rows.append(
            MachineDayRow(
                equipment=MachineRef(id=machine.id, code=machine.code, category=machine.category),
                section=SectionRef(id=machine.section_id, name=section_name)
                if machine.section_id and section_name
                else None,
                used=bool(primary) or machine.id in supported or fuel > 0 or plant_fed is not None,
                people=people,
                deployments=len(primary),
                hours_worked=None if hours is None else _round(hours, 1),
                fuel_issued_l=_round(fuel, 1),
                fuel_planned_l=planned.get(machine.id),
                expected_t=None if expected is None else _round(expected),
                measured_t=None if measured is None else _round(measured),
                not_measured_reason=reason if measured is None else None,
                plant_fed_t=plant_fed,
            )
        )
    return MachineDay(date=day, rows=rows)


# --- trends (ADD-54) ------------------------------------------------------------------------------


async def trend(session: AsyncSession, user: AuthUser, *, date_from: dt.date, date_to: dt.date) -> ExecutiveTrend:
    """Each day of [from, to): planned and issued fuel, and the measured output stages."""
    if date_to <= date_from:
        raise Problem("VALIDATION_ERROR", "The period is empty.", [("to", "Must be after from")])
    if (date_to - date_from).days > MAX_TREND_DAYS:
        raise Problem("VALIDATION_ERROR", "At most 92 days at a time.", [("to", f"At most {MAX_TREND_DAYS} days")])
    plans = {p.date: p for p in await _plans(session, user.site_id, date_from, date_to)}
    issues = await _issues_by_day(session, user.site_id, date_from, date_to)
    start, _ = local_day_bounds(date_from)
    end, _ = local_day_bounds(date_to)
    records = (
        await session.execute(
            select(MaterialRecord).where(
                MaterialRecord.site_id == user.site_id,
                MaterialRecord.occurred_at >= start,
                MaterialRecord.occurred_at < end,
            )
        )
    ).scalars()
    by_day: dict[dt.date, list[MaterialRecord]] = defaultdict(list)
    for record in records:
        by_day[_harare_day(record.occurred_at)].append(record)

    def stage(day: dt.date, name: str, unit: str) -> float | None:
        matching = [r.quantity for r in by_day.get(day, []) if r.stage == name and r.unit == unit]
        return _round(sum(matching)) if matching else None

    days: list[TrendDay] = []
    day = date_from
    while day < date_to:
        plan = plans.get(day)
        days.append(
            TrendDay(
                date=day,
                fuel_planned_l=_round(sum(float(line["fuel_l"]) for line in plan.fuel_lines), 1) if plan else None,
                fuel_issued_l=_round(sum(issues.get(day, {}).values()), 1),
                stockpiled_t=stage(day, "stockpiled", "t"),
                processed_t=stage(day, "processed", "t"),
                gold_g=stage(day, "gold_recovered", "g"),
            )
        )
        day += dt.timedelta(days=1)
    return ExecutiveTrend(from_=date_from, to=date_to, days=days)
