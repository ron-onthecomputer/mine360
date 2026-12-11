"""The kitchen (additions.md Phase 7, CONTRACT-PROPOSAL CQ-77)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.clock import local_date
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.kitchen import service
from app.modules.kitchen.schemas import (
    ConfirmKitchenReceiptRequest,
    CreateKitchenItemRequest,
    CreateKitchenMealPlanRequest,
    CreateKitchenMovementRequest,
    KitchenDay,
    KitchenItemOut,
    KitchenMealPlanOut,
    KitchenMovementOut,
    RecordKitchenActualsRequest,
)

router = APIRouter(tags=["kitchen"])

Reader = Annotated[
    AuthUser, Depends(require_permission("kitchen.manage", "executive.view", "kitchen.stores", "kitchen.cook"))
]
Manager = Annotated[AuthUser, Depends(require_permission("kitchen.manage"))]
# additions.md §L (CQ-85): the storekeeper receives and issues store stock; the cook plans meal needs,
# confirms receipt into the kitchen and records use. The Site manager may do all of it.
Stores = Annotated[AuthUser, Depends(require_permission("kitchen.manage", "kitchen.stores"))]
Cook = Annotated[AuthUser, Depends(require_permission("kitchen.manage", "kitchen.cook"))]


@router.get("/kitchen/items", response_model=Page[KitchenItemOut], summary="Kitchen stock items (ADD-72)")
async def list_items(user: Reader, session: SessionDep, params: PageParamsDep) -> Page[KitchenItemOut]:
    items, cursor = await service.list_items(session, user, params)
    return Page[KitchenItemOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/kitchen/items", response_model=KitchenItemOut, status_code=status.HTTP_201_CREATED, summary="Add an item"
)
async def create_item(
    body: CreateKitchenItemRequest, request: Request, user: Manager, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> KitchenItemOut:  # fmt: skip
    result = await service.create_item(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/kitchen/movements", response_model=Page[KitchenMovementOut], summary="The kitchen ledger")
async def list_movements(
    user: Reader, session: SessionDep, params: PageParamsDep, item_id: str | None = None
) -> Page[KitchenMovementOut]:
    items, cursor = await service.list_movements(session, user, params, item_id=item_id)
    return Page[KitchenMovementOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/kitchen/movements",
    response_model=KitchenMovementOut,
    status_code=status.HTTP_201_CREATED,
    summary="A ledger line",
)
async def create_movement(
    body: CreateKitchenMovementRequest, request: Request, user: Stores, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> KitchenMovementOut:  # fmt: skip
    result = await service.create_movement(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/kitchen/day", response_model=KitchenDay, summary="A day's expected crew and meal plans (ADD-71)")
async def get_day(
    user: Reader, session: SessionDep, clock: ClockDep, day: Annotated[dt.date | None, Query(alias="date")] = None
) -> KitchenDay:
    return await service.day(session, user, day or local_date(clock.now()))


@router.post(
    "/kitchen/meal-plans", response_model=KitchenMealPlanOut, status_code=status.HTTP_201_CREATED, summary="Plan a meal"
)
async def create_plan(
    body: CreateKitchenMealPlanRequest, request: Request, user: Cook, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> KitchenMealPlanOut:  # fmt: skip
    result = await service.create_plan(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/kitchen/meal-plans/{plan_id}/issue", response_model=KitchenMealPlanOut, summary="Issue the ingredients")
async def issue(
    plan_id: str, request: Request, user: Stores, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> KitchenMealPlanOut:
    result = await service.issue(session, user, plan_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/kitchen/meal-plans/{plan_id}/actuals", response_model=KitchenMealPlanOut, summary="Served, left over, wasted"
)
async def record_actuals(
    plan_id: str, body: RecordKitchenActualsRequest, request: Request, user: Cook, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> KitchenMealPlanOut:  # fmt: skip
    result = await service.record_actuals(session, user, plan_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/kitchen/meal-plans/{plan_id}/receive", response_model=KitchenMealPlanOut,
    summary="The kitchen confirms the issued ingredients arrived",
)  # fmt: skip
async def confirm_receipt(
    plan_id: str, body: ConfirmKitchenReceiptRequest, request: Request, user: Cook, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> KitchenMealPlanOut:  # fmt: skip
    result = await service.confirm_receipt(session, user, plan_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
