"""Stockpiles, trip counts and the wash plant (addons-4.md Phase 5, CONTRACT-PROPOSAL CQ-69)."""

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
from app.modules.stockpiles import service
from app.modules.stockpiles.schemas import (
    CreateStockpileRequest,
    CreateTripCountRequest,
    CreateWashPlantRunRequest,
    StockpileOut,
    StockpileSummary,
    TripCountOut,
    WashPlantRunOut,
)

router = APIRouter(tags=["stockpiles"])

PileReader = Annotated[AuthUser, Depends(require_permission("production.view", "shift.plan", "trip.count"))]
Planner = Annotated[AuthUser, Depends(require_permission("shift.plan"))]
Guard = Annotated[AuthUser, Depends(require_permission("trip.count"))]
ProductionReader = Annotated[AuthUser, Depends(require_permission("production.view"))]
Recorder = Annotated[AuthUser, Depends(require_permission("production.record"))]


@router.get("/stockpiles", response_model=Page[StockpileOut], summary="Stockpiles (ADD-46)")
async def list_piles(
    user: PileReader, session: SessionDep, params: PageParamsDep, active: bool | None = None
) -> Page[StockpileOut]:
    items, cursor = await service.list_piles(session, user, params, active=active)
    return Page[StockpileOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post("/stockpiles", response_model=StockpileOut, status_code=status.HTTP_201_CREATED, summary="Open a pile")
async def create_pile(
    body: CreateStockpileRequest, request: Request, user: Planner, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> StockpileOut:  # fmt: skip
    result = await service.create_pile(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/stockpiles/{pile_id}/archive", response_model=StockpileOut, summary="Archive a pile")
async def archive_pile(
    pile_id: str, request: Request, user: Planner, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> StockpileOut:
    result = await service.archive_pile(session, user, pile_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/stockpiles/summary", response_model=StockpileSummary, summary="Each pile's trips and tonnes for a day")
async def summary(
    user: PileReader, session: SessionDep, clock: ClockDep, day: Annotated[dt.date | None, Query(alias="date")] = None
) -> StockpileSummary:
    return await service.summary(session, user, day or local_date(clock.now()))


@router.post(
    "/trip-counts", response_model=TripCountOut, status_code=status.HTTP_201_CREATED, summary="A trip tap or undo"
)
async def create_trip(
    body: CreateTripCountRequest, request: Request, user: Guard, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> TripCountOut:  # fmt: skip
    result = await service.create_trip(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/trip-counts", response_model=Page[TripCountOut], summary="Trip taps, newest first")
async def list_trips(
    user: PileReader,
    session: SessionDep,
    params: PageParamsDep,
    day: Annotated[dt.date | None, Query(alias="date")] = None,
    pile_id: str | None = None,
) -> Page[TripCountOut]:
    items, cursor = await service.list_trips(session, user, params, day=day, pile_id=pile_id)
    return Page[TripCountOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/wash-plant-runs", response_model=Page[WashPlantRunOut], summary="Wash plant entries (ADD-47)")
async def list_runs(
    user: ProductionReader,
    session: SessionDep,
    params: PageParamsDep,
    date_from: Annotated[dt.date | None, Query(alias="from")] = None,
    date_to: Annotated[dt.date | None, Query(alias="to")] = None,
) -> Page[WashPlantRunOut]:
    items, cursor = await service.list_runs(session, user, params, date_from=date_from, date_to=date_to)
    return Page[WashPlantRunOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/wash-plant-runs",
    response_model=WashPlantRunOut,
    status_code=status.HTTP_201_CREATED,
    summary="Record the wash plant",
)
async def create_run(
    body: CreateWashPlantRunRequest, request: Request, user: Recorder, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> WashPlantRunOut:  # fmt: skip
    result = await service.create_run(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
