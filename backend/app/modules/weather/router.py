"""Weather (additions.md Phase 9, CONTRACT-PROPOSAL CQ-79)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.clock import local_date
from app.core.deps import ClockDep, SessionDep, SettingsDep
from app.core.idempotency import IdempotencyDep
from app.modules.weather import service
from app.modules.weather.provider import ForecastProvider, provider_for
from app.modules.weather.schemas import (
    ConfirmSiteLocationRequest,
    CreateWeatherAssessmentRequest,
    SiteLocationOut,
    WeatherAssessmentOut,
    WeatherForecast,
)

router = APIRouter(tags=["weather"])

Reader = Annotated[AuthUser, Depends(require_permission("overview.view", "shift.view", "executive.view"))]
SiteAdmin = Annotated[AuthUser, Depends(require_permission("settings.manage"))]
Planner = Annotated[AuthUser, Depends(require_permission("shift.plan"))]


def forecast_provider(settings: SettingsDep) -> ForecastProvider:
    """The configured provider; tests override this dependency with a fake."""
    return provider_for(settings.weather_provider)


ProviderDep = Annotated[ForecastProvider, Depends(forecast_provider)]


@router.get("/weather/location", response_model=SiteLocationOut, summary="The forecast point (ADD-79)")
async def get_location(user: Reader, session: SessionDep) -> SiteLocationOut:
    return await service.get_location(session, user)


@router.put("/weather/location", response_model=SiteLocationOut, summary="Confirm or correct the forecast point")
async def confirm_location(
    body: ConfirmSiteLocationRequest, request: Request, user: SiteAdmin, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> SiteLocationOut:  # fmt: skip
    result = await service.confirm_location(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/weather/forecast", response_model=WeatherForecast, summary="The forecast, fetched by the server")
async def get_forecast(user: Reader, session: SessionDep, clock: ClockDep, provider: ProviderDep) -> WeatherForecast:
    return await service.forecast(session, user, provider, clock.now())


@router.get("/weather/assessments", response_model=list[WeatherAssessmentOut], summary="A day's assessments")
async def list_assessments(
    user: Reader, session: SessionDep, clock: ClockDep, day: Annotated[dt.date | None, Query(alias="date")] = None
) -> list[WeatherAssessmentOut]:
    return await service.list_assessments(session, user, day or local_date(clock.now()))


@router.post(
    "/weather/assessments",
    response_model=WeatherAssessmentOut,
    status_code=status.HTTP_201_CREATED,
    summary="Record an assessment and the decision",
)
async def create_assessment(
    body: CreateWeatherAssessmentRequest, request: Request, user: Planner, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> WeatherAssessmentOut:  # fmt: skip
    result = await service.create_assessment(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
