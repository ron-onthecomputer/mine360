"""Rented machines: hire agreements, verified chargeable time, invoices and payments (ADD-78).

Mock: packages/mocks/src/hire.ts and handlers/hire.ts (CQ-76). Chargeable time follows the agreement,
never all elapsed time; only verified entries count towards the cost incurred. Hire cost is kept apart
from fuel and running costs. Money is Decimal; the wire carries decimal strings.
"""

from __future__ import annotations

import datetime as dt
import math
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.money import Money, money
from app.core.pagination import PageParams, paginate
from app.modules.equipment.models import Equipment
from app.modules.hire.models import HireAgreement, HireMoney, HireOvertimeTerms, HireTimeEntry
from app.modules.hire.schemas import (
    Chargeable,
    CreateHireAgreementRequest,
    CreateHireOvertimeTermsRequest,
    CreateHireTimeEntryRequest,
    EndHireAgreementRequest,
    EquipmentRef,
    HireAgreementDetail,
    HireAgreementOut,
    HireAgreementSummary,
    HireMoneyOut,
    HireOvertimeTermsOut,
    HireTimeEntryOut,
    HireTotals,
    RecordHireMoneyRequest,
)

CENT = Decimal("0.01")


def _r(value: float) -> float:
    return float(Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP))


def _fmt(value: float) -> str:
    rounded = _r(value)
    return str(int(rounded)) if rounded.is_integer() else str(rounded)


def _times(rate: Decimal, quantity: float, divisor: int = 1) -> Decimal:
    """Rate × quantity (÷ divisor), half up to the cent, as the mock."""
    return (rate * Decimal(str(quantity)) / divisor).quantize(CENT, rounding=ROUND_HALF_UP)


def agreement_view(a: HireAgreement) -> HireAgreementOut:
    return HireAgreementOut(
        id=a.id, equipment=EquipmentRef(id=a.equipment_id, code=a.equipment_code), supplier=a.supplier,
        reference=a.reference, document=a.document, starts_on=a.starts_on, ends_on=a.ends_on,
        rate=money(a.rate, a.currency), rate_basis=a.rate_basis,
        rate_basis_note=a.rate_basis_note, minimum_hours_per_day=a.minimum_hours_per_day,
        standby_rule=a.standby_rule,
        standby_pct=a.standby_pct, breakdown_rule=a.breakdown_rule,
        overtime_rule=a.overtime_rule, fuel_by=a.fuel_by, maintenance_by=a.maintenance_by,
        opening_meter_h=a.opening_meter_h, closing_meter_h=a.closing_meter_h,
        status=a.status,
        created_by_name=a.created_by_name, created_at=a.created_at,
    )  # fmt: skip


ROUNDING_STEP = {"none": 0.0, "quarter_hour": 0.25, "half_hour": 0.5, "hour": 1.0}


def terms_on(terms: list[HireOvertimeTerms], day: dt.date) -> HireOvertimeTerms | None:
    """The newest overtime terms in force on a day."""
    live = [t for t in terms if t.effective_from <= day]
    return max(live, key=lambda t: (t.effective_from, t.recorded_at)) if live else None


def _round_up(hours: float, rounding: str) -> float:
    step = ROUNDING_STEP[rounding]
    if step == 0 or hours <= 0:
        return _r(hours)
    return _r(math.ceil(hours / step - 1e-9) * step)


def entry_charge(
    a: HireAgreement, e: HireTimeEntry, terms: list[HireOvertimeTerms] | None = None
) -> tuple[Chargeable, Decimal | None, list[str], float | None]:
    """ADD-78: chargeable time and cost under the agreement's rules (mock: hire.ts entryCharge), plus
    overtime under the structured terms in force that day (additions.md §L)."""
    basis = [f"{_fmt(e.working_h)} h working"]
    standby = 0.0
    if a.standby_rule == "not_charged":
        basis.append(f"{_fmt(e.standby_h)} h standby, not charged")
    elif a.standby_rule == "full_rate":
        standby = e.standby_h
        basis.append(f"{_fmt(e.standby_h)} h standby at the full rate")
    else:
        standby = e.standby_h * (a.standby_pct or 0) / 100
        basis.append(f"{_fmt(e.standby_h)} h standby at {_fmt(a.standby_pct or 0)} % ({_fmt(standby)} h)")
    breakdown = e.breakdown_h if a.breakdown_rule == "charged" else 0.0
    charged = "charged" if a.breakdown_rule == "charged" else "not charged"
    basis.append(f"{_fmt(e.breakdown_h)} h breakdown, {charged}")
    hours = _r(e.working_h + standby + breakdown)
    rate = f"{a.currency} {money(a.rate, a.currency).amount}"
    t = terms_on(terms or [], e.date)
    overtime: float | None = None
    if t is not None:
        counted = e.working_h if t.hours_basis == "working" else hours
        overtime = _round_up(max(0.0, counted - t.included_hours_per_day), t.rounding)
    if a.rate_basis == "other":
        note = a.rate_basis_note or "not described"
        basis.append(f'Rate basis "other" ({note}): the cost is not calculated')
        return Chargeable(quantity=hours, unit="h"), None, basis, overtime
    cost: Decimal
    chargeable: Chargeable
    if a.rate_basis == "hourly":
        if a.minimum_hours_per_day is not None and hours < a.minimum_hours_per_day:
            basis.append(f"Minimum {_fmt(a.minimum_hours_per_day)} h a day applies")
            hours = a.minimum_hours_per_day
        normal = _r(hours - overtime) if overtime else hours
        basis.append(f"{_fmt(normal)} h × {rate} an hour")
        chargeable, cost = Chargeable(quantity=hours, unit="h"), _times(a.rate, normal)
        hourly = a.rate
    else:
        days = 1 if hours > 0 else 0
        if not days:
            basis.append("No chargeable time: no day charged")
        elif a.rate_basis == "daily":
            basis.append(f"1 chargeable day × {rate} a day")
        else:
            basis.append(f"1 chargeable day × {rate} a week ÷ 7")
        divisor = 7 if a.rate_basis == "weekly" else 1
        chargeable, cost = Chargeable(quantity=days, unit="day"), _times(a.rate, days, divisor)
        hourly = a.rate / divisor / Decimal(str(t.included_hours_per_day)) if t is not None else a.rate
    if t is not None and overtime:
        on = "working" if t.hours_basis == "working" else "chargeable"
        if t.overtime_rate is not None:
            ot_rate = t.overtime_rate
            how = f"{a.currency} {money(ot_rate, a.currency).amount} an hour"
        else:
            ot_rate = (hourly * Decimal(str(t.multiplier))).quantize(CENT, rounding=ROUND_HALF_UP)
            how = f"{_fmt(t.multiplier or 0)} × the hourly rate ({a.currency} {money(ot_rate, a.currency).amount})"
        basis.append(
            f"Overtime: {_fmt(overtime)} h of {on} time beyond {_fmt(t.included_hours_per_day)} h at {how}"
            f" (terms from {t.effective_from.isoformat()})"
        )
        cost += _times(ot_rate, overtime)
    elif t is not None:
        basis.append(f"No overtime: within {_fmt(t.included_hours_per_day)} h")
    return chargeable, cost, basis, overtime


def entry_view(a: HireAgreement, e: HireTimeEntry, terms: list[HireOvertimeTerms] | None = None) -> HireTimeEntryOut:
    chargeable, cost, basis, overtime = entry_charge(a, e, terms)
    return HireTimeEntryOut(
        id=e.id, date=e.date, meter_start_h=e.meter_start_h, meter_end_h=e.meter_end_h, working_h=e.working_h,
        standby_h=e.standby_h, breakdown_h=e.breakdown_h, note=e.note, recorded_by_name=e.recorded_by_name,
        recorded_at=e.recorded_at, verified_by_name=e.verified_by_name, verified_at=e.verified_at,
        chargeable=chargeable, cost=money(cost, a.currency) if cost is not None else None, basis=basis,
        overtime_h=overtime,
    )  # fmt: skip


def terms_view(a: HireAgreement, t: HireOvertimeTerms) -> HireOvertimeTermsOut:
    return HireOvertimeTermsOut(
        id=t.id, effective_from=t.effective_from, included_hours_per_day=t.included_hours_per_day,
        hours_basis=t.hours_basis, overtime_rate=money(t.overtime_rate, a.currency) if t.overtime_rate else None,
        multiplier=t.multiplier, rounding=t.rounding, note=t.note, recorded_by_name=t.recorded_by_name,
        recorded_at=t.recorded_at,
    )  # fmt: skip


async def overtime_terms(session: AsyncSession, agreement_id: str) -> list[HireOvertimeTerms]:
    rows = await session.execute(
        select(HireOvertimeTerms)
        .where(HireOvertimeTerms.agreement_id == agreement_id)
        .order_by(HireOvertimeTerms.effective_from, HireOvertimeTerms.recorded_at)
    )
    return list(rows.scalars())


def _money_view(m: HireMoney) -> HireMoneyOut:
    return HireMoneyOut(
        id=m.id, reference=m.reference, date=m.date, amount=money(m.amount, m.currency),
        recorded_by_name=m.recorded_by_name, recorded_at=m.recorded_at,
    )  # fmt: skip


async def _entries(session: AsyncSession, agreement_id: str) -> list[HireTimeEntry]:
    rows = await session.execute(
        select(HireTimeEntry).where(HireTimeEntry.agreement_id == agreement_id).order_by(HireTimeEntry.date.desc())
    )
    return list(rows.scalars())


async def _money(session: AsyncSession, agreement_id: str) -> list[HireMoney]:
    rows = await session.execute(
        select(HireMoney).where(HireMoney.agreement_id == agreement_id).order_by(HireMoney.date, HireMoney.recorded_at)
    )
    return list(rows.scalars())


def _totals(
    a: HireAgreement, entries: list[HireTimeEntry], rows: list[HireMoney], terms: list[HireOvertimeTerms]
) -> HireTotals:
    views = [entry_view(a, e, terms) for e in entries]
    verified = [v for v in views if v.verified_at is not None]
    invoiced = sum((m.amount for m in rows if m.kind == "invoice"), Decimal(0))
    paid = sum((m.amount for m in rows if m.kind == "payment"), Decimal(0))
    cost: Money | None = None
    if a.rate_basis != "other":
        cost = money(sum((Decimal(v.cost.amount) for v in verified if v.cost is not None), Decimal(0)), a.currency)
    return HireTotals(
        overtime_h=_r(sum(v.overtime_h or 0 for v in verified)) if terms else None,
        productive_h=_r(sum(v.working_h for v in verified)),
        chargeable=Chargeable(
            quantity=_r(sum(v.chargeable.quantity for v in verified)),
            unit="day" if a.rate_basis in ("daily", "weekly") else "h",
        ),
        cost_incurred=cost,
        unverified_entries=len(views) - len(verified),
        invoiced=money(invoiced, a.currency),
        paid=money(paid, a.currency),
        balance=money(invoiced - paid, a.currency),
    )


async def detail(session: AsyncSession, a: HireAgreement) -> HireAgreementDetail:
    await session.flush()
    entries = await _entries(session, a.id)
    rows = await _money(session, a.id)
    terms = await overtime_terms(session, a.id)
    return HireAgreementDetail(
        overtime_terms=[terms_view(a, t) for t in terms],
        agreement=agreement_view(a),
        entries=[entry_view(a, e, terms) for e in entries],
        invoices=[_money_view(m) for m in rows if m.kind == "invoice"],
        payments=[_money_view(m) for m in rows if m.kind == "payment"],
        totals=_totals(a, entries, rows, terms),
    )


async def _agreement(session: AsyncSession, user: AuthUser, agreement_id: str, *, lock: bool = False) -> HireAgreement:
    row = await session.get(HireAgreement, agreement_id, with_for_update=lock)
    if row is None or row.site_id != user.site_id:
        raise not_found("Hire agreement")
    return row


def _audit(
    session: AsyncSession, user: AuthUser, a: HireAgreement, action: str, now: datetime, app: str | None,
    after: dict[str, object],
) -> None:  # fmt: skip
    record_audit(
        session, at=now, action=f"hire.{action}", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="hire_agreement", target_id=a.id, after=after,
    )  # fmt: skip


async def list_agreements(
    session: AsyncSession, user: AuthUser, params: PageParams, *, equipment_id: str | None
) -> tuple[list[HireAgreementSummary], str | None]:
    statement = select(HireAgreement).where(HireAgreement.site_id == user.site_id)
    if equipment_id is not None:
        statement = statement.where(HireAgreement.equipment_id == equipment_id)
    rows, cursor = await paginate(
        session, statement, sort=HireAgreement.starts_on, id_column=HireAgreement.id, params=params
    )
    rows = sorted(rows, key=lambda a: (a.status != "active", -a.starts_on.toordinal()))
    out = [
        HireAgreementSummary(
            agreement=agreement_view(a),
            totals=_totals(
                a, await _entries(session, a.id), await _money(session, a.id), await overtime_terms(session, a.id)
            ),
        )
        for a in rows
    ]
    return out, cursor


async def get_agreement(session: AsyncSession, user: AuthUser, agreement_id: str) -> HireAgreementDetail:
    return await detail(session, await _agreement(session, user, agreement_id))


def _positive(amount: str, field: str = "amount") -> Decimal:
    value = Decimal(amount)
    if value <= 0:
        raise Problem("VALIDATION_ERROR", "More than 0.", [(field, "More than 0")])
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


async def create_agreement(
    session: AsyncSession, user: AuthUser, body: CreateHireAgreementRequest, *, now: datetime, app: str | None
) -> HireAgreementDetail:
    machine = await session.get(Equipment, body.equipment_id)
    if machine is None or machine.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "Choose a machine.", [("equipment_id", "Unknown machine")])
    active = (
        await session.execute(
            select(HireAgreement).where(HireAgreement.equipment_id == machine.id, HireAgreement.status == "active")
        )
    ).scalar_one_or_none()
    if active is not None:
        raise Problem(
            "VALIDATION_ERROR",
            "That machine is already on hire.",
            [("equipment_id", f"{machine.code} already has an active hire agreement ({active.reference})")],
        )
    if body.ends_on is not None and body.ends_on < body.starts_on:
        raise Problem("VALIDATION_ERROR", "The end is before the start.", [("ends_on", "Cannot be before the start")])
    if body.rate_basis == "other" and not (body.rate_basis_note or "").strip():
        raise Problem(
            "VALIDATION_ERROR", "Say how the rate is applied.", [("rate_basis_note", "Say how the rate is applied")]
        )
    if body.standby_rule == "part_rate" and body.standby_pct is None:
        raise Problem(
            "VALIDATION_ERROR", "Give the part of the rate.", [("standby_pct", "The part of the rate charged, 1–100 %")]
        )
    if body.minimum_hours_per_day is not None and body.rate_basis != "hourly":
        raise Problem(
            "VALIDATION_ERROR", "Only for an hourly rate.", [("minimum_hours_per_day", "Only for an hourly rate")]
        )
    a = HireAgreement(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, equipment_id=machine.id,
        equipment_code=machine.code, supplier=body.supplier, reference=body.reference,
        document=(body.document or "").strip() or None, starts_on=body.starts_on, ends_on=body.ends_on,
        currency=body.currency, rate=_positive(body.rate, "rate"), rate_basis=body.rate_basis,
        rate_basis_note=((body.rate_basis_note or "").strip() or None) if body.rate_basis == "other" else None,
        minimum_hours_per_day=body.minimum_hours_per_day, standby_rule=body.standby_rule,
        standby_pct=body.standby_pct if body.standby_rule == "part_rate" else None,
        breakdown_rule=body.breakdown_rule, overtime_rule=(body.overtime_rule or "").strip() or None,
        fuel_by=body.fuel_by, maintenance_by=body.maintenance_by, opening_meter_h=body.opening_meter_h,
        closing_meter_h=None, status="active", created_by_id=user.id, created_by_name=user.name, created_at=now,
    )  # fmt: skip
    session.add(a)
    _audit(session, user, a, "create", now, app, body.model_dump(mode="json"))
    return await detail(session, a)


async def record_time(
    session: AsyncSession, user: AuthUser, agreement_id: str, body: CreateHireTimeEntryRequest, *, now: datetime,
    app: str | None,
) -> HireAgreementDetail:  # fmt: skip
    a = await _agreement(session, user, agreement_id, lock=True)
    if a.status != "active":
        raise Problem("SEQUENCE_VIOLATION", "This hire agreement has ended.")
    if body.date > local_date(now):
        raise Problem("VALIDATION_ERROR", "That day has not come yet.", [("date", "Cannot be in the future")])
    if body.date < a.starts_on or (a.ends_on is not None and body.date > a.ends_on):
        raise Problem("VALIDATION_ERROR", "Outside the hire period.", [("date", "Outside the agreement's dates")])
    taken = (
        await session.execute(
            select(HireTimeEntry.id).where(HireTimeEntry.agreement_id == a.id, HireTimeEntry.date == body.date)
        )
    ).scalar_one_or_none()
    if taken is not None:
        raise Problem(
            "VALIDATION_ERROR", "That day is already recorded.", [("date", f"{body.date} is already recorded")]
        )
    if body.meter_start_h is not None and body.meter_end_h is not None and body.meter_end_h < body.meter_start_h:
        raise Problem(
            "VALIDATION_ERROR", "The meter went backwards.", [("meter_end_h", "Cannot be less than the start reading")]
        )
    if body.working_h + body.standby_h + body.breakdown_h > 24:
        raise Problem(
            "VALIDATION_ERROR", "More than 24 hours.", [("breakdown_h", "The day's hours add up to more than 24")]
        )
    session.add(
        HireTimeEntry(
            id=new_id(), agreement_id=a.id, date=body.date, meter_start_h=body.meter_start_h,
            meter_end_h=body.meter_end_h, working_h=body.working_h, standby_h=body.standby_h,
            breakdown_h=body.breakdown_h, note=(body.note or "").strip() or None, recorded_by_id=user.id,
            recorded_by_name=user.name, recorded_at=now,
        )
    )  # fmt: skip
    _audit(session, user, a, "time", now, app, body.model_dump(mode="json"))
    return await detail(session, a)


async def verify_time(
    session: AsyncSession, user: AuthUser, agreement_id: str, entry_id: str, *, now: datetime, app: str | None
) -> HireAgreementDetail:
    a = await _agreement(session, user, agreement_id, lock=True)
    entry = await session.get(HireTimeEntry, entry_id, with_for_update=True)
    if entry is None or entry.agreement_id != a.id:
        raise not_found("Time entry")
    # ADD-78: verified chargeable time; the one who recorded never verifies.
    if entry.recorded_by_id == user.id:
        raise Problem("FORBIDDEN", "You recorded it: a different person verifies.")
    if entry.verified_at is not None:
        raise Problem("SEQUENCE_VIOLATION", f"Already verified by {entry.verified_by_name or 'someone'}.")
    entry.verified_by_id = user.id
    entry.verified_by_name = user.name
    entry.verified_at = now
    _audit(session, user, a, "verify", now, app, {"entry_id": entry.id})
    return await detail(session, a)


async def record_money(
    session: AsyncSession, user: AuthUser, agreement_id: str, kind: str, body: RecordHireMoneyRequest, *,
    now: datetime, app: str | None,
) -> HireAgreementDetail:  # fmt: skip
    a = await _agreement(session, user, agreement_id, lock=True)
    if body.date > local_date(now):
        raise Problem("VALIDATION_ERROR", "That day has not come yet.", [("date", "Cannot be in the future")])
    amount = _positive(body.amount)
    if kind == "payment":
        rows = await _money(session, a.id)
        invoiced = sum((m.amount for m in rows if m.kind == "invoice"), Decimal(0))
        paid = sum((m.amount for m in rows if m.kind == "payment"), Decimal(0))
        if paid + amount > invoiced:
            shown = money(invoiced, a.currency)
            raise Problem(
                "VALIDATION_ERROR",
                "More than was invoiced.",
                [("amount", f"Paid would exceed the {shown.currency} {shown.amount} invoiced")],
            )
    session.add(
        HireMoney(
            id=new_id(), agreement_id=a.id, kind=kind, reference=body.reference, date=body.date, amount=amount,
            currency=a.currency, recorded_by_id=user.id, recorded_by_name=user.name, recorded_at=now,
        )
    )  # fmt: skip
    _audit(session, user, a, kind, now, app, body.model_dump(mode="json"))
    return await detail(session, a)


async def end_agreement(
    session: AsyncSession, user: AuthUser, agreement_id: str, body: EndHireAgreementRequest, *, now: datetime,
    app: str | None,
) -> HireAgreementDetail:  # fmt: skip
    a = await _agreement(session, user, agreement_id, lock=True)
    if a.status == "ended":
        raise Problem("SEQUENCE_VIOLATION", "This hire agreement has already ended.")
    entries = await _entries(session, a.id)
    last: dt.date | None = max((e.date for e in entries), default=None)
    if body.ends_on < a.starts_on or (last is not None and body.ends_on < last):
        message = f"Time is recorded up to {last.isoformat()}" if last else "Cannot be before the start"
        raise Problem("VALIDATION_ERROR", "Too early.", [("ends_on", message)])
    if body.closing_meter_h is not None and a.opening_meter_h is not None and body.closing_meter_h < a.opening_meter_h:
        raise Problem(
            "VALIDATION_ERROR",
            "The meter went backwards.",
            [("closing_meter_h", "Cannot be less than the opening reading")],
        )
    a.status = "ended"
    a.ends_on = body.ends_on
    a.closing_meter_h = body.closing_meter_h
    _audit(session, user, a, "end", now, app, body.model_dump(mode="json"))
    return await detail(session, a)


async def add_overtime_terms(
    session: AsyncSession, user: AuthUser, agreement_id: str, body: CreateHireOvertimeTermsRequest, *,
    now: datetime, app: str | None,
) -> HireAgreementDetail:  # fmt: skip
    """additions.md §L: structured overtime terms from a date; earlier terms stay for earlier days."""
    a = await _agreement(session, user, agreement_id, lock=True)
    if a.status != "active":
        raise Problem("SEQUENCE_VIOLATION", "The hire has ended.")
    if body.effective_from < a.starts_on or (a.ends_on is not None and body.effective_from > a.ends_on):
        raise Problem("VALIDATION_ERROR", "Outside the agreement.", [("effective_from", "Within the hire period")])
    if (body.overtime_rate is None) == (body.multiplier is None):
        raise Problem(
            "VALIDATION_ERROR", "Give an overtime rate or a multiplier.",
            [("overtime_rate", "An overtime rate, or a multiplier of the normal rate (one of them)")],
        )  # fmt: skip
    if a.rate_basis == "other":
        raise Problem(
            "VALIDATION_ERROR", "The rate basis is not calculated.", [("effective_from", "Rate basis is other")]
        )
    t = HireOvertimeTerms(
        id=new_id(), agreement_id=a.id, effective_from=body.effective_from,
        included_hours_per_day=body.included_hours_per_day, hours_basis=body.hours_basis,
        overtime_rate=_positive(body.overtime_rate, "overtime_rate") if body.overtime_rate else None,
        multiplier=body.multiplier, rounding=body.rounding, note=(body.note or "").strip() or None,
        recorded_by_name=user.name, recorded_at=now,
    )  # fmt: skip
    session.add(t)
    _audit(session, user, a, "overtime_terms", now, app, body.model_dump(mode="json"))
    return await detail(session, a)
