"""The Executive portal (Phase 6 of addons-4.md, CQ-70): read-only summaries for executive.view."""

from __future__ import annotations

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.core.auth import AuthUser, require_permission
from app.core.deps import ClockDep, SessionDep
from app.modules.executive import service
from app.modules.executive.schemas import ExecutiveSummary, ExecutiveTrend, MachineDay

router = APIRouter(tags=["executive"])

Boss = Annotated[AuthUser, Depends(require_permission("executive.view"))]
From = Annotated[dt.date, Query(alias="from")]
To = Annotated[dt.date, Query(alias="to", description="Exclusive")]


@router.get("/executive/summary", response_model=ExecutiveSummary, summary="A day, week or month for the Boss (ADD-54)")
async def summary(user: Boss, session: SessionDep, clock: ClockDep, date_from: From, date_to: To) -> ExecutiveSummary:
    return await service.summary(session, user, date_from=date_from, date_to=date_to, now=clock.now())


@router.get("/executive/trend", response_model=ExecutiveTrend, summary="The days of a period, for trends (ADD-54)")
async def trend(user: Boss, session: SessionDep, date_from: From, date_to: To) -> ExecutiveTrend:
    return await service.trend(session, user, date_from=date_from, date_to=date_to)


@router.get("/executive/machines", response_model=MachineDay, summary="Who ran each machine on a day (ADD-55)")
async def machines(user: Boss, session: SessionDep, clock: ClockDep, date: dt.date) -> MachineDay:
    return await service.machines(session, user, day=date, now=clock.now())
