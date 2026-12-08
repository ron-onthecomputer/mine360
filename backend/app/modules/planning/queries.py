"""Small planning lookups used by other modules (release gate, fuel requests and issues).

Kept apart from service.py so deployments and fuel can import them without a cycle.
"""

from __future__ import annotations

import datetime as dt

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import local_day_bounds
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


async def committed_litres(session: AsyncSession, equipment_id: str, day: dt.date) -> float:
    """ADD-58: litres already approved for a machine on a date (approved or received requests)."""
    start, end = local_day_bounds(day)
    total = await session.scalar(
        select(func.coalesce(func.sum(FuelRequest.litres_requested), 0)).where(
            FuelRequest.equipment_id == equipment_id,
            FuelRequest.state.in_(("approved", "received")),
            FuelRequest.requested_at >= start,
            FuelRequest.requested_at < end,
        )
    )
    return float(total or 0)


async def fuel_plan_check(
    session: AsyncSession, site_id: str, equipment_id: str, day: dt.date, litres: float
) -> FuelPlanCheck:
    """ADD-58: within the machine's planned fuel for the day? No plan line for it = beyond."""
    planned = planned_litres(await day_plan(session, site_id, day), equipment_id)
    committed = _round(await committed_litres(session, equipment_id, day))
    if planned is None:
        return FuelPlanCheck(
            date=day, planned_l=None, committed_l=committed, remaining_l=None, within=False, over_l=litres
        )
    remaining = _round(planned - committed)
    within = litres <= remaining
    over = None if within else _round(litres - max(remaining, 0))
    return FuelPlanCheck(
        date=day, planned_l=planned, committed_l=committed, remaining_l=remaining, within=within, over_l=over
    )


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
