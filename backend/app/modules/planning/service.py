"""Production plan (addons-4.md Phase 4; mock: packages/mocks/src/planning.ts, handlers/planning.ts).

ADD-43 ore grading; ADD-44, ADD-51, ADD-52 the daily production and fuel plan (expected gold =
tonnes × grade, E2; planned t/L = tonnes ÷ litres; a week is the sum of its days); ADD-48 the
excavator task plan. The server calculates; plan, forecast and measured stay apart (INV-11).
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date, local_hhmm
from app.core.errors import Problem
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.modules.deployments.models import Deployment
from app.modules.deployments.service import estimates_for, find_deployment
from app.modules.equipment.models import Equipment
from app.modules.estimates.schemas import EstimateValue
from app.modules.planning.models import DailyPlan, DeploymentTaskPlan, OreGrading
from app.modules.planning.queries import current_grading, day_plan
from app.modules.planning.schemas import (
    AreaGrading,
    AreaPlanLineOut,
    CreateOreGradingRequest,
    DailyPlanOut,
    DayOutput,
    DeploymentTaskPlanOut,
    EquipmentRef,
    FuelPlanLineOut,
    OreGradingOut,
    PlanTotals,
    ProductionPlanPeriod,
    Ref,
    SetDailyPlanRequest,
    SetTaskPlanRequest,
    TaskPlanItem,
)
from app.modules.site.models import Geofence
from app.modules.site.service import settings_row
from app.modules.stockpiles.service import actual_tonnes_per_litre

MAX_PERIOD_DAYS = 62
MAX_DAYS_AHEAD = 31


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


# --- ore grading (ADD-43) ------------------------------------------------------------------------


async def _is_current(session: AsyncSession, grading: OreGrading) -> bool:
    latest = await current_grading(session, grading.site_id, grading.work_area_id, grading.date)
    return latest is not None and latest.id == grading.id


def grading_view(grading: OreGrading, current: bool) -> OreGradingOut:
    return OreGradingOut(
        id=grading.id, date=grading.date, work_area=Ref(id=grading.work_area_id, name=grading.work_area_name),
        sand_pct=grading.sand_pct, rock_pct=_round(100 - grading.sand_pct), grade_g_per_t=grading.grade_g_per_t,
        label=grading.label, geologist_name=grading.geologist_name, note=grading.note,
        entered_by_name=grading.entered_by_name, entered_at=grading.entered_at, current=current,
    )  # fmt: skip


async def _work_area(session: AsyncSession, user: AuthUser, area_id: str, field: str) -> Geofence:
    area = await session.get(Geofence, area_id)
    if area is None or area.kind != "work_area" or area.site_id != user.site_id:
        raise Problem(
            "VALIDATION_ERROR", "Choose one of the site's work areas.", [(field, "Choose one of the site's work areas")]
        )
    return area


async def list_gradings(
    session: AsyncSession, user: AuthUser, params: PageParams, *, date_from: dt.date | None, date_to: dt.date | None
) -> tuple[list[OreGradingOut], str | None]:
    statement = select(OreGrading).where(OreGrading.site_id == user.site_id)
    if date_from is not None:
        statement = statement.where(OreGrading.date >= date_from)
    if date_to is not None:
        statement = statement.where(OreGrading.date <= date_to)
    rows, cursor = await paginate(
        session, statement, sort=OreGrading.entered_at, id_column=OreGrading.id, params=params
    )
    return [grading_view(r, await _is_current(session, r)) for r in rows], cursor


async def create_grading(
    session: AsyncSession, user: AuthUser, body: CreateOreGradingRequest, *, now: datetime, app: str | None
) -> OreGradingOut:
    area = await _work_area(session, user, body.work_area_id, "work_area_id")
    today = local_date(now)
    if body.date < today:
        raise Problem("VALIDATION_ERROR", "That day is over.", [("date", "Cannot be in the past")])
    if body.date > today + timedelta(days=MAX_DAYS_AHEAD):
        raise Problem("VALIDATION_ERROR", "Too far ahead.", [("date", f"At most {MAX_DAYS_AHEAD} days ahead")])
    grading = OreGrading(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, date=body.date, work_area_id=area.id,
        work_area_name=area.name, sand_pct=body.sand_pct, grade_g_per_t=body.grade_g_per_t, label=body.label,
        geologist_name=body.geologist_name, note=(body.note or "").strip() or None, entered_by_id=user.id,
        entered_by_name=user.name, entered_at=now,
    )  # fmt: skip
    session.add(grading)
    record_audit(
        session, at=now, action="ore_grading.record", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="ore_grading", target_id=grading.id,
        after={"date": body.date.isoformat(), "work_area": area.name, "grade_g_per_t": body.grade_g_per_t},
    )  # fmt: skip
    await session.flush()
    return grading_view(grading, True)


# --- daily plan (ADD-44, ADD-51, ADD-52) -----------------------------------------------------------


async def _day_output(session: AsyncSession, site_id: str, day: dt.date, now: datetime) -> DayOutput:
    """After release: the deployments' own forecasts, the gold from each work area's grading, and the
    measured tonnes beside them, never merged (INV-11, INV-15)."""
    deployments = [
        d
        for d in (
            await session.execute(
                select(Deployment).where(Deployment.site_id == site_id, Deployment.status != "cancelled")
            )
        ).scalars()
        if local_date(d.planned_start_at) == day
    ]
    if not deployments:
        none = ["No machine released for this day yet"]
        return DayOutput(
            forecast_t=_estimate("forecast", None, "t", none),
            forecast_gold_g=_estimate("forecast", None, "g", none),
            measured_t=_estimate("measured", None, "t", none),
        )
    forecast_t = forecast_gold = measured_t = 0.0
    any_forecast = any_measured = False
    gold_known = True
    assumptions: list[str] = []
    gold_assumptions: list[str] = []
    for deployment in sorted(deployments, key=lambda d: (d.planned_start_at, d.id)):
        output = (await estimates_for(session, deployment, now)).output
        code = deployment.primary_equipment_code
        if output.forecast_t.available and output.forecast_t.value is not None:
            any_forecast = True
            value = output.forecast_t.value
            forecast_t += value
            assumptions.append(f"{code}: {_round(value)} t forecast")
            grading = (
                await current_grading(session, site_id, deployment.work_area_id, day)
                if deployment.work_area_id
                else None
            )
            if grading is not None:
                forecast_gold += value * grading.grade_g_per_t
                gold_assumptions.append(
                    f"{code}: {_round(value)} t × {grading.grade_g_per_t} g/t ({grading.work_area_name})"
                )
            else:
                gold_known = False
                gold_assumptions.append(f"{code}: its work area is not graded")
        if output.measured_t.available and output.measured_t.value is not None:
            any_measured = True
            measured_t += output.measured_t.value
    return DayOutput(
        forecast_t=_estimate(
            "forecast",
            forecast_t if any_forecast else None,
            "t",
            assumptions if any_forecast else ["No forecast yet: machines not working long enough"],
        ),
        forecast_gold_g=_estimate(
            "forecast",
            forecast_gold if any_forecast and gold_known else None,
            "g",
            gold_assumptions or ["No tonnage forecast yet"],
        ),
        measured_t=_estimate(
            "measured",
            measured_t if any_measured else None,
            "t",
            ["Sum of the day's measured output"] if any_measured else ["Not measured yet"],
        ),
    )


def _totals(fuel: Sequence[FuelPlanLineOut], areas: Sequence[AreaPlanLineOut]) -> PlanTotals:
    fuel_l = _round(sum(line.fuel_l for line in fuel))
    tonnes = _round(sum(line.planned_t for line in areas))
    graded = all(line.expected_gold_g is not None for line in areas)
    return PlanTotals(
        fuel_l=fuel_l,
        oil_l=_round(sum(line.oil_l for line in fuel)),
        grease_kg=_round(sum(line.grease_kg for line in fuel)),
        expected_t=tonnes,
        expected_gold_g=_round(sum(line.expected_gold_g or 0 for line in areas)) if graded else None,
        planned_t_per_l=_round(tonnes / fuel_l) if fuel_l > 0 else None,
    )


async def plan_view(
    session: AsyncSession, plan: DailyPlan, baseline: float | None, now: datetime, user: AuthUser | None = None
) -> DailyPlanOut:
    # ADD-53: what the day actually moved per litre, once it has started.
    actual = (
        await actual_tonnes_per_litre(session, user, plan.date)
        if user is not None and plan.date <= local_date(now)
        else None
    )
    fuel_lines: list[FuelPlanLineOut] = []
    for line in plan.fuel_lines:
        machine = await session.get(Equipment, line["equipment_id"])
        fuel_lines.append(
            FuelPlanLineOut(
                equipment=EquipmentRef(id=line["equipment_id"], code=machine.code if machine else line["equipment_id"]),
                category=machine.category if machine else "other",
                fuel_l=line["fuel_l"], oil_l=line["oil_l"], grease_kg=line["grease_kg"],
            )
        )  # fmt: skip
    area_lines: list[AreaPlanLineOut] = []
    for line in plan.area_lines:
        area = await session.get(Geofence, line["work_area_id"])
        grading = await current_grading(session, plan.site_id, line["work_area_id"], plan.date)
        area_lines.append(
            AreaPlanLineOut(
                work_area=Ref(id=line["work_area_id"], name=area.name if area else line["work_area_id"]),
                planned_t=line["planned_t"],
                grading=AreaGrading(grade_g_per_t=grading.grade_g_per_t, label=grading.label, sand_pct=grading.sand_pct)
                if grading
                else None,
                expected_gold_g=_round(line["planned_t"] * grading.grade_g_per_t) if grading else None,
            )
        )
    return DailyPlanOut(
        date=plan.date, note=plan.note, set_by_name=plan.set_by_name, set_at=plan.set_at, fuel_lines=fuel_lines,
        area_lines=area_lines, totals=_totals(fuel_lines, area_lines), baseline_t_per_l=baseline,
        output=await _day_output(session, plan.site_id, plan.date, now), actual=actual,
    )  # fmt: skip


async def _baseline(session: AsyncSession, user: AuthUser) -> float | None:
    return (await settings_row(session, user.site_id, user.tenant_id)).baseline_t_per_l


async def plan_period(
    session: AsyncSession, user: AuthUser, *, date_from: dt.date, date_to: dt.date, now: datetime
) -> ProductionPlanPeriod:
    span = (date_to - date_from).days + 1
    if span < 1 or span > MAX_PERIOD_DAYS:
        raise Problem("VALIDATION_ERROR", "Choose up to 62 days.", [("to", f"1 to {MAX_PERIOD_DAYS} days")])
    baseline = await _baseline(session, user)
    rows = (
        await session.execute(
            select(DailyPlan)
            .where(DailyPlan.site_id == user.site_id, DailyPlan.date >= date_from, DailyPlan.date <= date_to)
            .order_by(DailyPlan.date)
        )
    ).scalars()
    days = [await plan_view(session, row, baseline, now, user) for row in rows]
    fuel = _round(sum(d.totals.fuel_l for d in days))
    tonnes = _round(sum(d.totals.expected_t for d in days))
    graded = all(d.totals.expected_gold_g is not None for d in days)
    totals = PlanTotals(
        fuel_l=fuel,
        oil_l=_round(sum(d.totals.oil_l for d in days)),
        grease_kg=_round(sum(d.totals.grease_kg for d in days)),
        expected_t=tonnes,
        expected_gold_g=_round(sum(d.totals.expected_gold_g or 0 for d in days)) if graded else None,
        planned_t_per_l=_round(tonnes / fuel) if fuel > 0 else None,
    )
    return ProductionPlanPeriod(from_=date_from, to=date_to, baseline_t_per_l=baseline, days=days, totals=totals)


async def set_plan(
    session: AsyncSession, user: AuthUser, day: dt.date, body: SetDailyPlanRequest, *, now: datetime, app: str | None
) -> DailyPlanOut:
    if day < local_date(now):
        raise Problem("SEQUENCE_VIOLATION", "This day is over; its plan can no longer change.")
    if not body.fuel_lines and not body.area_lines:
        raise Problem(
            "VALIDATION_ERROR",
            "Plan at least one machine or work area.",
            [("area_lines", "Plan at least one machine or work area")],
        )
    machines: set[str] = set()
    for i, line in enumerate(body.fuel_lines):
        field = f"fuel_lines[{i}]"
        machine = await session.get(Equipment, line.equipment_id)
        if machine is None or machine.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "Unknown machine.", [(f"{field}.equipment_id", "No such machine")])
        if line.equipment_id in machines:
            raise Problem("VALIDATION_ERROR", "One line per machine.", [(f"{field}.equipment_id", "Already planned")])
        machines.add(line.equipment_id)
        if line.fuel_l + line.oil_l + line.grease_kg == 0:
            message = "Plan some fuel, oil or grease"
            raise Problem("VALIDATION_ERROR", f"{message}.", [(f"{field}.fuel_l", message)])
    areas: set[str] = set()
    for i, area_line in enumerate(body.area_lines):
        field = f"area_lines[{i}].work_area_id"
        await _work_area(session, user, area_line.work_area_id, field)
        if area_line.work_area_id in areas:
            raise Problem("VALIDATION_ERROR", "One line per work area.", [(field, "Already planned")])
        areas.add(area_line.work_area_id)
    plan = await day_plan(session, user.site_id, day)
    if plan is None:
        plan = DailyPlan(id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, date=day)
        session.add(plan)
    plan.note = (body.note or "").strip() or None
    plan.fuel_lines = [line.model_dump() for line in body.fuel_lines]
    plan.area_lines = [line.model_dump() for line in body.area_lines]
    plan.set_by_id, plan.set_by_name, plan.set_at = user.id, user.name, now
    record_audit(
        session, at=now, action="production_plan.set", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="daily_plan", target_id=plan.id,
        after={"date": day.isoformat(), "fuel_lines": len(body.fuel_lines), "area_lines": len(body.area_lines)},
    )  # fmt: skip
    await session.flush()
    return await plan_view(session, plan, await _baseline(session, user), now, user)


# --- excavator task plan (ADD-48) ----------------------------------------------------------------


def task_plan_view(deployment_id: str, row: DeploymentTaskPlan | None) -> DeploymentTaskPlanOut:
    return DeploymentTaskPlanOut(
        deployment_id=deployment_id,
        tasks=[TaskPlanItem.model_validate(t) for t in row.tasks] if row else [],
        set_by_name=row.set_by_name if row else None,
        set_at=row.set_at if row else None,
    )


async def get_task_plan(session: AsyncSession, user: AuthUser, deployment_id: str) -> DeploymentTaskPlanOut:
    deployment = await find_deployment(session, user, deployment_id)
    return task_plan_view(deployment.id, await session.get(DeploymentTaskPlan, deployment.id))


async def set_task_plan(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: SetTaskPlanRequest, *, now: datetime,
    app: str | None,
) -> DeploymentTaskPlanOut:  # fmt: skip
    deployment = await find_deployment(session, user, deployment_id, lock=True)
    if deployment.status in ("returned", "cancelled"):
        raise Problem(
            "SEQUENCE_VIOLATION", f"This deployment is {deployment.status}; its task plan can no longer change."
        )
    tasks: list[TaskPlanItem] = []
    previous_end: datetime | None = None
    for i, task in enumerate(body.tasks):

        def field(name: str, i: int = i) -> str:
            return f"tasks[{i}].{name}"

        other = (task.other_text or "").strip()
        if task.kind == "other" and not other:
            raise Problem("VALIDATION_ERROR", "Say what the task is.", [(field("other_text"), "Say what the task is")])
        if task.to_at <= task.from_at:
            raise Problem(
                "VALIDATION_ERROR", "A task ends after it starts.", [(field("to_at"), "Must end after it starts")]
            )
        if task.from_at < deployment.planned_start_at:
            start = local_hhmm(deployment.planned_start_at)
            raise Problem(
                "VALIDATION_ERROR",
                "Before the planned start.",
                [(field("from_at"), f"Before the planned start ({start})")],
            )
        if task.to_at > deployment.planned_finish_at:
            finish = local_hhmm(deployment.planned_finish_at)
            raise Problem(
                "VALIDATION_ERROR",
                "After the planned finish.",
                [(field("to_at"), f"After the planned finish ({finish})")],
            )
        if previous_end is not None and task.from_at < previous_end:
            raise Problem("VALIDATION_ERROR", "Tasks overlap.", [(field("from_at"), "Overlaps the task before")])
        previous_end = task.to_at
        tasks.append(
            TaskPlanItem(
                id=new_id(), kind=task.kind, other_text=other if task.kind == "other" else None,
                from_at=task.from_at, to_at=task.to_at,
            )
        )  # fmt: skip
    row = await session.get(DeploymentTaskPlan, deployment.id)
    if row is None:
        row = DeploymentTaskPlan(deployment_id=deployment.id)
        session.add(row)
    row.tasks = [t.model_dump(mode="json") for t in tasks]
    row.set_by_id, row.set_by_name, row.set_at = user.id, user.name, now
    record_audit(
        session, at=now, action="task_plan.set", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="deployment", target_id=deployment.id, after={"tasks": len(tasks)},
    )  # fmt: skip
    await session.flush()
    return task_plan_view(deployment.id, row)


async def task_plan_for(session: AsyncSession, deployment_id: str) -> list[TaskPlanItem]:
    """ADD-48: the operator's Today shows the plan of their deployment."""
    row = await session.get(DeploymentTaskPlan, deployment_id)
    if row is None:
        return []
    return [TaskPlanItem.model_validate(t) for t in row.tasks]
