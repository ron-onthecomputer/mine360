"""Production plan: ore gradings, daily plans, task plans (addons-4.md Phase 4, CONTRACT-PROPOSAL CQ-68)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.planning import service
from app.modules.planning.schemas import (
    CreateOreGradingRequest,
    DailyPlanOut,
    DeploymentTaskPlanOut,
    OreGradingOut,
    ProductionPlanPeriod,
    SetDailyPlanRequest,
    SetTaskPlanRequest,
)

router = APIRouter(tags=["planning"])

# The Fuel Controller reads the fuel plan; the release form reads the gradings.
PlanReader = Annotated[AuthUser, Depends(require_permission("production.view", "shift.plan", "fuel.view"))]
GradingReader = Annotated[
    AuthUser, Depends(require_permission("production.view", "shift.plan", "fuel.view", "deployment.release"))
]
Planner = Annotated[AuthUser, Depends(require_permission("shift.plan"))]
DeploymentReader = Annotated[AuthUser, Depends(require_permission("deployment.view"))]
Releaser = Annotated[AuthUser, Depends(require_permission("deployment.release"))]


@router.get("/ore-gradings", response_model=Page[OreGradingOut], summary="Ore gradings (ADD-43), newest first")
async def list_gradings(
    user: GradingReader,
    session: SessionDep,
    params: PageParamsDep,
    date_from: Annotated[dt.date | None, Query(alias="from")] = None,
    date_to: Annotated[dt.date | None, Query(alias="to")] = None,
) -> Page[OreGradingOut]:
    items, cursor = await service.list_gradings(session, user, params, date_from=date_from, date_to=date_to)
    return Page[OreGradingOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/ore-gradings", response_model=OreGradingOut, status_code=status.HTTP_201_CREATED, summary="Record a grading"
)
async def create_grading(
    body: CreateOreGradingRequest, request: Request, user: Planner, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> OreGradingOut:  # fmt: skip
    result = await service.create_grading(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/production-plans", response_model=ProductionPlanPeriod, summary="Daily plans of a period and their sums")
async def plan_period(
    user: PlanReader,
    session: SessionDep,
    clock: ClockDep,
    date_from: Annotated[dt.date, Query(alias="from")],
    date_to: Annotated[dt.date, Query(alias="to")],
) -> ProductionPlanPeriod:
    return await service.plan_period(session, user, date_from=date_from, date_to=date_to, now=clock.now())


@router.put("/production-plans/{day}", response_model=DailyPlanOut, summary="Set a day's production and fuel plan")
async def set_plan(
    day: dt.date, body: SetDailyPlanRequest, request: Request, user: Planner, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> DailyPlanOut:  # fmt: skip
    result = await service.set_plan(session, user, day, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/deployments/{deployment_id}/task-plan", response_model=DeploymentTaskPlanOut, summary="Task plan")
async def get_task_plan(deployment_id: str, user: DeploymentReader, session: SessionDep) -> DeploymentTaskPlanOut:
    return await service.get_task_plan(session, user, deployment_id)


@router.put("/deployments/{deployment_id}/task-plan", response_model=DeploymentTaskPlanOut, summary="Set the task plan")
async def set_task_plan(
    deployment_id: str, body: SetTaskPlanRequest, request: Request, user: Releaser, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> DeploymentTaskPlanOut:  # fmt: skip
    result = await service.set_task_plan(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
