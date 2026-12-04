"""GET /dashboard (CQ-31), /overview, /people/performance (CQ-42), /reports/equipment (CSV)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response

from app.core.auth import AuthUser, require_permission
from app.core.deps import ClockDep, SessionDep
from app.core.pagination import Page, PageParamsDep, paginate_list
from app.core.types import UtcDateTime
from app.modules.dashboard import service
from app.modules.dashboard.schemas import DashboardSummary, FuelMachineRow, OverviewSummary, PersonPerformance

router = APIRouter(tags=["dashboard"])

OverviewViewer = Annotated[AuthUser, Depends(require_permission("overview.view"))]
PeopleViewer = Annotated[AuthUser, Depends(require_permission("people.view"))]
Exporter = Annotated[AuthUser, Depends(require_permission("report.export"))]
FuelViewer = Annotated[AuthUser, Depends(require_permission("fuel.view"))]
From = Annotated[UtcDateTime | None, Query(alias="from")]
To = Annotated[UtcDateTime | None, Query(alias="to")]


@router.get("/dashboard", response_model=DashboardSummary, summary="The command dashboard (SCP-01…06)")
async def dashboard(
    user: OverviewViewer,
    session: SessionDep,
    clock: ClockDep,
    date: dt.date | None = None,
    forecast_hours: Annotated[int | None, Query(ge=1, le=24)] = None,
    section_id: str | None = None,
) -> DashboardSummary:
    return await service.dashboard(
        session, user, now=clock.now(), day=date, hours=forecast_hours, section_id=section_id
    )


@router.get("/fuel/machines", response_model=list[FuelMachineRow], summary="Each machine's fuel today (ADD-27)")
async def fuel_machines(
    user: FuelViewer, session: SessionDep, clock: ClockDep, section_id: str | None = None
) -> list[FuelMachineRow]:
    return await service.fuel_machines(session, user, now=clock.now(), section_id=section_id)


@router.get("/overview", response_model=OverviewSummary, summary="Site overview for a day")
async def overview(
    user: OverviewViewer, session: SessionDep, clock: ClockDep, date: dt.date | None = None
) -> OverviewSummary:
    return await service.overview(session, user, now=clock.now(), day=date)


@router.get("/people/performance", response_model=Page[PersonPerformance], summary="Employee performance")
async def people_performance(
    user: PeopleViewer,
    session: SessionDep,
    clock: ClockDep,
    params: PageParamsDep,
    period_from: From = None,
    period_to: To = None,
    section_id: str | None = None,
) -> Page[PersonPerformance]:
    rows = await service.people_performance(
        session, user, now=clock.now(), period_from=period_from, period_to=period_to, section_id=section_id
    )
    items, cursor = paginate_list(rows, params)
    return Page[PersonPerformance](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get(
    "/reports/equipment",
    response_class=Response,
    responses={200: {"content": {"text/csv": {}}, "description": "CSV; the first rows state the period and limit"}},
    summary="Equipment report (CSV, INV-26)",
)
async def equipment_report(
    user: Exporter,
    session: SessionDep,
    clock: ClockDep,
    format: Annotated[Literal["csv"], Query(description="Only csv")],
    period_from: From = None,
    period_to: To = None,
) -> Response:
    report = await service.equipment_report(
        session, user, now=clock.now(), period_from=period_from, period_to=period_to, format=format
    )
    return Response(
        content=report.content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{report.filename}"'},
    )
