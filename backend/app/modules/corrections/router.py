"""Correction requests and decisions (INV-21)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.corrections import service
from app.modules.corrections.schemas import (
    CorrectionDecisionRequest,
    CorrectionOut,
    CreateCorrectionRequest,
    Decision,
)

router = APIRouter(tags=["corrections"])

Reader = Annotated[AuthUser, Depends(require_permission("correction.request", "correction.decide"))]
Requester = Annotated[AuthUser, Depends(require_permission("correction.request"))]
Decider = Annotated[AuthUser, Depends(require_permission("correction.decide"))]


@router.get("/corrections", response_model=Page[CorrectionOut], summary="Correction history, newest first")
async def list_corrections(
    user: Reader,
    session: SessionDep,
    params: PageParamsDep,
    decision: Decision | None = None,
    target_type: str | None = None,
    target_id: str | None = None,
) -> Page[CorrectionOut]:
    items, cursor = await service.list_corrections(
        session, user, params, decision=decision, target_type=target_type, target_id=target_id
    )
    return Page[CorrectionOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/corrections",
    response_model=CorrectionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Request a correction (the record is never edited in place)",
)
async def create_correction(
    body: CreateCorrectionRequest,
    request: Request,
    user: Requester,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> CorrectionOut:
    result = await service.create_correction(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/corrections/{correction_id}/decision",
    response_model=CorrectionOut,
    summary="Accept or reject (never your own request)",
)
async def decide_correction(
    correction_id: str,
    body: CorrectionDecisionRequest,
    request: Request,
    user: Decider,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> CorrectionOut:
    result = await service.decide_correction(
        session, user, correction_id, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)
