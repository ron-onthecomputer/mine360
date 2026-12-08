"""Weekly budget plans (ADD-38, CONTRACT-PROPOSAL CQ-67)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.budget import service
from app.modules.budget.schemas import (
    BudgetLineDecisionRequest,
    BudgetLineInput,
    BudgetPlanOut,
    CreateBudgetPlanRequest,
)

router = APIRouter(tags=["budget"])

# The cashier sees the budget the cash is released against.
Viewer = Annotated[AuthUser, Depends(require_permission("budget.plan", "budget.approve", "cash.release"))]
Planner = Annotated[AuthUser, Depends(require_permission("budget.plan"))]
Approver = Annotated[AuthUser, Depends(require_permission("budget.approve"))]


@router.get(
    "/budget-plans", response_model=Page[BudgetPlanOut], summary="Budget plans overlapping a period, newest first"
)
async def list_plans(
    user: Viewer,
    session: SessionDep,
    params: PageParamsDep,
    date_from: Annotated[dt.date | None, Query(alias="from")] = None,
    date_to: Annotated[dt.date | None, Query(alias="to")] = None,
) -> Page[BudgetPlanOut]:
    items, cursor = await service.list_plans(session, user, params, date_from=date_from, date_to=date_to)
    return Page[BudgetPlanOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/budget-plans", response_model=BudgetPlanOut, status_code=status.HTTP_201_CREATED, summary="Plan a budget"
)
async def create_plan(
    body: CreateBudgetPlanRequest,
    request: Request,
    user: Planner,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> BudgetPlanOut:
    result = await service.create_plan(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/budget-plans/{plan_id}/lines",
    response_model=BudgetPlanOut,
    status_code=status.HTTP_201_CREATED,
    summary="Propose another line (or again after a rejection)",
)
async def add_line(
    plan_id: str, body: BudgetLineInput, request: Request, user: Planner, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> BudgetPlanOut:  # fmt: skip
    result = await service.add_line(session, user, plan_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/budget-plans/{plan_id}/lines/{line_id}/decision", response_model=BudgetPlanOut, summary="Approve or reject a line"
)
async def decide_line(
    plan_id: str, line_id: str, body: BudgetLineDecisionRequest, request: Request, user: Approver, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> BudgetPlanOut:  # fmt: skip
    result = await service.decide_line(session, user, plan_id, line_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
