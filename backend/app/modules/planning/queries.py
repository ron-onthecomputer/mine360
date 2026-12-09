"""Small planning lookups used by other modules (release gate, fuel requests and issues).

Kept apart from service.py so deployments and fuel can import them without a cycle.
"""

from __future__ import annotations

import datetime as dt

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import local_day_bounds
from app.core.errors import Problem
from app.modules.fuel.models import FuelMovement, FuelRequest
from app.modules.planning.models import DailyPlan, OreGrading
from app.modules.planning.schemas import FuelPlanCheck


def _round(value: float) -> float:
    return round(value, 2)


async def current_grading(session: AsyncSession, site_id: str, work_area_id: str, day: dt.date) -> OreGrading | None:
    """ADD-43: the latest grading of a work area for a date."""
    return (
        await session.execute(
            select(OreGrading)
            .where(OreGrading.site_id == site_id, OreGrading.work_area_id == work_area_id, OreGrading.date == day)
            .order_by(OreGrading.entered_at.desc(), OreGrading.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def day_plan(session: AsyncSession, site_id: str, day: dt.date) -> DailyPlan | None:
    return (
        await session.execute(select(DailyPlan).where(DailyPlan.site_id == site_id, DailyPlan.date == day))
    ).scalar_one_or_none()


def planned_litres(plan: DailyPlan | None, equipment_id: str) -> float | None:
    if plan is None:
        return None
    line = next((entry for entry in plan.fuel_lines if entry["equipment_id"] == equipment_id), None)
    return float(line["fuel_l"]) if line is not None else None


async def _approved_requests(session: AsyncSession, equipment_id: str, day: dt.date) -> list[FuelRequest]:
    start, end = local_day_bounds(day)
    return list(
        (
            await session.execute(
                select(FuelRequest).where(
                    FuelRequest.equipment_id == equipment_id,
                    FuelRequest.state.in_(("approved", "received")),
                    FuelRequest.requested_at >= start,
                    FuelRequest.requested_at < end,
                )
            )
        ).scalars()
    )


async def approved_extra_litres(session: AsyncSession, equipment_id: str, day: dt.date) -> float:
    """ADD-58 (CQ-71): extra litres the Boss approved for a machine on a date, beyond its plan."""
    extra = 0.0
    for request in await _approved_requests(session, equipment_id, day):
        if request.decided_by_name == "System":
            continue
        over = (request.plan_check or {}).get("over_l")
        extra += float(over) if over is not None else float(request.litres_requested)
    return extra


async def committed_litres(session: AsyncSession, equipment_id: str, day: dt.date) -> float:
    """ADD-58: litres already issued to a machine on a date, plus requests approved but not yet
    received (their fuel is not in the ledger yet)."""
    pending = sum(
        float(r.litres_requested) for r in await _approved_requests(session, equipment_id, day) if r.state == "approved"
    )
    return await issued_litres(session, equipment_id, day) + pending


async def fuel_allowance(
    session: AsyncSession, site_id: str, equipment_id: str, day: dt.date
) -> tuple[float | None, float] | None:
    """ADD-58 (CQ-71): (planned litres, allowance) for a machine on a date: its plan line plus the
    extra the Boss approved. None when the day has no fuel plan: then nothing flows."""
    plan = await day_plan(session, site_id, day)
    if plan is None:
        return None
    planned = planned_litres(plan, equipment_id)
    return planned, _round((planned or 0.0) + await approved_extra_litres(session, equipment_id, day))


async def fuel_plan_check(
    session: AsyncSession, site_id: str, equipment_id: str, day: dt.date, litres: float
) -> FuelPlanCheck:
    """ADD-58: within what the machine may still get today? No plan for the day = beyond."""
    committed = _round(await committed_litres(session, equipment_id, day))
    allowance = await fuel_allowance(session, site_id, equipment_id, day)
    if allowance is None:
        return FuelPlanCheck(
            date=day, planned_l=None, committed_l=committed, remaining_l=None, within=False, over_l=litres
        )
    planned, allowed = allowance
    remaining = _round(allowed - committed)
    within = litres <= remaining
    over = None if within else _round(litres - max(remaining, 0))
    return FuelPlanCheck(
        date=day, planned_l=planned, committed_l=committed, remaining_l=remaining, within=within, over_l=over
    )


async def assert_fuel_allowed(
    session: AsyncSession, site_id: str, equipment_id: str, code: str, day: dt.date, litres: float, already: float
) -> None:
    """ADD-58 (CQ-71): fuel is never handed out beyond the day's plan without the Boss's approval, and
    not at all on a day with no plan. `already` is what this kind of record holds for the machine."""
    allowance = await fuel_allowance(session, site_id, equipment_id, day)
    if allowance is None:
        raise Problem(
            "FUEL_BEYOND_PLAN",
            f"There is no fuel plan for {day.isoformat()}. A Site manager plans the day's fuel first.",
            [("litres", "No fuel plan for this day")],
        )
    planned, allowed = allowance
    left = _round(max(allowed - already, 0.0))
    if litres > left:
        why = (
            f"{code} has no fuel planned for the day"
            if planned is None
            else f"{code} has {_text(left)} L left of its {_text(allowed)} L for the day"
        )
        message = (
            f"At most {_text(left)} L without the Boss's approval"
            if left > 0
            else "Nothing left without the Boss's approval"
        )
        detail = f"{why}. Ask the Boss to approve the rest with a fuel request."
        raise Problem("FUEL_BEYOND_PLAN", detail, [("litres", message)])


def _text(litres: float) -> str:
    return f"{litres:g}"


async def issued_litres(session: AsyncSession, equipment_id: str, day: dt.date) -> float:
    """ADD-58: fuel issued to a machine on a date."""
    start, end = local_day_bounds(day)
    total = await session.scalar(
        select(func.coalesce(func.sum(FuelMovement.litres), 0)).where(
            FuelMovement.equipment_id == equipment_id,
            FuelMovement.kind == "issue",
            FuelMovement.occurred_at >= start,
            FuelMovement.occurred_at < end,
        )
    )
    return float(total or 0)
