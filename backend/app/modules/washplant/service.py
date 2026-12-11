"""Wash plant shift targets (ADD-69) and the clean production record (ADD-70).

Mock: packages/mocks/src/wash-plant.ts and handlers/wash-plant.ts (CQ-74). Every figure the
Site manager has not given stays null ("Not configured"); estimates are EstimateValues kept apart
from measured figures (INV-11); concentrate is never gold and the funnel never counts gold twice
(INV-16).
"""

from __future__ import annotations

import datetime as dt
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.modules.estimates.schemas import EstimateValue
from app.modules.identity.models import User
from app.modules.planning.models import OreGrading
from app.modules.production.models import MaterialRecord
from app.modules.shifts.models import Shift
from app.modules.stockpiles.models import Stockpile, TripCount, WashPlantRun
from app.modules.stockpiles.service import carry_capacity
from app.modules.washplant.models import CleanProduction, CleanWeighing, WashPlantSettings, WashPlantTarget
from app.modules.washplant.schemas import (
    CleanProductionDifference,
    CleanProductionHandover,
    CleanProductionOut,
    CleanProductionRunOut,
    CleanProductionTimeRequest,
    CleanWeighingOut,
    CreateCleanProductionRequest,
    ExplainCleanProductionRequest,
    HandOverCleanProductionRequest,
    ObservedFigure,
    PersonRef,
    PileRef,
    RecordCleanWeighingRequest,
    SetWashPlantTargetRequest,
    ShiftBrief,
    UpdateWashPlantSettingsRequest,
    WashPlantDay,
    WashPlantLimit,
    WashPlantLimits,
    WashPlantSettingsOut,
    WashPlantShiftRow,
    WashPlantTargetOut,
)

# Our defaults (additions.md §F); the Site manager confirms or corrects them.
DEFAULT_THROUGHPUT_TPH = 50.0
DEFAULT_RECOVERY_PCT = 85.0
OBSERVED_WINDOW_DAYS = 14
# ADD-70: differences that need an explanation before the handover (our settings, additions.md §F).
RECOVERY_DIFFERENCE_PCT = 15
CLEANING_LOSS_PCT = 5


def _r(value: float, digits: int = 2) -> float:
    """Half-up rounding, as the mock's Math.round."""
    return float(Decimal(str(value)).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))


def _fmt(value: float) -> str:
    rounded = _r(value)
    return str(int(rounded)) if rounded.is_integer() else str(rounded)


def _estimate(kind: str, value: float | None, unit: str, assumptions: list[str]) -> EstimateValue:
    return EstimateValue(
        kind=kind,
        value=None if value is None else _r(value),
        unit=unit,
        assumptions=assumptions,
        available=value is not None,
    )


# --- settings ------------------------------------------------------------------------------------


async def _settings(session: AsyncSession, user: AuthUser) -> WashPlantSettings:
    row = await session.get(WashPlantSettings, user.site_id)
    if row is None:
        # A site that never saved: our defaults, version 0, not yet confirmed.
        row = WashPlantSettings(
            site_id=user.site_id, tenant_id=user.tenant_id, throughput_tph=DEFAULT_THROUGHPUT_TPH,
            loading_capacity_tph=None, planned_stoppage_h=None, recovery_pct=DEFAULT_RECOVERY_PCT, version=0,
            updated_by_name=None, updated_at=None,
        )  # fmt: skip
    return row


def _settings_view(row: WashPlantSettings) -> WashPlantSettingsOut:
    return WashPlantSettingsOut(
        throughput_tph=row.throughput_tph, loading_capacity_tph=row.loading_capacity_tph,
        planned_stoppage_h=row.planned_stoppage_h, recovery_pct=row.recovery_pct, version=row.version,
        updated_by_name=row.updated_by_name, updated_at=row.updated_at,
    )  # fmt: skip


async def get_settings(session: AsyncSession, user: AuthUser) -> WashPlantSettingsOut:
    return _settings_view(await _settings(session, user))


async def update_settings(
    session: AsyncSession, user: AuthUser, body: UpdateWashPlantSettingsRequest, *, now: datetime, app: str | None
) -> WashPlantSettingsOut:
    row = await session.get(WashPlantSettings, user.site_id, with_for_update=True)
    current = row.version if row else 0
    if body.version != current:
        who = row.updated_by_name if row and row.updated_by_name else "another user"
        raise Problem(
            "VERSION_CONFLICT",
            f"Someone changed the wash plant settings since you opened them ({who}). Reload and try again.",
        )
    before = _settings_view(row).model_dump(mode="json") if row else None
    if row is None:
        row = WashPlantSettings(site_id=user.site_id, tenant_id=user.tenant_id, version=0)
        session.add(row)
    row.throughput_tph = body.throughput_tph
    row.loading_capacity_tph = body.loading_capacity_tph
    row.planned_stoppage_h = body.planned_stoppage_h
    row.recovery_pct = body.recovery_pct
    row.version = current + 1
    row.updated_by_name = user.name
    row.updated_at = now
    record_audit(
        session, at=now, action="wash_plant.settings", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="wash_plant_settings", target_id=user.site_id, before=before,
        after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return _settings_view(row)


# --- figures from the plant's own records --------------------------------------------------------


class Grades:
    """Ore gradings near a date, loaded once per request."""

    def __init__(self, gradings: list[OreGrading]) -> None:
        self.gradings = gradings

    def grade_for(self, label: str, day: dt.date) -> tuple[float | None, str]:
        """The latest grading of the label on or before the date, else the earliest after it (±14 days)."""
        window = timedelta(days=OBSERVED_WINDOW_DAYS)
        near = [g for g in self.gradings if g.label == label and day - window <= g.date <= day + window]
        before = sorted((g for g in near if g.date <= day), key=lambda g: (g.date, g.entered_at), reverse=True)
        after = sorted((g for g in near if g.date > day), key=lambda g: g.date)
        g = before[0] if before else (after[0] if after else None)
        if g is None:
            return None, f"No {label} grade ore grading within {OBSERVED_WINDOW_DAYS} days: grade not known"
        grade = _fmt(g.grade_g_per_t)
        return (
            g.grade_g_per_t,
            f"{grade} g/t from the {label} grade grading of {g.work_area_name} on {g.date.isoformat()}",
        )


async def _grades(session: AsyncSession, site_id: str, around: dt.date, *, back: int = 2) -> Grades:
    window = timedelta(days=OBSERVED_WINDOW_DAYS * back)
    rows = await session.execute(
        select(OreGrading).where(
            OreGrading.site_id == site_id,
            OreGrading.date >= around - window,
            OreGrading.date <= around + timedelta(days=OBSERVED_WINDOW_DAYS),
        )
    )
    return Grades(list(rows.scalars()))


async def _window_runs(session: AsyncSession, site_id: str, day: dt.date) -> list[WashPlantRun]:
    rows = await session.execute(
        select(WashPlantRun).where(
            WashPlantRun.site_id == site_id,
            WashPlantRun.date <= day,
            WashPlantRun.date > day - timedelta(days=OBSERVED_WINDOW_DAYS),
        )
    )
    return list(rows.scalars())


def observed_throughput(runs: list[WashPlantRun]) -> ObservedFigure:
    rates = sorted(
        (r.tonnes_fed or 0) / r.hours_run
        for r in runs
        if r.tonnes_fed is not None and r.hours_run is not None and r.hours_run > 0
    )
    if not rates:
        return ObservedFigure(
            value=None,
            runs=0,
            assumptions=[f"No run with tonnes fed and hours run in the last {OBSERVED_WINDOW_DAYS} days"],
        )
    mid = len(rates) // 2
    median = rates[mid] if len(rates) % 2 == 1 else (rates[mid - 1] + rates[mid]) / 2
    return ObservedFigure(
        value=_r(median, 1),
        runs=len(rates),
        assumptions=[
            f"Median of tonnes fed ÷ hours run over {len(rates)} runs in the last {OBSERVED_WINDOW_DAYS} days"
        ],
    )


async def _pile_grades(session: AsyncSession, pile_ids: set[str]) -> dict[str, Stockpile]:
    if not pile_ids:
        return {}
    rows = await session.execute(select(Stockpile).where(Stockpile.id.in_(pile_ids)))
    return {p.id: p for p in rows.scalars()}


def observed_recovery(runs: list[WashPlantRun], piles: dict[str, Stockpile], grades: Grades) -> ObservedFigure:
    gold = in_ore = 0.0
    count = 0
    bases: list[str] = []
    for r in sorted(runs, key=lambda run: (run.date, run.recorded_at)):
        if r.tonnes_fed is None or r.gold_g is None:
            continue
        pile = piles.get(r.source_pile_id)
        grade, basis = grades.grade_for(pile.grade if pile else "low", r.date)
        if not grade:
            continue
        gold += r.gold_g
        in_ore += r.tonnes_fed * grade
        count += 1
        if basis not in bases:
            bases.append(basis)
    if count == 0 or in_ore == 0:
        return ObservedFigure(
            value=None, runs=0, assumptions=["No run with tonnes fed, gold recovered and a known grade"]
        )
    return ObservedFigure(
        value=_r(gold / in_ore * 100, 1),
        runs=count,
        assumptions=[
            f"{_fmt(gold)} g recovered from {_fmt(in_ore)} g in the ore fed over {count} runs",
            "Tonnes fed are taken as processed",
            *bases,
        ],
    )


async def stockpile_available(session: AsyncSession, user: AuthUser, pile_id: str, day: dt.date) -> EstimateValue:
    """ADD-69: ore counted into the pile (trips × that day's carry capacity) less what was fed from it."""
    trips = list(
        (
            await session.execute(
                select(TripCount).where(TripCount.site_id == user.site_id, TripCount.pile_id == pile_id)
            )
        ).scalars()
    )
    undone = {t.reverses_id for t in trips if t.kind == "undo" and t.reverses_id}
    per_day: dict[dt.date, int] = defaultdict(int)
    for t in trips:
        if t.kind != "trip" or t.id in undone:
            continue
        local = local_date(t.tapped_at)
        if local <= day:
            per_day[local] += 1
    counted = 0.0
    unknown = 0
    for local in sorted(per_day):
        capacity = (await carry_capacity(session, user.site_id, local)).avg_t
        if capacity is None:
            unknown += 1
        else:
            counted += per_day[local] * capacity
    fed_rows = await session.execute(
        select(MaterialRecord.quantity, MaterialRecord.reporting_period).where(
            MaterialRecord.site_id == user.site_id,
            MaterialRecord.stage == "plant_fed",
            MaterialRecord.pile_id == pile_id,
        )
    )
    fed = sum(q for q, period in fed_rows if period <= day.isoformat())
    assumptions = [f"{_fmt(counted)} t counted in (trips × the day's tipper load) less {_fmt(fed)} t fed"]
    if unknown:
        assumptions.append(f"{unknown} day(s) of trips without a known tipper load are left out")
    left = counted - fed
    if left < 0:
        assumptions.append("More was fed than counted in: the count is incomplete; survey the pile")
    return _estimate("count_estimate", max(0.0, left), "t", assumptions)


async def _shift(session: AsyncSession, user: AuthUser, shift_id: str) -> Shift:
    shift = await session.get(Shift, shift_id)
    if shift is None or shift.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "No such shift.", [("shift_id", "No such shift")])
    return shift


async def _pile(session: AsyncSession, user: AuthUser, pile_id: str) -> Stockpile:
    pile = await session.get(Stockpile, pile_id)
    if pile is None or pile.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "No such pile.", [("pile_id", "No such pile")])
    return pile


def _pile_ref(pile: Stockpile) -> PileRef:
    return PileRef(id=pile.id, name=pile.name, grade=pile.grade)


async def limits_for(session: AsyncSession, user: AuthUser, shift: Shift, pile: Stockpile | None) -> WashPlantLimits:
    s = await _settings(session, user)
    shift_h = _r((shift.ends_at - shift.starts_at).total_seconds() / 3600)
    operating = max(0.0, _r(shift_h - (s.planned_stoppage_h or 0)))
    if s.planned_stoppage_h is None:
        hours_basis = f"{_fmt(operating)} h (breaks and stoppages not configured: the full shift)"
    else:
        hours_basis = f"{_fmt(operating)} h after {_fmt(s.planned_stoppage_h)} h of breaks and stoppages"
    available = (
        await stockpile_available(session, user, pile.id, shift.date)
        if pile
        else _estimate("count_estimate", None, "t", ["Choose the pile to see what it holds"])
    )
    limits = [
        WashPlantLimit(
            factor="stockpile",
            max_t=available.value,
            configured=pile is not None,
            basis=f"Suitable ore in {pile.name} (estimate)" if pile else "Choose the pile",
        ),
        WashPlantLimit(
            factor="throughput",
            max_t=None if s.throughput_tph is None else _r(s.throughput_tph * operating),
            configured=s.throughput_tph is not None,
            basis="Plant throughput not configured"
            if s.throughput_tph is None
            else f"{_fmt(s.throughput_tph)} t/h × {hours_basis}",
        ),
        WashPlantLimit(
            factor="loading_capacity",
            max_t=None if s.loading_capacity_tph is None else _r(s.loading_capacity_tph * operating),
            configured=s.loading_capacity_tph is not None,
            basis="Loading and feeding capacity not configured"
            if s.loading_capacity_tph is None
            else f"{_fmt(s.loading_capacity_tph)} t/h × {hours_basis}",
        ),
    ]
    known = sorted((lim for lim in limits if lim.max_t is not None), key=lambda lim: lim.max_t or 0)
    binding = known[0] if known else None
    grades = await _grades(session, user.site_id, shift.date)
    runs = await _window_runs(session, user.site_id, shift.date)
    piles = await _pile_grades(session, {r.source_pile_id for r in runs})
    grade, grade_basis = grades.grade_for(pile.grade, shift.date) if pile else (None, "Choose the pile")
    return WashPlantLimits(
        shift_id=shift.id, date=shift.date, pile=_pile_ref(pile) if pile else None, stockpile_available_t=available,
        shift_h=shift_h, planned_stoppage_h=s.planned_stoppage_h, operating_h=operating,
        throughput_tph=s.throughput_tph, observed_tph=observed_throughput(runs),
        loading_capacity_tph=s.loading_capacity_tph, recovery_pct=s.recovery_pct,
        observed_recovery_pct=observed_recovery(runs, piles, grades), pile_grade_g_per_t=grade,
        grade_basis=grade_basis, limits=limits, limiting_factor=binding.factor if binding else None,
        max_processable_t=binding.max_t if binding else None,
    )  # fmt: skip


async def get_limits(session: AsyncSession, user: AuthUser, shift_id: str, pile_id: str | None) -> WashPlantLimits:
    shift = await _shift(session, user, shift_id)
    pile = await _pile(session, user, pile_id) if pile_id else None
    return await limits_for(session, user, shift, pile)


def expected_gold(recovery: float | None, grades: Grades, items: list[tuple[float, str, dt.date]]) -> EstimateValue:
    """processed tonnes × the pile's grade × the recovery assumption (ADD-69): never measured gold."""
    if not items:
        return _estimate("expected", None, "g", ["Nothing planned"])
    if recovery is None:
        return _estimate("expected", None, "g", ["Recovery assumption not configured"])
    total = 0.0
    assumptions: list[str] = []
    for tonnes, label, day in items:
        grade, basis = grades.grade_for(label, day)
        if grade is None:
            return _estimate("expected", None, "g", [basis])
        total += tonnes * grade * (recovery / 100)
        for line in (f"{_fmt(tonnes)} t × {_fmt(grade)} g/t × {_fmt(recovery)} % recovery (assumption)", basis):
            if line not in assumptions:
                assumptions.append(line)
    return _estimate("expected", total, "g", assumptions)


async def _target_view(
    session: AsyncSession, row: WashPlantTarget, recovery: float | None, grades: Grades
) -> WashPlantTargetOut:
    pile = await session.get(Stockpile, row.pile_id)
    ref = PileRef(id=row.pile_id, name=pile.name if pile else row.pile_id, grade=pile.grade if pile else "low")
    return WashPlantTargetOut(
        shift_id=row.shift_id, pile=ref, planned_feed_t=row.planned_feed_t,
        planned_processed_t=row.planned_processed_t, note=row.note,
        limiting_factor=row.limiting_factor,
        max_processable_t=row.max_processable_t,
        expected_gold_g=expected_gold(recovery, grades, [(row.planned_processed_t, ref.grade, row.date)]),
        set_by_name=row.set_by_name, set_at=row.set_at,
    )  # fmt: skip


async def set_target(
    session: AsyncSession,
    user: AuthUser,
    shift_id: str,
    body: SetWashPlantTargetRequest,
    *,
    now: datetime,
    app: str | None,
) -> WashPlantTargetOut:
    shift = await _shift(session, user, shift_id)
    pile = await _pile(session, user, body.pile_id)
    if body.planned_processed_t > body.planned_feed_t:
        raise Problem(
            "VALIDATION_ERROR",
            "Processed cannot be more than fed.",
            [("planned_processed_t", "Cannot be more than the planned feed")],
        )
    limits = await limits_for(session, user, shift, pile)
    note = (body.note or "").strip() or None
    if limits.max_processable_t is not None and body.planned_feed_t > limits.max_processable_t and note is None:
        raise Problem(
            "VALIDATION_ERROR",
            "The target is above the limiting factor.",
            [("note", f"Above the limit ({_fmt(limits.max_processable_t)} t): say why it is possible")],
        )
    row = await session.get(WashPlantTarget, shift.id, with_for_update=True)
    before = (
        {"pile_id": row.pile_id, "planned_feed_t": row.planned_feed_t, "planned_processed_t": row.planned_processed_t}
        if row
        else None
    )
    if row is None:
        row = WashPlantTarget(shift_id=shift.id, tenant_id=user.tenant_id, site_id=user.site_id)
        session.add(row)
    row.date = shift.date
    row.pile_id = pile.id
    row.planned_feed_t = body.planned_feed_t
    row.planned_processed_t = body.planned_processed_t
    row.note = note
    row.limiting_factor = limits.limiting_factor
    row.max_processable_t = limits.max_processable_t
    row.set_by_id = user.id
    row.set_by_name = user.name
    row.set_at = now
    record_audit(
        session, at=now, action="wash_plant.target", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="shift", target_id=shift.id, before=before,
        after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    settings = await _settings(session, user)
    return await _target_view(session, row, settings.recovery_pct, await _grades(session, user.site_id, shift.date))


def _measured(values: list[float], unit: str, what: str) -> EstimateValue:
    if not values:
        return _estimate("measured", None, unit, [f"No {what} recorded"])
    return _estimate("measured", sum(values), unit, [f"{what} records"])


async def day(session: AsyncSession, user: AuthUser, date: dt.date) -> WashPlantDay:
    shifts = list(
        (
            await session.execute(
                select(Shift).where(Shift.site_id == user.site_id, Shift.date == date).order_by(Shift.starts_at)
            )
        ).scalars()
    )
    targets = {
        t.shift_id: t
        for t in (
            await session.execute(select(WashPlantTarget).where(WashPlantTarget.shift_id.in_([s.id for s in shifts])))
        ).scalars()
    }
    settings = await _settings(session, user)
    grades = await _grades(session, user.site_id, date)
    rows: list[WashPlantShiftRow] = []
    for s in shifts:
        target = targets.get(s.id)
        rows.append(
            WashPlantShiftRow(
                shift=ShiftBrief(id=s.id, kind=s.kind, starts_at=s.starts_at, ends_at=s.ends_at),
                target=await _target_view(session, target, settings.recovery_pct, grades) if target else None,
            )
        )
    runs = list(
        (
            await session.execute(
                select(WashPlantRun).where(WashPlantRun.site_id == user.site_id, WashPlantRun.date == date)
            )
        ).scalars()
    )
    records = list(
        (
            await session.execute(
                select(MaterialRecord).where(
                    MaterialRecord.site_id == user.site_id,
                    MaterialRecord.reporting_period == date.isoformat(),
                    MaterialRecord.stage.in_(("processed", "gold_recovered")),
                )
            )
        ).scalars()
    )
    planned = list(targets.values())
    piles = await _pile_grades(session, {t.pile_id for t in planned})
    return WashPlantDay(
        date=date,
        shifts=rows,
        target_feed_t=_r(sum(t.planned_feed_t for t in planned)) if planned else None,
        target_processed_t=_r(sum(t.planned_processed_t for t in planned)) if planned else None,
        actual_fed_t=_measured(
            [r.tonnes_fed for r in runs if r.tonnes_fed is not None], "t", "Wash plant run (tonnes fed)"
        ),
        actual_processed_t=_measured([r.quantity for r in records if r.stage == "processed"], "t", "Processed stage"),
        expected_gold_g=expected_gold(
            settings.recovery_pct,
            grades,
            [(t.planned_processed_t, piles[t.pile_id].grade if t.pile_id in piles else "low", date) for t in planned],
        ),
        measured_gold_g=_measured(
            [r.quantity for r in records if r.stage == "gold_recovered"], "g", "Gold recovered stage"
        ),
    )


# --- clean production (ADD-70) -------------------------------------------------------------------


async def _weighings(session: AsyncSession, record_ids: list[str]) -> dict[str, list[CleanWeighing]]:
    out: dict[str, list[CleanWeighing]] = defaultdict(list)
    if record_ids:
        rows = await session.execute(
            select(CleanWeighing)
            .where(CleanWeighing.clean_production_id.in_(record_ids))
            .order_by(CleanWeighing.weighed_at, CleanWeighing.id)
        )
        for w in rows.scalars():
            out[w.clean_production_id].append(w)
    return out


def latest(weighings: list[CleanWeighing], kind: str) -> CleanWeighing | None:
    mine = sorted((w for w in weighings if w.kind == kind), key=lambda w: w.weighed_at, reverse=True)
    return mine[0] if mine else None


def differences(expected: EstimateValue, weighings: list[CleanWeighing]) -> list[CleanProductionDifference]:
    out: list[CleanProductionDifference] = []
    recovered = latest(weighings, "gold_recovered")
    cleaned = latest(weighings, "cleaned_gold")
    if recovered and expected.value is not None and expected.value > 0:
        off = (recovered.quantity - expected.value) / expected.value * 100
        if abs(off) > RECOVERY_DIFFERENCE_PCT:
            where = "below" if off < 0 else "above"
            out.append(
                CleanProductionDifference(
                    kind="recovered_vs_expected",
                    message=f"Recovered {_fmt(recovered.quantity)} g is {_fmt(abs(off))} % {where} the expected "
                    f"{_fmt(expected.value)} g (more than {RECOVERY_DIFFERENCE_PCT} %)",
                )
            )
    if recovered and cleaned and recovered.quantity > 0:
        loss = (recovered.quantity - cleaned.quantity) / recovered.quantity * 100
        if loss > CLEANING_LOSS_PCT:
            out.append(
                CleanProductionDifference(
                    kind="cleaned_vs_recovered",
                    message=f"Cleaned {_fmt(cleaned.quantity)} g is {_fmt(loss)} % less than the "
                    f"{_fmt(recovered.quantity)} g recovered (more than {CLEANING_LOSS_PCT} %)",
                )
            )
        if cleaned.quantity > recovered.quantity:
            out.append(
                CleanProductionDifference(
                    kind="cleaned_vs_recovered",
                    message=f"Cleaned {_fmt(cleaned.quantity)} g is more than the "
                    f"{_fmt(recovered.quantity)} g recovered",
                )
            )
    return out


def status_of(row: CleanProduction) -> str:
    if row.handed_at is not None:
        return "handed_over"
    if row.finished_at is not None:
        return "finished"
    if row.started_at is not None:
        return "in_progress"
    return "planned"


async def _runs(session: AsyncSession, run_ids: list[str]) -> list[WashPlantRun]:
    if not run_ids:
        return []
    rows = {
        r.id: r for r in (await session.execute(select(WashPlantRun).where(WashPlantRun.id.in_(run_ids)))).scalars()
    }
    return [rows[i] for i in run_ids if i in rows]


async def _expected_of(
    session: AsyncSession, user: AuthUser, row: CleanProduction
) -> tuple[EstimateValue, list[WashPlantRun], dict[str, Stockpile]]:
    runs = await _runs(session, list(row.run_ids))
    piles = await _pile_grades(session, {r.source_pile_id for r in runs})
    settings = await _settings(session, user)
    grades = await _grades(session, user.site_id, row.planned_date)
    expected = expected_gold(
        settings.recovery_pct,
        grades,
        [
            (r.tonnes_fed, piles[r.source_pile_id].grade if r.source_pile_id in piles else "low", r.date)
            for r in runs
            if r.tonnes_fed is not None
        ],
    )
    return expected, runs, piles


def _weighing_view(w: CleanWeighing) -> CleanWeighingOut:
    return CleanWeighingOut(
        id=w.id, kind=w.kind, quantity=w.quantity, unit=w.unit, method=w.method, place=w.place,
        evidence=w.evidence, weighed_by_name=w.weighed_by_name, weighed_at=w.weighed_at,
        verified_by_name=w.verified_by_name, verified_at=w.verified_at,
    )  # fmt: skip


async def clean_view(
    session: AsyncSession, user: AuthUser, row: CleanProduction, weighings: list[CleanWeighing]
) -> CleanProductionOut:
    expected, runs, piles = await _expected_of(session, user, row)
    handover = (
        CleanProductionHandover(
            released_by_name=row.released_by_name or "",
            received_by=PersonRef(id=row.received_by_id or "", name=row.received_by_name or ""),
            handed_at=row.handed_at,
            destination=row.destination or "",
        )
        if row.handed_at is not None
        else None
    )
    return CleanProductionOut(
        id=row.id,
        status=status_of(row),
        planned_date=row.planned_date,
        planned_start_at=row.planned_start_at,
        people=[PersonRef.model_validate(p) for p in row.people],
        runs=[
            CleanProductionRunOut(
                id=r.id,
                date=r.date,
                pile=_pile_ref(piles[r.source_pile_id])
                if r.source_pile_id in piles
                else PileRef(id=r.source_pile_id, name=r.source_pile_id, grade="low"),
                tonnes_fed=r.tonnes_fed,
                gold_g=r.gold_g,
            )
            for r in runs
        ],
        source_material=row.source_material,
        expected_gold_g=expected.model_copy(
            update={"assumptions": [*expected.assumptions, "Tonnes fed are taken as processed"]}
        ),
        started_at=row.started_at,
        finished_at=row.finished_at,
        interruptions=row.interruptions,
        weighings=[_weighing_view(w) for w in weighings],
        handover=handover,
        differences=differences(expected, weighings),
        explanation=row.explanation,
        planned_by_name=row.planned_by_name,
        created_at=row.created_at,
    )


async def _record(session: AsyncSession, user: AuthUser, record_id: str, *, lock: bool = False) -> CleanProduction:
    row = await session.get(CleanProduction, record_id, with_for_update=lock)
    if row is None or row.site_id != user.site_id:
        raise not_found("Clean production record")
    return row


async def _view(session: AsyncSession, user: AuthUser, row: CleanProduction) -> CleanProductionOut:
    await session.flush()
    return await clean_view(session, user, row, (await _weighings(session, [row.id]))[row.id])


async def list_clean(
    session: AsyncSession, user: AuthUser, params: PageParams, *, date_from: dt.date | None, date_to: dt.date | None
) -> tuple[list[CleanProductionOut], str | None]:
    statement = select(CleanProduction).where(CleanProduction.site_id == user.site_id)
    if date_from is not None:
        statement = statement.where(CleanProduction.planned_date >= date_from)
    if date_to is not None:
        statement = statement.where(CleanProduction.planned_date <= date_to)
    rows, cursor = await paginate(
        session, statement, sort=CleanProduction.planned_start_at, id_column=CleanProduction.id, params=params
    )
    weighings = await _weighings(session, [r.id for r in rows])
    return [await clean_view(session, user, r, weighings[r.id]) for r in rows], cursor


async def get_clean(session: AsyncSession, user: AuthUser, record_id: str) -> CleanProductionOut:
    return await _view(session, user, await _record(session, user, record_id))


def _audit(
    session: AsyncSession,
    user: AuthUser,
    row: CleanProduction,
    action: str,
    now: datetime,
    app: str | None,
    after: dict[str, object],
) -> None:
    record_audit(
        session, at=now, action=f"clean_production.{action}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="clean_production", target_id=row.id, after=after,
    )  # fmt: skip


async def create_clean(
    session: AsyncSession, user: AuthUser, body: CreateCleanProductionRequest, *, now: datetime, app: str | None
) -> CleanProductionOut:
    runs = {r.id for r in await _runs(session, body.run_ids) if r.site_id == user.site_id}
    for i, run_id in enumerate(body.run_ids):
        if run_id not in runs:
            raise Problem("VALIDATION_ERROR", "No such wash plant run.", [(f"run_ids[{i}]", "No such run")])
    people: list[dict[str, str]] = []
    for i, person_id in enumerate(body.people_ids):
        person = await session.get(User, person_id)
        if person is None or person.site_id != user.site_id or person.deleted_at is not None:
            raise Problem("VALIDATION_ERROR", "No such person.", [(f"people_ids[{i}]", "No such person")])
        people.append({"id": person.id, "name": person.name})
    row = CleanProduction(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, planned_date=body.planned_date,
        planned_start_at=body.planned_start_at, people=people, run_ids=list(dict.fromkeys(body.run_ids)),
        source_material=(body.source_material or "").strip() or None, planned_by_id=user.id,
        planned_by_name=user.name, created_at=now,
    )  # fmt: skip
    session.add(row)
    _audit(session, user, row, "plan", now, app, {"planned_date": body.planned_date.isoformat(), "runs": body.run_ids})
    return await _view(session, user, row)


def _not_in_future(at: datetime, now: datetime) -> None:
    if at > now + timedelta(minutes=5):
        raise Problem("VALIDATION_ERROR", "That time is in the future.", [("occurred_at", "Cannot be in the future")])


async def start_clean(
    session: AsyncSession, user: AuthUser, record_id: str, body: CleanProductionTimeRequest, *, now: datetime,
    app: str | None,
) -> CleanProductionOut:  # fmt: skip
    row = await _record(session, user, record_id, lock=True)
    if status_of(row) != "planned":
        raise Problem("SEQUENCE_VIOLATION", "It has already started.", [("occurred_at", "Already started")])
    _not_in_future(body.occurred_at, now)
    row.started_at = body.occurred_at
    _audit(session, user, row, "start", now, app, {"started_at": body.occurred_at.isoformat()})
    return await _view(session, user, row)


async def finish_clean(
    session: AsyncSession, user: AuthUser, record_id: str, body: CleanProductionTimeRequest, *, now: datetime,
    app: str | None,
) -> CleanProductionOut:  # fmt: skip
    row = await _record(session, user, record_id, lock=True)
    if status_of(row) != "in_progress":
        raise Problem("SEQUENCE_VIOLATION", "Start it before finishing.", [("occurred_at", "Not in progress")])
    _not_in_future(body.occurred_at, now)
    if row.started_at is not None and body.occurred_at < row.started_at:
        raise Problem(
            "SEQUENCE_VIOLATION", "The finish is before the start.", [("occurred_at", "Cannot be before the start")]
        )
    row.finished_at = body.occurred_at
    row.interruptions = (body.interruptions or "").strip() or None
    _audit(session, user, row, "finish", now, app, {"finished_at": body.occurred_at.isoformat()})
    return await _view(session, user, row)


async def record_weighing(
    session: AsyncSession, user: AuthUser, record_id: str, body: RecordCleanWeighingRequest, *, now: datetime,
    app: str | None,
) -> CleanProductionOut:  # fmt: skip
    row = await _record(session, user, record_id, lock=True)
    status = status_of(row)
    if status in ("planned", "handed_over"):
        detail = "Start it before weighing." if status == "planned" else "It was handed over: nothing more is weighed."
        raise Problem("SEQUENCE_VIOLATION", detail, [("kind", "Not now")])
    place = (body.place or "").strip() or None
    if body.kind == "concentrate" and place is None:
        raise Problem(
            "VALIDATION_ERROR", "Say where it was weighed.", [("place", "Say where the concentrate was weighed")]
        )
    session.add(
        CleanWeighing(
            id=new_id(), clean_production_id=row.id, kind=body.kind, quantity=body.quantity,
            unit="kg" if body.kind == "concentrate" else "g", method=body.method, place=place,
            evidence=(body.evidence or "").strip() or None, weighed_by_id=user.id, weighed_by_name=user.name,
            weighed_at=now,
        )
    )  # fmt: skip
    _audit(session, user, row, "weigh", now, app, {"kind": body.kind, "quantity": body.quantity})
    return await _view(session, user, row)


async def verify_weighing(
    session: AsyncSession, user: AuthUser, record_id: str, weighing_id: str, *, now: datetime, app: str | None
) -> CleanProductionOut:
    row = await _record(session, user, record_id, lock=True)
    weighing = await session.get(CleanWeighing, weighing_id, with_for_update=True)
    if weighing is None or weighing.clean_production_id != row.id:
        raise not_found("Weighing")
    if weighing.weighed_by_id == user.id:
        raise Problem("FORBIDDEN", "You weighed it: a different person verifies.")
    if weighing.verified_at is not None:
        raise Problem("SEQUENCE_VIOLATION", "Already verified.")
    weighing.verified_by_id = user.id
    weighing.verified_by_name = user.name
    weighing.verified_at = now
    # INV-16: verified gold feeds the gold_recovered stage only when the linked runs carry no gold of
    # their own, so the funnel never counts it twice.
    runs = await _runs(session, list(row.run_ids))
    if weighing.kind == "gold_recovered" and runs and all(r.gold_g is None for r in runs):
        session.add(
            MaterialRecord(
                id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, stage="gold_recovered",
                quantity=weighing.quantity, unit="g",
                method=f"Clean production: {weighing.method}, verified by {user.name}", confirmed_by_id=user.id,
                confirmed_by_name=user.name, occurred_at=now, reporting_period=row.planned_date.isoformat(),
                created_at=now,
            )
        )  # fmt: skip
    _audit(session, user, row, "verify", now, app, {"weighing_id": weighing.id, "kind": weighing.kind})
    return await _view(session, user, row)


async def explain(
    session: AsyncSession, user: AuthUser, record_id: str, body: ExplainCleanProductionRequest, *, now: datetime,
    app: str | None,
) -> CleanProductionOut:  # fmt: skip
    row = await _record(session, user, record_id, lock=True)
    if row.handed_at is not None:
        raise Problem("SEQUENCE_VIOLATION", "It was handed over already.")
    expected, _, _ = await _expected_of(session, user, row)
    if not differences(expected, (await _weighings(session, [row.id]))[row.id]):
        raise Problem("SEQUENCE_VIOLATION", "There is no difference to explain.")
    row.explanation = body.explanation
    _audit(session, user, row, "explain", now, app, {"explanation": body.explanation})
    return await _view(session, user, row)


async def hand_over(
    session: AsyncSession, user: AuthUser, record_id: str, body: HandOverCleanProductionRequest, *, now: datetime,
    app: str | None,
) -> CleanProductionOut:  # fmt: skip
    row = await _record(session, user, record_id, lock=True)
    if status_of(row) != "finished":
        raise Problem(
            "SEQUENCE_VIOLATION", "Already handed over." if row.handed_at else "Finish it before the handover."
        )
    weighings = (await _weighings(session, [row.id]))[row.id]
    for kind, label in (("gold_recovered", "gold recovered"), ("cleaned_gold", "cleaned gold")):
        w = latest(weighings, kind)
        if w is None or w.verified_at is None:
            raise Problem("SEQUENCE_VIOLATION", f"The {label} weighing must be recorded and verified first.")
    expected, _, _ = await _expected_of(session, user, row)
    if differences(expected, weighings) and not row.explanation:
        raise Problem("SEQUENCE_VIOLATION", "Explain the difference before the handover.")
    receiver = await session.get(User, body.received_by_id)
    if receiver is None or receiver.site_id != user.site_id or receiver.deleted_at is not None:
        raise Problem("VALIDATION_ERROR", "No such person.", [("received_by_id", "No such person")])
    if receiver.id == user.id:
        raise Problem("VALIDATION_ERROR", "A different person receives it.", [("received_by_id", "Not yourself")])
    _not_in_future(body.occurred_at, now)
    if row.finished_at is not None and body.occurred_at < row.finished_at:
        raise Problem(
            "SEQUENCE_VIOLATION", "The handover is before the finish.", [("occurred_at", "Cannot be before the finish")]
        )
    row.released_by_id = user.id
    row.released_by_name = user.name
    row.received_by_id = receiver.id
    row.received_by_name = receiver.name
    row.handed_at = body.occurred_at
    row.destination = body.destination
    _audit(session, user, row, "handover", now, app, {"received_by": receiver.name, "destination": body.destination})
    return await _view(session, user, row)
