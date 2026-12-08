"""Stockpiles, the gate guard's trip counts and the wash plant (addons-4.md Phase 5).

Mock: packages/mocks/src/stockpiles.ts and handlers/stockpiles.ts. ADD-46 a pile's tonnes are an
estimate = net trips × the average designed load of the tippers released that day (ADD-50), shown
beside any measured survey (INV-11). ADD-49 a tap or an undo comes from the guard's offline outbox
(INV-22): client_id makes a resend harmless. ADD-47 a wash plant entry; fed and gold are also their
own stage records (INV-16). ADD-53 actual t/L = stockpile tonnes ÷ fuel issued that day.
"""

from __future__ import annotations

import datetime as dt
from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date, local_day_bounds
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.modules.deployments.models import Deployment, DeploymentSupport
from app.modules.equipment.models import Equipment
from app.modules.estimates.schemas import EstimateValue
from app.modules.fuel.models import FuelMovement
from app.modules.production.models import MaterialRecord
from app.modules.site.service import settings_row
from app.modules.stockpiles.models import Stockpile, TripCount, WashPlantRun
from app.modules.stockpiles.schemas import (
    ActualTonnesPerLitre,
    CarryCapacity,
    CreateStockpileRequest,
    CreateTripCountRequest,
    CreateWashPlantRunRequest,
    PileGrade,
    StockpileDay,
    StockpileOut,
    StockpileSummary,
    StockpileTotals,
    TipperLoad,
    TopFuel,
    TripCountOut,
    WashPlantRunOut,
)

# ADD-53: a day this far below the baseline is flagged.
BELOW_BASELINE_MARGIN = 0.1


def _round(value: float) -> float:
    return round(value, 2)


def _estimate(kind: str, value: float | None, unit: str, assumptions: list[str]) -> EstimateValue:
    return EstimateValue(
        kind=kind,
        value=None if value is None else _round(value),
        unit=unit,
        assumptions=assumptions,
        available=value is not None,
    )


def pile_view(pile: Stockpile) -> StockpileOut:
    return StockpileOut(
        id=pile.id, name=pile.name, grade=pile.grade, active=pile.active,
        created_by_name=pile.created_by_name, created_at=pile.created_at,
    )  # fmt: skip


async def _pile(session: AsyncSession, user: AuthUser, pile_id: str, field: str = "pile_id") -> Stockpile:
    pile = await session.get(Stockpile, pile_id)
    if pile is None or pile.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "No such pile.", [(field, "No such pile")])
    return pile


# --- piles ---------------------------------------------------------------------------------------


async def list_piles(
    session: AsyncSession, user: AuthUser, params: PageParams, *, active: bool | None
) -> tuple[list[StockpileOut], str | None]:
    statement = select(Stockpile).where(Stockpile.site_id == user.site_id)
    if active is not None:
        statement = statement.where(Stockpile.active.is_(active))
    rows, cursor = await paginate(
        session, statement, sort=Stockpile.name, id_column=Stockpile.id, params=params, descending=False
    )
    return [pile_view(p) for p in rows], cursor


async def create_pile(
    session: AsyncSession, user: AuthUser, body: CreateStockpileRequest, *, now: datetime, app: str | None
) -> StockpileOut:
    active = (
        await session.execute(select(Stockpile).where(Stockpile.site_id == user.site_id, Stockpile.active.is_(True)))
    ).scalars()
    taken = next((p for p in active if p.name.lower() == body.name.lower()), None)
    if taken is not None:
        raise Problem("VALIDATION_ERROR", "That name is taken.", [("name", f"{taken.name} is already an active pile")])
    pile = Stockpile(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, name=body.name, grade=body.grade, active=True,
        created_by_id=user.id, created_by_name=user.name, created_at=now,
    )  # fmt: skip
    session.add(pile)
    record_audit(
        session, at=now, action="stockpile.open", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="stockpile", target_id=pile.id, after={"name": body.name, "grade": body.grade},
    )  # fmt: skip
    await session.flush()
    return pile_view(pile)


async def archive_pile(
    session: AsyncSession, user: AuthUser, pile_id: str, *, now: datetime, app: str | None
) -> StockpileOut:
    pile = await session.get(Stockpile, pile_id, with_for_update=True)
    if pile is None or pile.site_id != user.site_id:
        raise not_found("Stockpile")
    if not pile.active:
        raise Problem("SEQUENCE_VIOLATION", "This pile is already archived.")
    pile.active = False
    record_audit(
        session, at=now, action="stockpile.archive", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="stockpile", target_id=pile.id,
    )  # fmt: skip
    await session.flush()
    return pile_view(pile)


# --- trip counts (ADD-49) ------------------------------------------------------------------------


async def _undone_ids(session: AsyncSession, trip_ids: list[str]) -> set[str]:
    if not trip_ids:
        return set()
    rows = await session.execute(select(TripCount.reverses_id).where(TripCount.reverses_id.in_(trip_ids)))
    return {r for (r,) in rows if r is not None}


def trip_view(trip: TripCount, undone: bool) -> TripCountOut:
    return TripCountOut(
        id=trip.id, client_id=trip.client_id, pile_id=trip.pile_id, kind=trip.kind,
        reverses_id=trip.reverses_id, tapped_at=trip.tapped_at, recorded_at=trip.recorded_at,
        counted_by_name=trip.counted_by_name, undone=undone,
    )  # fmt: skip


async def create_trip(
    session: AsyncSession, user: AuthUser, body: CreateTripCountRequest, *, now: datetime, app: str | None
) -> TripCountOut:
    existing = (
        await session.execute(select(TripCount).where(TripCount.client_id == body.client_id))
    ).scalar_one_or_none()
    if existing is not None:
        # An outbox resend of a tap already counted: answer with it (INV-09, INV-22).
        return trip_view(existing, bool(await _undone_ids(session, [existing.id])))
    pile = await _pile(session, user, body.pile_id)
    if body.tapped_at > now + timedelta(minutes=5):
        raise Problem("VALIDATION_ERROR", "That time is in the future.", [("tapped_at", "Cannot be in the future")])
    if local_date(body.tapped_at) < local_date(now) - timedelta(days=2):
        raise Problem("VALIDATION_ERROR", "Too old to count.", [("tapped_at", "More than 2 days ago")])
    reverses: TripCount | None = None
    if body.kind == "trip":
        if not pile.active:
            raise Problem(
                "SEQUENCE_VIOLATION",
                f"{pile.name} is archived: it takes no more trips.",
                [("pile_id", "Archived pile")],
            )
    else:
        if not body.reverses_client_id:
            raise Problem("VALIDATION_ERROR", "Say which trip is undone.", [("reverses_client_id", "Required")])
        reverses = (
            await session.execute(
                select(TripCount)
                .where(TripCount.client_id == body.reverses_client_id, TripCount.kind == "trip")
                .with_for_update()
            )
        ).scalar_one_or_none()
        if reverses is None or reverses.counted_by_id != user.id or reverses.pile_id != pile.id:
            raise Problem(
                "SEQUENCE_VIOLATION",
                "That trip is not one of yours on this pile.",
                [("reverses_client_id", "No such trip")],
            )
        if await _undone_ids(session, [reverses.id]):
            raise Problem(
                "SEQUENCE_VIOLATION", "That trip was already undone.", [("reverses_client_id", "Already undone")]
            )
    trip = TripCount(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, client_id=body.client_id, pile_id=pile.id,
        kind=body.kind, reverses_id=reverses.id if reverses else None, tapped_at=body.tapped_at, recorded_at=now,
        counted_by_id=user.id, counted_by_name=user.name,
    )  # fmt: skip
    session.add(trip)
    record_audit(
        session, at=now, action=f"trip_count.{body.kind}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="stockpile", target_id=pile.id,
        after={"client_id": body.client_id, "tapped_at": body.tapped_at.isoformat()},
    )  # fmt: skip
    await session.flush()
    return trip_view(trip, False)


async def list_trips(
    session: AsyncSession, user: AuthUser, params: PageParams, *, day: dt.date | None, pile_id: str | None
) -> tuple[list[TripCountOut], str | None]:
    statement = select(TripCount).where(TripCount.site_id == user.site_id)
    # A guard sees their own taps; managers see everyone's.
    if not user.has("production.view", "shift.plan"):
        statement = statement.where(TripCount.counted_by_id == user.id)
    if day is not None:
        start, end = local_day_bounds(day)
        statement = statement.where(TripCount.tapped_at >= start, TripCount.tapped_at < end)
    if pile_id is not None:
        statement = statement.where(TripCount.pile_id == pile_id)
    rows, cursor = await paginate(session, statement, sort=TripCount.tapped_at, id_column=TripCount.id, params=params)
    undone = await _undone_ids(session, [t.id for t in rows])
    return [trip_view(t, t.id in undone) for t in rows], cursor


# --- the day's piles (ADD-46, ADD-50) -------------------------------------------------------------


async def carry_capacity(session: AsyncSession, site_id: str, day: dt.date) -> CarryCapacity:
    """The tippers released that day and their designed load, averaged over those known."""
    start, end = local_day_bounds(day)
    rows = (
        await session.execute(
            select(Equipment)
            .join(DeploymentSupport, DeploymentSupport.equipment_id == Equipment.id)
            .join(Deployment, Deployment.id == DeploymentSupport.deployment_id)
            .where(
                Deployment.site_id == site_id,
                Deployment.status != "cancelled",
                Deployment.planned_start_at >= start,
                Deployment.planned_start_at < end,
                Equipment.category == "tipper",
            )
        )
    ).scalars()
    tippers = sorted({t.id: t for t in rows}.values(), key=lambda t: t.code)
    known = [t for t in tippers if t.designed_capacity_t]
    avg = _round(sum(t.designed_capacity_t or 0 for t in known) / len(known)) if known else None
    if not tippers:
        assumptions = ["No tipper released this day: no carry capacity to estimate with"]
    else:
        loads = ", ".join(f"{t.code} {_fmt(t.designed_capacity_t)} t" for t in tippers)
        assumptions = [f"Tippers released this day: {loads}"]
        if avg is not None:
            assumptions.append(f"Average designed load {_fmt(avg)} t; tippers are filled, so one trip ≈ {_fmt(avg)} t")
        if len(known) < len(tippers):
            assumptions.append("A tipper has no designed capacity in the register: it is left out")
    return CarryCapacity(
        avg_t=avg,
        tippers=[TipperLoad(code=t.code, designed_capacity_t=t.designed_capacity_t) for t in tippers],
        assumptions=assumptions,
    )


def _fmt(value: float | None) -> str:
    if value is None:
        return "?"
    return str(int(value)) if float(value).is_integer() else str(_round(value))


async def summary(session: AsyncSession, user: AuthUser, day: dt.date) -> StockpileSummary:
    capacity = await carry_capacity(session, user.site_id, day)
    start, end = local_day_bounds(day)
    trips = list(
        (
            await session.execute(
                select(TripCount).where(
                    TripCount.site_id == user.site_id, TripCount.tapped_at >= start, TripCount.tapped_at < end
                )
            )
        ).scalars()
    )
    undone = await _undone_ids(session, [t.id for t in trips if t.kind == "trip"])
    net: dict[str, list[TripCount]] = defaultdict(list)
    for t in trips:
        if t.kind == "trip" and t.id not in undone:
            net[t.pile_id].append(t)
    records = list(
        (
            await session.execute(
                select(MaterialRecord).where(
                    MaterialRecord.site_id == user.site_id,
                    MaterialRecord.reporting_period == day.isoformat(),
                    MaterialRecord.stage.in_(("stockpiled", "plant_fed")),
                )
            )
        ).scalars()
    )
    piles = list(
        (
            await session.execute(select(Stockpile).where(Stockpile.site_id == user.site_id).order_by(Stockpile.name))
        ).scalars()
    )
    days: list[StockpileDay] = []
    for pile in piles:
        mine = net.get(pile.id, [])
        if not pile.active and not mine:
            continue
        count = len(mine)
        surveyed = [r.quantity for r in records if r.stage == "stockpiled" and r.pile_id == pile.id]
        fed = [r.quantity for r in records if r.stage == "plant_fed" and r.pile_id == pile.id]
        days.append(
            StockpileDay(
                pile=pile_view(pile),
                trips=count,
                last_trip_at=max((t.tapped_at for t in mine), default=None),
                estimated_t=_estimate(
                    "count_estimate",
                    None if capacity.avg_t is None else count * capacity.avg_t,
                    "t",
                    [f"{count} trips counted by the gate guard", *capacity.assumptions],
                ),
                measured_t=_estimate(
                    "measured",
                    sum(surveyed) if surveyed else None,
                    "t",
                    ["Stockpiled records (survey or weighbridge)"] if surveyed else ["No survey of this pile recorded"],
                ),
                fed_t=_round(sum(fed)) if fed else None,
            )
        )
    total = sum(d.trips for d in days)
    surveyed_all = [r.quantity for r in records if r.stage == "stockpiled"]
    return StockpileSummary(
        date=day,
        carry_capacity=capacity,
        piles=days,
        totals=StockpileTotals(
            trips=total,
            estimated_t=_estimate(
                "count_estimate",
                None if capacity.avg_t is None else total * capacity.avg_t,
                "t",
                [f"{total} trips × {_fmt(capacity.avg_t)} t", *capacity.assumptions],
            ),
            measured_t=_estimate(
                "measured",
                sum(surveyed_all) if surveyed_all else None,
                "t",
                ["Stockpiled records (survey or weighbridge)"] if surveyed_all else ["No survey recorded"],
            ),
        ),
    )


async def actual_tonnes_per_litre(session: AsyncSession, user: AuthUser, day: dt.date) -> ActualTonnesPerLitre:
    """ADD-53: the stockpile estimate ÷ the fuel issued that day, against the site baseline."""
    day_summary = await summary(session, user, day)
    start, end = local_day_bounds(day)
    issues = (
        await session.execute(
            select(FuelMovement).where(
                FuelMovement.site_id == user.site_id,
                FuelMovement.kind == "issue",
                FuelMovement.occurred_at >= start,
                FuelMovement.occurred_at < end,
            )
        )
    ).scalars()
    by_machine: dict[str, float] = defaultdict(float)
    for m in issues:
        if m.equipment_code:
            by_machine[m.equipment_code] += abs(m.litres)
    fuel = _round(sum(by_machine.values()))
    tonnes = day_summary.totals.estimated_t.value
    tpl = _round(tonnes / fuel) if tonnes is not None and fuel > 0 else None
    baseline = (await settings_row(session, user.site_id, user.tenant_id)).baseline_t_per_l
    return ActualTonnesPerLitre(
        stockpile_t=day_summary.totals.estimated_t,
        fuel_issued_l=fuel,
        actual_t_per_l=tpl,
        below_baseline=tpl is not None and baseline is not None and tpl < baseline * (1 - BELOW_BASELINE_MARGIN),
        top_fuel=[
            TopFuel(equipment_code=code, litres=_round(litres))
            for code, litres in sorted(by_machine.items(), key=lambda kv: (-kv[1], kv[0]))[:3]
        ],
    )


# --- the wash plant (ADD-47) ---------------------------------------------------------------------


async def run_view(session: AsyncSession, run: WashPlantRun) -> WashPlantRunOut:
    pile = await session.get(Stockpile, run.source_pile_id)
    return WashPlantRunOut(
        id=run.id, date=run.date,
        source_pile=PileGrade(
            id=run.source_pile_id, name=pile.name if pile else run.source_pile_id,
            grade=pile.grade if pile else "low",
        ),
        tonnes_fed=run.tonnes_fed, hours_run=run.hours_run, gold_g=run.gold_g, missing_reason=run.missing_reason,
        note=run.note, recorded_by_name=run.recorded_by_name, recorded_at=run.recorded_at,
    )  # fmt: skip


async def list_runs(
    session: AsyncSession, user: AuthUser, params: PageParams, *, date_from: dt.date | None, date_to: dt.date | None
) -> tuple[list[WashPlantRunOut], str | None]:
    statement = select(WashPlantRun).where(WashPlantRun.site_id == user.site_id)
    if date_from is not None:
        statement = statement.where(WashPlantRun.date >= date_from)
    if date_to is not None:
        statement = statement.where(WashPlantRun.date <= date_to)
    rows, cursor = await paginate(
        session, statement, sort=WashPlantRun.recorded_at, id_column=WashPlantRun.id, params=params
    )
    return [await run_view(session, r) for r in rows], cursor


async def create_run(
    session: AsyncSession, user: AuthUser, body: CreateWashPlantRunRequest, *, now: datetime, app: str | None
) -> WashPlantRunOut:
    pile = await _pile(session, user, body.source_pile_id, "source_pile_id")
    if body.date > local_date(now):
        raise Problem("VALIDATION_ERROR", "That day has not come yet.", [("date", "Cannot be in the future")])
    missing = body.tonnes_fed is None or body.hours_run is None or body.gold_g is None
    reason = (body.missing_reason or "").strip() or None
    if missing and reason is None:
        raise Problem(
            "MEASUREMENT_REQUIRED_OR_REASON",
            "Say why a value was not measured.",
            [("missing_reason", "Say why a value was not measured")],
        )
    run = WashPlantRun(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, date=body.date, source_pile_id=pile.id,
        tonnes_fed=body.tonnes_fed, hours_run=body.hours_run, gold_g=body.gold_g,
        missing_reason=reason if missing else None, note=(body.note or "").strip() or None,
        recorded_by_id=user.id, recorded_by_name=user.name, recorded_at=now,
    )  # fmt: skip
    session.add(run)
    await session.flush()
    # INV-16: fed and gold stay their own stage records, linked to this entry.
    for stage, quantity, unit in (("plant_fed", body.tonnes_fed, "t"), ("gold_recovered", body.gold_g, "g")):
        if quantity is None:
            continue
        session.add(
            MaterialRecord(
                id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, stage=stage, quantity=quantity, unit=unit,
                method="Wash plant log", to_section="Wash plant", confirmed_by_id=user.id, confirmed_by_name=user.name,
                occurred_at=now, reporting_period=body.date.isoformat(), created_at=now,
                pile_id=pile.id if stage == "plant_fed" else None,
                pile_name=pile.name if stage == "plant_fed" else None,
                wash_run_id=run.id,
            )
        )  # fmt: skip
    record_audit(
        session, at=now, action="wash_plant.record", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="wash_plant_run", target_id=run.id,
        after={"date": body.date.isoformat(), "tonnes_fed": body.tonnes_fed, "gold_g": body.gold_g},
    )  # fmt: skip
    await session.flush()
    return await run_view(session, run)
