"""Pay terms (ADD-73), pay runs and My pay (ADD-74).

Mock: packages/mocks/src/payroll.ts and handlers/payroll.ts (CQ-78). Days present are counted once
per date however many shifts or tasks overlap; hours run from clock-in to clock-out; an employee
without pay terms gets no amount ("Pay terms not set"), never 0. The Site manager prepares a pay run,
an executive who did not prepare it approves it (INV-21), a change after approval needs approval
again (ADD-63), and pay is recorded against each balance.
"""

from __future__ import annotations

import calendar
import datetime as dt
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.money import money
from app.core.pagination import PageParams, paginate, paginate_list
from app.modules.budget import service as budget
from app.modules.budget.models import BudgetLine
from app.modules.budget.schemas import CashBudgetCheck
from app.modules.cash import approvals
from app.modules.deployments.models import Deployment, OutputMeasurement
from app.modules.identity.models import User
from app.modules.notifications.service import notify
from app.modules.payroll.models import PayAdjustment, PayPayment, PayRun, PayTerms
from app.modules.payroll.schemas import (
    CreatePayAdjustmentRequest,
    CreatePayPaymentRequest,
    CreatePayRunRequest,
    CreatePayTermsRequest,
    MyPayLine,
    PayAdjustmentOut,
    PayApproval,
    PayLine,
    PayPaymentOut,
    PayRunEvent,
    PayRunOut,
    PayTermsOut,
    PayTotal,
    PersonRef,
)
from app.modules.shifts.models import AttendanceRecord, ClockEvent, Shift

CENT = Decimal("0.01")
MAX_PERIOD_DAYS = 31
SIGN = {"overtime": 1, "allowance": 1, "advance": -1, "deduction": -1}


def _cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def _r2(value: float) -> float:
    return float(Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP))


def _fmt(value: float) -> str:
    rounded = _r2(value)
    return str(int(rounded)) if rounded.is_integer() else str(rounded)


def _days(start: dt.date, end: dt.date) -> list[dt.date]:
    return [start + timedelta(days=i) for i in range((end - start).days + 1)]


def terms_view(t: PayTerms) -> PayTermsOut:
    return PayTermsOut(
        id=t.id, employee=PersonRef(id=t.employee_id, name=t.employee_name), basis=t.basis,
        rate=money(t.rate, t.currency), output_unit=t.output_unit, effective_from=t.effective_from,
        effective_to=t.effective_to, set_by_name=t.set_by_name, set_at=t.set_at,
    )  # fmt: skip


async def list_terms(
    session: AsyncSession, user: AuthUser, params: PageParams, *, employee_id: str | None
) -> tuple[list[PayTermsOut], str | None]:
    statement = select(PayTerms).where(PayTerms.site_id == user.site_id)
    if employee_id is not None:
        statement = statement.where(PayTerms.employee_id == employee_id)
    rows = list((await session.execute(statement)).scalars())
    rows.sort(key=lambda t: (t.employee_name, -t.effective_from.toordinal()))
    return paginate_list([terms_view(t) for t in rows], params)


def _positive(amount: str, field: str = "amount") -> Decimal:
    value = Decimal(amount)
    if value <= 0:
        raise Problem("VALIDATION_ERROR", "More than 0.", [(field, "More than 0")])
    return _cents(value)


async def create_terms(
    session: AsyncSession, user: AuthUser, body: CreatePayTermsRequest, *, now: datetime, app: str | None
) -> PayTermsOut:
    person = await session.get(User, body.employee_id)
    if person is None or person.site_id != user.site_id or person.deleted_at is not None:
        raise Problem("VALIDATION_ERROR", "No such person.", [("employee_id", "No such person")])
    if body.basis == "output" and not (body.output_unit or "").strip():
        raise Problem(
            "VALIDATION_ERROR", "Say what the rate is per.", [("output_unit", "Say what the rate is per, e.g. t")]
        )
    latest = (
        await session.execute(
            select(PayTerms)
            .where(PayTerms.employee_id == person.id)
            .order_by(PayTerms.effective_from.desc())
            .limit(1)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if latest is not None and body.effective_from <= latest.effective_from:
        raise Problem(
            "VALIDATION_ERROR",
            "Must start after the current terms.",
            [("effective_from", f"After {latest.effective_from.isoformat()}, when the current terms start")],
        )
    if latest is not None:
        latest.effective_to = body.effective_from - timedelta(days=1)
    t = PayTerms(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, employee_id=person.id, employee_name=person.name,
        basis=body.basis, currency=body.currency, rate=_positive(body.rate, "rate"),
        output_unit=((body.output_unit or "").strip() or None) if body.basis == "output" else None,
        effective_from=body.effective_from, effective_to=None, set_by_name=user.name, set_at=now,
    )  # fmt: skip
    session.add(t)
    record_audit(
        session, at=now, action="pay.terms", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="user", target_id=person.id, after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return terms_view(t)


# --- the base pay (ADD-74) -----------------------------------------------------------------------


def _terms_on(terms: list[PayTerms], day: dt.date) -> PayTerms | None:
    for t in terms:
        if t.effective_from <= day and (t.effective_to is None or day <= t.effective_to):
            return t
    return None


PER = {"hourly": "an hour", "daily": "a day", "monthly": "a month"}


async def snapshot_run(session: AsyncSession, site_id: str, start: dt.date, end: dt.date) -> list[dict[str, Any]]:
    """Base pay per employee for the period, from their terms and the approved records."""
    employees = list(
        (
            await session.execute(
                select(User)
                .where(User.site_id == site_id, User.role == "employee", User.deleted_at.is_(None))
                .order_by(User.name)
            )
        ).scalars()
    )
    ids = [e.id for e in employees]
    shift_dates = {s: d for s, d in await session.execute(select(Shift.id, Shift.date).where(Shift.site_id == site_id))}
    present: dict[str, set[dt.date]] = defaultdict(set)
    for employee_id, shift_id, status in await session.execute(
        select(AttendanceRecord.employee_id, AttendanceRecord.shift_id, AttendanceRecord.status).where(
            AttendanceRecord.employee_id.in_(ids)
        )
    ):
        day = shift_dates.get(shift_id)
        if status in ("present", "late") and day is not None and start <= day <= end:
            present[employee_id].add(day)
    hours: dict[str, dict[dt.date, float]] = defaultdict(lambda: defaultdict(float))
    clocks: dict[str, list[ClockEvent]] = defaultdict(list)
    for c in (
        await session.execute(
            select(ClockEvent).where(ClockEvent.employee_id.in_(ids)).order_by(ClockEvent.occurred_at)
        )
    ).scalars():
        clocks[c.employee_id].append(c)
    for employee_id, events in clocks.items():
        for i, c in enumerate(events):
            nxt = events[i + 1] if i + 1 < len(events) else None
            if c.kind != "in" or nxt is None or nxt.kind != "out":
                continue
            day = local_date(c.occurred_at)
            if start <= day <= end:
                hours[employee_id][day] += (nxt.occurred_at - c.occurred_at).total_seconds() / 3600
    output: dict[str, dict[dt.date, float]] = defaultdict(lambda: defaultdict(float))
    for d, m in await session.execute(
        select(Deployment, OutputMeasurement)
        .join(OutputMeasurement, OutputMeasurement.deployment_id == Deployment.id)
        .where(Deployment.site_id == site_id, Deployment.operator_id.in_(ids))
    ):
        day = shift_dates.get(d.shift_id)
        if day is None or not (start <= day <= end) or m.status != "measured" or m.unit != "t" or m.quantity is None:
            continue
        output[d.operator_id][day] += float(m.quantity)
    all_terms: dict[str, list[PayTerms]] = defaultdict(list)
    for t in (
        await session.execute(select(PayTerms).where(PayTerms.employee_id.in_(ids)).order_by(PayTerms.effective_from))
    ).scalars():
        all_terms[t.employee_id].append(t)
    days = _days(start, end)
    out: list[dict[str, Any]] = []
    for e in employees:
        out.append(_line_snapshot(e, days, all_terms[e.id], present[e.id], hours.get(e.id, {}), output.get(e.id, {})))
    return out


def _line_snapshot(
    e: User,
    days: list[dt.date],
    terms: list[PayTerms],
    present: set[dt.date],
    hours: dict[dt.date, float],
    output: dict[dt.date, float],
) -> dict[str, Any]:
    used: dict[str, dict[str, Any]] = {}
    uncovered = 0
    for day in days:
        t = _terms_on(terms, day)
        if t is None:
            uncovered += 1
            continue
        u = used.setdefault(t.id, {"terms": t, "days": [], "present": 0, "hours": 0.0, "output": 0.0})
        u["days"].append(day)
        u["present"] += 1 if day in present else 0
        u["hours"] += hours.get(day, 0.0)
        u["output"] += output.get(day, 0.0)
    groups = list(used.values())
    last: PayTerms | None = groups[-1]["terms"] if groups else None
    base: dict[str, Any] = {
        "employee": {"id": e.id, "name": e.name},
        "days_present": len(present),
        "hours_clocked": _r2(sum(hours.values())),
        "output": _r2(sum(output.values())) if last is not None and last.basis == "output" else None,
    }
    if not groups:
        return {**base, "basis": None, "base": None, "breakdown": [], "missing": "Pay terms not set"}
    currency = groups[0]["terms"].currency
    if any(g["terms"].currency != currency for g in groups):
        missing = "Pay terms change currency in the period"
        return {**base, "basis": last.basis if last else None, "base": None, "breakdown": [], "missing": missing}
    total = Decimal(0)
    breakdown: list[str] = []
    for g in groups:
        term: PayTerms = g["terms"]
        rate = f"{currency} {money(term.rate, currency).amount}"
        if term.basis == "hourly":
            total += term.rate * Decimal(str(g["hours"]))
            breakdown.append(f"{_fmt(g['hours'])} h clocked × {rate} {PER['hourly']}")
        elif term.basis == "daily":
            total += term.rate * g["present"]
            breakdown.append(f"{g['present']} day(s) present × {rate} {PER['daily']}")
        elif term.basis == "monthly":
            for day in g["days"]:
                total += term.rate / calendar.monthrange(day.year, day.month)[1]
            breakdown.append(f"{rate} {PER['monthly']}, pro rata for {len(g['days'])} day(s)")
        else:
            unit = term.output_unit or "unit"
            total += term.rate * Decimal(str(g["output"]))
            breakdown.append(f"{_fmt(g['output'])} {unit} measured × {rate} a {unit}")
    if uncovered:
        breakdown.append(f"No pay terms for {uncovered} day(s) of the period")
    amount = money(_cents(total), currency)
    return {
        **base,
        "basis": last.basis if last else None,
        "base": amount.model_dump(),
        "breakdown": breakdown,
        "missing": None,
    }


# --- views ---------------------------------------------------------------------------------------


async def extras(
    session: AsyncSession, run_ids: list[str]
) -> tuple[dict[str, list[PayAdjustment]], dict[str, list[PayPayment]]]:
    adjustments: dict[str, list[PayAdjustment]] = defaultdict(list)
    payments: dict[str, list[PayPayment]] = defaultdict(list)
    if run_ids:
        for a in (
            await session.execute(
                select(PayAdjustment).where(PayAdjustment.run_id.in_(run_ids)).order_by(PayAdjustment.recorded_at)
            )
        ).scalars():
            adjustments[f"{a.run_id}|{a.employee_id}"].append(a)
        for p in (
            await session.execute(
                select(PayPayment).where(PayPayment.run_id.in_(run_ids)).order_by(PayPayment.recorded_at)
            )
        ).scalars():
            payments[f"{p.run_id}|{p.employee_id}"].append(p)
    return adjustments, payments


def line_view(snap: dict[str, Any], adjustments: list[PayAdjustment], payments: list[PayPayment]) -> PayLine:
    base = snap["base"]
    currency = base["currency"] if base else "USD"
    due = paid = None
    if base is not None:
        due = Decimal(base["amount"]) + sum((SIGN[a.kind] * a.amount for a in adjustments), Decimal(0))
        paid = sum((p.amount for p in payments), Decimal(0))
    return PayLine(
        employee=PersonRef.model_validate(snap["employee"]), basis=snap["basis"], days_present=snap["days_present"],
        hours_clocked=snap["hours_clocked"], output=snap["output"],
        base=money(Decimal(base["amount"]), currency) if base else None,
        adjustments=[
            PayAdjustmentOut(
                id=a.id, kind=a.kind, amount=money(a.amount, a.currency), note=a.note,
                recorded_by_name=a.recorded_by_name, recorded_at=a.recorded_at,
            )
            for a in adjustments
        ],
        amount_due=money(due, currency) if due is not None else None,
        paid=money(paid, currency) if paid is not None else None,
        balance=money(due - paid, currency) if due is not None and paid is not None else None,
        payments=[
            PayPaymentOut(
                id=p.id, amount=money(p.amount, p.currency), date=p.date, reference=p.reference,
                method=p.method, funding_source=p.funding_source, paid_by_name=p.paid_by_name or p.recorded_by_name,
                recorded_by_name=p.recorded_by_name, recorded_at=p.recorded_at,
            )
            for p in payments
        ],
        breakdown=snap["breakdown"], missing=snap["missing"],
    )  # fmt: skip


class Assessment:
    """additions.md §L: who must approve the run and the salaries line it is paid from."""

    def __init__(self, required: int, limit: Decimal, total_usd: Decimal | None, check: CashBudgetCheck | None):
        self.required, self.limit, self.total_usd, self.check = required, limit, total_usd, check


def run_view(
    run: PayRun,
    adjustments: dict[str, list[PayAdjustment]],
    payments: dict[str, list[PayPayment]],
    assessment: Assessment,
) -> PayRunOut:
    lines = [
        line_view(
            s,
            adjustments.get(f"{run.id}|{s['employee']['id']}", []),
            payments.get(f"{run.id}|{s['employee']['id']}", []),
        )
        for s in run.snapshot
    ]
    totals: dict[str, list[Decimal]] = {}
    for line in lines:
        if line.amount_due is None or line.paid is None:
            continue
        t = totals.setdefault(line.amount_due.currency, [Decimal(0), Decimal(0)])
        t[0] += Decimal(line.amount_due.amount)
        t[1] += Decimal(line.paid.amount)
    owing = [line for line in lines if line.balance is not None and Decimal(line.balance.amount) > 0]
    any_due = any(line.amount_due is not None and Decimal(line.amount_due.amount) > 0 for line in lines)
    status = "prepared" if run.approved_at is None else "paid" if any_due and not owing else "approved"
    return PayRunOut(
        id=run.id, period_from=run.period_from, period_to=run.period_to, status=status,
        version=run.version, lines=lines,
        totals=[
            PayTotal(currency=c, due=money(v[0], c), paid=money(v[1], c), outstanding=money(v[0] - v[1], c))
            for c, v in totals.items()
        ],
        employees_without_terms=sum(1 for line in lines if line.missing == "Pay terms not set"),
        prepared_by_name=run.prepared_by_name, prepared_at=run.prepared_at, approved_by_name=run.approved_by_name,
        approved_at=run.approved_at, history=[PayRunEvent.model_validate(h) for h in run.history],
        approvals_required=assessment.required,
        approvals=[PayApproval(by_name=a["by_name"], at=a["at"]) for a in _approvals(run)],
        limit_usd=money(assessment.limit, "USD"),
        total_usd=money(assessment.total_usd, "USD") if assessment.total_usd is not None else None,
        budget_check=assessment.check,
    )  # fmt: skip


def _approvals(run: PayRun) -> list[dict[str, Any]]:
    """The approvals of the current version."""
    return [a for a in (run.approvals or []) if a.get("version") == run.version]


def _due_by_currency(
    run: PayRun, adjustments: dict[str, list[PayAdjustment]], payments: dict[str, list[PayPayment]]
) -> dict[str, Decimal]:
    due: dict[str, Decimal] = defaultdict(Decimal)
    for snap in run.snapshot:
        key = f"{run.id}|{snap['employee']['id']}"
        line = line_view(snap, adjustments.get(key, []), payments.get(key, []))
        if line.amount_due is not None:
            due[line.amount_due.currency] += Decimal(line.amount_due.amount)
    return due


async def approved_salaries(
    session: AsyncSession, site_id: str, start: dt.date, end: dt.date, currency: str, *, exclude: str | None = None
) -> Decimal:
    """additions.md §L: pay due on approved runs ending in [start, end], in one currency: what the
    salaries budget line has paid for."""
    statement = select(PayRun).where(
        PayRun.site_id == site_id, PayRun.approved_at.is_not(None), PayRun.period_to >= start, PayRun.period_to <= end
    )
    if exclude is not None:
        statement = statement.where(PayRun.id != exclude)
    runs = list((await session.execute(statement)).scalars())
    adjustments, payments = await extras(session, [r.id for r in runs])
    return sum((_due_by_currency(r, adjustments, payments).get(currency, Decimal(0)) for r in runs), Decimal(0))


async def assess(
    session: AsyncSession, run: PayRun, adjustments: dict[str, list[PayAdjustment]],
    payments: dict[str, list[PayPayment]],
) -> Assessment:  # fmt: skip
    """additions.md §L: the run's total in USD decides one or two executives (the cash limit); a ZWG
    amount without a rate needs two. The salaries line is the approved budget's line for the week
    the run ends in; it is paid from there, with no second spending approval."""
    due = _due_by_currency(run, adjustments, payments)
    total: Decimal | None = Decimal(0)
    for currency, amount in due.items():
        usd, _ = await approvals.in_usd(session, run.site_id, amount, currency, run.period_to)
        total = None if total is None or usd is None else total + usd
    limit = approvals.limit_usd()
    required = 2 if total is None or total > limit else 1
    check = await _salary_check(session, run, due.get("USD", Decimal(0)))
    return Assessment(required, limit, total, check)


async def _salary_check(session: AsyncSession, run: PayRun, amount: Decimal) -> CashBudgetCheck | None:
    plan = await budget.plan_on(session, run.site_id, run.period_to, "USD")
    line = None
    if plan is not None:
        line = (
            await session.execute(
                select(BudgetLine).where(
                    BudgetLine.plan_id == plan.id, BudgetLine.category == "salaries", BudgetLine.state == "approved"
                )
            )
        ).scalar_one_or_none()
    value = money(amount, "USD")
    if plan is None or line is None:
        return CashBudgetCheck(
            category="salaries", plan_id=plan.id if plan else None, line_id=None,
            starts_on=plan.starts_on if plan else None, ends_on=plan.ends_on if plan else None, budget=None,
            spent=money(0, "USD"), remaining=None, within=False, overrun=value,
        )  # fmt: skip
    spent = await approved_salaries(session, run.site_id, plan.starts_on, plan.ends_on, "USD", exclude=run.id)
    remaining = line.amount - spent
    within = amount <= remaining
    return CashBudgetCheck(
        category="salaries", plan_id=plan.id, line_id=line.id, starts_on=plan.starts_on, ends_on=plan.ends_on,
        budget=money(line.amount, "USD"), spent=money(spent, "USD"), remaining=money(remaining, "USD"),
        within=within, overrun=None if within else money(amount - max(remaining, Decimal(0)), "USD"),
    )  # fmt: skip


async def _view(session: AsyncSession, run: PayRun) -> PayRunOut:
    await session.flush()
    adjustments, payments = await extras(session, [run.id])
    return run_view(run, adjustments, payments, await assess(session, run, adjustments, payments))


async def list_runs(session: AsyncSession, user: AuthUser, params: PageParams) -> tuple[list[PayRunOut], str | None]:
    statement = select(PayRun).where(PayRun.site_id == user.site_id)
    rows, cursor = await paginate(session, statement, sort=PayRun.period_from, id_column=PayRun.id, params=params)
    adjustments, payments = await extras(session, [r.id for r in rows])
    return [run_view(r, adjustments, payments, await assess(session, r, adjustments, payments)) for r in rows], cursor


async def _run(session: AsyncSession, user: AuthUser, run_id: str, *, lock: bool = False) -> PayRun:
    run = await session.get(PayRun, run_id, with_for_update=lock)
    if run is None or run.site_id != user.site_id:
        raise not_found("Pay run")
    return run


async def get_run(session: AsyncSession, user: AuthUser, run_id: str) -> PayRunOut:
    return await _view(session, await _run(session, user, run_id))


def _event(run: PayRun, kind: str, user: AuthUser, now: datetime, note: str | None = None) -> None:
    # A new list so the JSONB change is noticed.
    run.history = [*run.history, {"kind": kind, "actor_name": user.name, "at": now.isoformat(), "note": note}]


def _audit(
    session: AsyncSession,
    user: AuthUser,
    run: PayRun,
    action: str,
    now: datetime,
    app: str | None,
    after: dict[str, Any],
) -> None:
    record_audit(
        session, at=now, action=f"pay.run.{action}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="pay_run", target_id=run.id, after=after,
    )  # fmt: skip


async def create_run(
    session: AsyncSession, user: AuthUser, body: CreatePayRunRequest, *, now: datetime, app: str | None
) -> PayRunOut:
    if body.period_to < body.period_from:
        raise Problem(
            "VALIDATION_ERROR", "The end is before the start.", [("period_to", "Cannot be before the first day")]
        )
    if body.period_to > local_date(now):
        raise Problem("VALIDATION_ERROR", "That day has not come yet.", [("period_to", "Cannot be in the future")])
    if (body.period_to - body.period_from).days + 1 > MAX_PERIOD_DAYS:
        raise Problem("VALIDATION_ERROR", "Too long.", [("period_to", f"At most {MAX_PERIOD_DAYS} days")])
    overlap = (
        await session.execute(
            select(PayRun)
            .where(
                PayRun.site_id == user.site_id,
                PayRun.period_from <= body.period_to,
                PayRun.period_to >= body.period_from,
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if overlap is not None:
        message = f"Overlaps the pay run {overlap.period_from.isoformat()} to {overlap.period_to.isoformat()}"
        raise Problem("VALIDATION_ERROR", "Overlaps another pay run.", [("period_from", message)])
    run = PayRun(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, period_from=body.period_from,
        period_to=body.period_to, version=1,
        snapshot=await snapshot_run(session, user.site_id, body.period_from, body.period_to),
        prepared_by_id=user.id, prepared_by_name=user.name, prepared_at=now,
        history=[{"kind": "prepared", "actor_name": user.name, "at": now.isoformat(), "note": None}],
    )  # fmt: skip
    session.add(run)
    _audit(session, user, run, "prepare", now, app, body.model_dump(mode="json"))
    return await _view(session, run)


async def recalculate(
    session: AsyncSession, user: AuthUser, run_id: str, *, now: datetime, app: str | None
) -> PayRunOut:
    run = await _run(session, user, run_id, lock=True)
    if run.approved_at is not None:
        raise Problem("SEQUENCE_VIOLATION", "It is approved: add a change instead, which sends it back for approval.")
    run.snapshot = await snapshot_run(session, user.site_id, run.period_from, run.period_to)
    run.version += 1
    _event(run, "recalculated", user, now, f"Version {run.version}")
    _audit(session, user, run, "recalculate", now, app, {"version": run.version})
    return await _view(session, run)


def _snap(run: PayRun, employee_id: str) -> dict[str, Any]:
    snap = next((s for s in run.snapshot if s["employee"]["id"] == employee_id), None)
    if snap is None:
        raise Problem("VALIDATION_ERROR", "Not in this pay run.", [("employee_id", "Not in this pay run")])
    return snap


async def add_adjustment(
    session: AsyncSession, user: AuthUser, run_id: str, body: CreatePayAdjustmentRequest, *, now: datetime,
    app: str | None,
) -> PayRunOut:  # fmt: skip
    run = await _run(session, user, run_id, lock=True)
    snap = _snap(run, body.employee_id)
    if snap["base"] is None:
        message = f"{snap['employee']['name']}: {snap['missing'] or 'Pay terms not set'}"
        raise Problem("VALIDATION_ERROR", "No pay terms.", [("employee_id", message)])
    paid = (
        await session.execute(select(PayPayment.id).where(PayPayment.run_id == run.id).limit(1))
    ).scalar_one_or_none()
    if paid is not None:
        raise Problem("SEQUENCE_VIOLATION", "Payments are recorded: put the change in the next pay run.")
    amount = _positive(body.amount)
    session.add(
        PayAdjustment(
            id=new_id(), run_id=run.id, employee_id=body.employee_id, kind=body.kind, amount=amount,
            currency=snap["base"]["currency"], note=body.note, recorded_by_name=user.name, recorded_at=now,
        )
    )  # fmt: skip
    _event(run, "adjusted", user, now, f"{body.kind} {amount:.2f} for {snap['employee']['name']}: {body.note}")
    if run.approved_at is None and _approvals(run):
        # additions.md §L: a first approval was for the run as it was; the change needs both again.
        run.version += 1
        _event(run, "needs_approval_again", user, now, f"Changed after a first approval: version {run.version}")
    elif run.approved_at is not None:
        # ADD-74, ADD-63: a change after approval needs approval again; the approval stays in the history.
        run.version += 1
        run.approved_at = None
        run.approved_by_id = None
        run.approved_by_name = None
        _event(run, "needs_approval_again", user, now, f"Changed after approval: version {run.version} needs approval")
    _audit(session, user, run, "adjust", now, app, body.model_dump(mode="json"))
    return await _view(session, run)


async def approve(session: AsyncSession, user: AuthUser, run_id: str, *, now: datetime, app: str | None) -> PayRunOut:
    run = await _run(session, user, run_id, lock=True)
    if run.approved_at is not None:
        raise Problem("SEQUENCE_VIOLATION", f"Already approved by {run.approved_by_name or 'someone'}.")
    # INV-21: whoever prepared the pay run never approves it (also a DB CHECK).
    if run.prepared_by_id == user.id:
        raise Problem("FORBIDDEN", "You prepared this pay run: another person approves it.")
    given = _approvals(run)
    # additions.md §L: above the limit the two approvals come from two different executives.
    if any(a["by_id"] == user.id for a in given):
        raise Problem("APPROVAL_ALREADY_GIVEN", "You approved this version: a different executive gives the second.")
    adjustments, payments = await extras(session, [run.id])
    assessment = await assess(session, run, adjustments, payments)
    run.approvals = [
        *(run.approvals or []),
        {"by_id": user.id, "by_name": user.name, "at": now.isoformat(), "version": run.version},
    ]
    if len(given) + 1 >= assessment.required:
        run.approved_at = now
        run.approved_by_id = user.id
        run.approved_by_name = user.name
        first = f"; first approved by {given[0]['by_name']}" if given else ""
        _event(run, "approved", user, now, f"Version {run.version}{first}")
        if given:
            await notify(
                session, tenant_id=user.tenant_id, site_id=user.site_id, kind="pay_run_second_approval",
                severity="info", title="Pay run approved",
                body=f"{user.name} gave the second approval after {given[0]['by_name']} "
                f"({run.period_from.isoformat()} to {run.period_to.isoformat()}).",
                link=f"/pay?run={run.id}", recipient_user_id=given[0]["by_id"], now=now,
            )  # fmt: skip
    else:
        _event(run, "approval_given", user, now, f"Version {run.version}: 1 of {assessment.required}")
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="pay_run_second_approval_needed",
            severity="info", title="Pay run needs a second approval",
            body=f"First approved by {user.name}. Above USD {assessment.limit:.2f} a different executive approves too.",
            link=f"/pay?run={run.id}", recipient_role="boss", now=now,
        )  # fmt: skip
    _audit(session, user, run, "approve", now, app, {"version": run.version, "approvals": len(given) + 1})
    return await _view(session, run)


async def record_payment(
    session: AsyncSession, user: AuthUser, run_id: str, body: CreatePayPaymentRequest, *, now: datetime,
    app: str | None,
) -> PayRunOut:  # fmt: skip
    run = await _run(session, user, run_id, lock=True)
    if run.approved_at is None:
        raise Problem("SEQUENCE_VIOLATION", "Pay is recorded once the pay run is approved.")
    snap = _snap(run, body.employee_id)
    adjustments, payments = await extras(session, [run.id])
    key = f"{run.id}|{body.employee_id}"
    line = line_view(snap, adjustments.get(key, []), payments.get(key, []))
    if line.balance is None:
        message = f"{snap['employee']['name']}: {snap['missing'] or 'nothing due'}"
        raise Problem("VALIDATION_ERROR", "No amount due.", [("employee_id", message)])
    if body.date > local_date(now):
        raise Problem("VALIDATION_ERROR", "That day has not come yet.", [("date", "Cannot be in the future")])
    # additions.md §L: the cashier pays from site cash; head office pay is recorded by either.
    if body.funding_source == "site_cash" and not user.has("pay.pay"):
        raise Problem("FORBIDDEN", "Only the cashier pays from site cash.")
    paid_by = user.name if body.funding_source == "site_cash" else (body.paid_by or "").strip()
    if not paid_by:
        raise Problem("VALIDATION_ERROR", "Who paid?", [("paid_by", "Name who paid (or Head office)")])
    amount = _positive(body.amount)
    if amount > Decimal(line.balance.amount):
        raise Problem(
            "VALIDATION_ERROR",
            "More than is owed.",
            [("amount", f"At most {line.balance.currency} {line.balance.amount}")],
        )
    session.add(
        PayPayment(
            id=new_id(), run_id=run.id, employee_id=body.employee_id, amount=amount, currency=line.balance.currency,
            date=body.date, reference=body.reference, method=body.method, recorded_by_name=user.name,
            recorded_at=now, funding_source=body.funding_source, paid_by_name=paid_by,
        )
    )  # fmt: skip
    source = "site cash" if body.funding_source == "site_cash" else "head office"
    _event(
        run, "paid", user, now, f"{amount:.2f} to {snap['employee']['name']} ({body.method}, {source}, by {paid_by})"
    )
    _audit(session, user, run, "pay", now, app, body.model_dump(mode="json"))
    return await _view(session, run)


async def my_pay(session: AsyncSession, user: AuthUser) -> list[MyPayLine]:
    """ADD-74: the signed-in person's own lines, from approved pay runs only."""
    runs = list(
        (
            await session.execute(
                select(PayRun)
                .where(PayRun.site_id == user.site_id, PayRun.approved_at.is_not(None))
                .order_by(PayRun.period_from.desc())
            )
        ).scalars()
    )
    adjustments, payments = await extras(session, [r.id for r in runs])
    out: list[MyPayLine] = []
    for run in runs:
        snap = next((s for s in run.snapshot if s["employee"]["id"] == user.id), None)
        if snap is None or run.approved_at is None:
            continue
        key = f"{run.id}|{user.id}"
        out.append(
            MyPayLine(
                pay_run_id=run.id, period_from=run.period_from, period_to=run.period_to, approved_at=run.approved_at,
                line=line_view(snap, adjustments.get(key, []), payments.get(key, [])),
            )
        )  # fmt: skip
    return out


async def runs_waiting_for(session: AsyncSession, user: AuthUser) -> int:
    """Pay runs this executive can approve now (not their own preparation)."""
    rows = await session.execute(
        select(PayRun).where(
            PayRun.site_id == user.site_id, PayRun.approved_at.is_(None), PayRun.prepared_by_id != user.id
        )
    )
    return sum(1 for run in rows.scalars() if not any(a["by_id"] == user.id for a in _approvals(run)))
