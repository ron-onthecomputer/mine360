"""Material records, production funnel, cost per tonne."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep, SettingsDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.core.types import UtcDateTime
from app.modules.production import service
from app.modules.production.schemas import (
    CostPerTonne,
    CreateMaterialRecordRequest,
    MaterialRecordOut,
    MaterialStage,
    ProductionFunnel,
)

router = APIRouter(tags=["production"])

Viewer = Annotated[AuthUser, Depends(require_permission("production.view"))]
Recorder = Annotated[AuthUser, Depends(require_permission("production.record"))]
ReportViewer = Annotated[AuthUser, Depends(require_permission("report.view"))]
From = Annotated[UtcDateTime | None, Query(alias="from")]
To = Annotated[UtcDateTime | None, Query(alias="to")]


@router.get("/material-records", response_model=Page[MaterialRecordOut], summary="Material records, newest first")
async def list_records(
    user: Viewer,
    session: SessionDep,
    params: PageParamsDep,
    stage: MaterialStage | None = None,
    period_from: From = None,
    period_to: To = None,
) -> Page[MaterialRecordOut]:
    items, cursor = await service.list_records(
        session, user, params, stage=stage, period_from=period_from, period_to=period_to
    )
    return Page[MaterialRecordOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/material-records",
    response_model=MaterialRecordOut,
    status_code=status.HTTP_201_CREATED,
    summary="Record one stage of the material chain (INV-16)",
)
async def create_record(
    body: CreateMaterialRecordRequest,
    request: Request,
    user: Recorder,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> MaterialRecordOut:
    result = await service.create_record(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/production/funnel", response_model=ProductionFunnel, summary="Each stage separately (INV-16)")
async def funnel(
    user: Viewer, session: SessionDep, clock: ClockDep, period_from: From = None, period_to: To = None
) -> ProductionFunnel:
    return await service.funnel(session, user, now=clock.now(), period_from=period_from, period_to=period_to)


@router.get("/reports/cost-per-tonne", response_model=CostPerTonne, summary="Cost per processed tonne (INV-19)")
async def cost_per_tonne(
    user: ReportViewer,
    session: SessionDep,
    clock: ClockDep,
    settings: SettingsDep,
    period_from: From = None,
    period_to: To = None,
) -> CostPerTonne:
    return await service.cost_per_tonne(
        session, user, now=clock.now(), period_from=period_from, period_to=period_to,
        diesel_usd_per_l=settings.diesel_usd_per_l,
    )  # fmt: skip
