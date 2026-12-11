"""Wash plant targets and clean production (additions.md Phase 4, CONTRACT-PROPOSAL CQ-74)."""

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
from app.modules.washplant import service
from app.modules.washplant.schemas import (
    CleanProductionOut,
    CleanProductionTimeRequest,
    CreateCleanProductionRequest,
    ExplainCleanProductionRequest,
    HandOverCleanProductionRequest,
    RecordCleanWeighingRequest,
    SetWashPlantTargetRequest,
    UpdateWashPlantSettingsRequest,
    WashPlantDay,
    WashPlantLimits,
    WashPlantSettingsOut,
    WashPlantTargetOut,
)

router = APIRouter(tags=["wash plant"])

Reader = Annotated[AuthUser, Depends(require_permission("production.view"))]
Target = Annotated[AuthUser, Depends(require_permission("shift.target"))]
Recorder = Annotated[AuthUser, Depends(require_permission("production.record"))]


@router.get("/wash-plant/settings", response_model=WashPlantSettingsOut, summary="The plant's figures (ADD-69)")
async def get_settings(user: Reader, session: SessionDep) -> WashPlantSettingsOut:
    return await service.get_settings(session, user)


@router.put(
    "/wash-plant/settings", response_model=WashPlantSettingsOut, summary="Confirm or correct the plant's figures"
)
async def update_settings(
    body: UpdateWashPlantSettingsRequest, request: Request, user: Target, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> WashPlantSettingsOut:  # fmt: skip
    result = await service.update_settings(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/wash-plant/limits", response_model=WashPlantLimits, summary="A shift's limits and the limiting factor")
async def get_limits(user: Reader, session: SessionDep, shift_id: str, pile_id: str | None = None) -> WashPlantLimits:
    return await service.get_limits(session, user, shift_id, pile_id)


@router.get("/wash-plant/day", response_model=WashPlantDay, summary="A day's shift targets against what was recorded")
async def get_day(
    user: Reader, session: SessionDep, clock: ClockDep, day: Annotated[dt.date | None, Query(alias="date")] = None
) -> WashPlantDay:
    return await service.day(session, user, day or local_date(clock.now()))


@router.put("/wash-plant/targets/{shift_id}", response_model=WashPlantTargetOut, summary="Set a shift's target")
async def set_target(
    shift_id: str, body: SetWashPlantTargetRequest, request: Request, user: Target, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> WashPlantTargetOut:  # fmt: skip
    result = await service.set_target(session, user, shift_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/clean-production", response_model=Page[CleanProductionOut], summary="Clean production records (ADD-70)")
async def list_clean(
    user: Reader,
    session: SessionDep,
    params: PageParamsDep,
    date_from: Annotated[dt.date | None, Query(alias="from")] = None,
    date_to: Annotated[dt.date | None, Query(alias="to")] = None,
) -> Page[CleanProductionOut]:
    items, cursor = await service.list_clean(session, user, params, date_from=date_from, date_to=date_to)
    return Page[CleanProductionOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/clean-production/{record_id}", response_model=CleanProductionOut, summary="One clean production record")
async def get_clean(record_id: str, user: Reader, session: SessionDep) -> CleanProductionOut:
    return await service.get_clean(session, user, record_id)


@router.post(
    "/clean-production", response_model=CleanProductionOut, status_code=status.HTTP_201_CREATED, summary="Plan one"
)
async def create_clean(
    body: CreateCleanProductionRequest, request: Request, user: Recorder, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> CleanProductionOut:  # fmt: skip
    result = await service.create_clean(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/clean-production/{record_id}/start", response_model=CleanProductionOut, summary="Record the start")
async def start_clean(
    record_id: str, body: CleanProductionTimeRequest, request: Request, user: Recorder, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> CleanProductionOut:  # fmt: skip
    result = await service.start_clean(session, user, record_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/clean-production/{record_id}/finish", response_model=CleanProductionOut, summary="Record the finish")
async def finish_clean(
    record_id: str, body: CleanProductionTimeRequest, request: Request, user: Recorder, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> CleanProductionOut:  # fmt: skip
    result = await service.finish_clean(session, user, record_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/clean-production/{record_id}/weighings",
    response_model=CleanProductionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Record a weighing (concentrate, gold recovered or cleaned gold)",
)
async def record_weighing(
    record_id: str, body: RecordCleanWeighingRequest, request: Request, user: Recorder, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> CleanProductionOut:  # fmt: skip
    result = await service.record_weighing(session, user, record_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/clean-production/{record_id}/weighings/{weighing_id}/verify",
    response_model=CleanProductionOut,
    summary="Verify a weighing (a different person)",
)
async def verify_weighing(
    record_id: str, weighing_id: str, request: Request, user: Recorder, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> CleanProductionOut:  # fmt: skip
    result = await service.verify_weighing(
        session, user, record_id, weighing_id, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post(
    "/clean-production/{record_id}/explanation", response_model=CleanProductionOut, summary="Explain a difference"
)
async def explain(
    record_id: str, body: ExplainCleanProductionRequest, request: Request, user: Recorder, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> CleanProductionOut:  # fmt: skip
    result = await service.explain(session, user, record_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/clean-production/{record_id}/handover", response_model=CleanProductionOut, summary="Hand over the gold")
async def hand_over(
    record_id: str, body: HandOverCleanProductionRequest, request: Request, user: Recorder, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> CleanProductionOut:  # fmt: skip
    result = await service.hand_over(session, user, record_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
