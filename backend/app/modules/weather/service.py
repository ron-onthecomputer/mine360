"""Weather (ADD-79): the forecast point, the forecast and the Site manager's assessments.

Mock: packages/mocks/src/handlers/weather.ts (CQ-79). The point is the base camp until a Site manager
confirms it. Weather can suggest a change; the Site manager decides and that decision is recorded.
Nothing is cancelled automatically.
"""

from __future__ import annotations

import datetime as dt
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.errors import Problem
from app.core.ids import new_id
from app.core.logging import get_logger
from app.modules.shifts.models import Shift
from app.modules.weather.models import SiteLocation, WeatherAssessment
from app.modules.weather.provider import ForecastProvider
from app.modules.weather.schemas import (
    ConfirmSiteLocationRequest,
    CreateWeatherAssessmentRequest,
    SiteLocationOut,
    WeatherAssessmentOut,
    WeatherForecast,
)

log = get_logger("mine360.weather")
# The base camp on the site map: the forecast point until a Site manager confirms it (additions.md §A).
BASE_CAMP = (-17.1, 31.05)


async def _location(session: AsyncSession, user: AuthUser) -> SiteLocation:
    row = await session.get(SiteLocation, user.site_id)
    if row is None:
        row = SiteLocation(
            site_id=user.site_id, tenant_id=user.tenant_id, lat=BASE_CAMP[0], lon=BASE_CAMP[1], source="base_camp"
        )
    return row


def _location_view(row: SiteLocation) -> SiteLocationOut:
    return SiteLocationOut(
        lat=row.lat, lon=row.lon, source=row.source,
        confirmed_by_name=row.confirmed_by_name, confirmed_at=row.confirmed_at,
    )  # fmt: skip


async def get_location(session: AsyncSession, user: AuthUser) -> SiteLocationOut:
    return _location_view(await _location(session, user))


async def confirm_location(
    session: AsyncSession, user: AuthUser, body: ConfirmSiteLocationRequest, *, now: datetime, app: str | None
) -> SiteLocationOut:
    row = await session.get(SiteLocation, user.site_id, with_for_update=True)
    before = _location_view(row).model_dump(mode="json") if row else None
    if row is None:
        row = SiteLocation(site_id=user.site_id, tenant_id=user.tenant_id)
        session.add(row)
    row.lat, row.lon, row.source = body.lat, body.lon, "confirmed"
    row.confirmed_by_name, row.confirmed_at = user.name, now
    record_audit(
        session, at=now, action="weather.location", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="site", target_id=user.site_id, before=before, after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return _location_view(row)


async def forecast(session: AsyncSession, user: AuthUser, provider: ForecastProvider, now: datetime) -> WeatherForecast:
    location = _location_view(await _location(session, user))
    if provider.name is None:
        return WeatherForecast(
            available=False, provider=None, simulated=False, location=location, fetched_at=None, period_from=None,
            period_to=None, reason="Forecast unavailable: no weather provider is set up", days=[],
        )  # fmt: skip
    try:
        fetched = await provider.daily(location.lat, location.lon, now)
    except Exception as exc:
        log.warning("weather_forecast_failed", error=str(exc))
        return WeatherForecast(
            available=False, provider=provider.name, simulated=False, location=location, fetched_at=None,
            period_from=None, period_to=None, reason=f"Forecast unavailable: {provider.name} could not be reached",
            days=[],
        )  # fmt: skip
    days = fetched.days
    return WeatherForecast(
        available=bool(days), provider=fetched.provider, simulated=False, location=location,
        fetched_at=fetched.fetched_at, period_from=days[0].date if days else None,
        period_to=days[-1].date if days else None,
        reason=None if days else f"Forecast unavailable: {fetched.provider} gave no days", days=days,
    )  # fmt: skip


def _view(row: WeatherAssessment) -> WeatherAssessmentOut:
    return WeatherAssessmentOut(
        id=row.id, date=row.date, shift_id=row.shift_id, assessment=row.assessment,
        note=row.note, decision=row.decision, recorded_by_name=row.recorded_by_name, recorded_at=row.recorded_at,
    )  # fmt: skip


async def list_assessments(session: AsyncSession, user: AuthUser, date: dt.date) -> list[WeatherAssessmentOut]:
    rows = await session.execute(
        select(WeatherAssessment)
        .where(WeatherAssessment.site_id == user.site_id, WeatherAssessment.date == date)
        .order_by(WeatherAssessment.recorded_at.desc())
    )
    return [_view(r) for r in rows.scalars()]


async def create_assessment(
    session: AsyncSession, user: AuthUser, body: CreateWeatherAssessmentRequest, *, now: datetime, app: str | None
) -> WeatherAssessmentOut:
    if body.shift_id is not None:
        shift = await session.get(Shift, body.shift_id)
        if shift is None or shift.site_id != user.site_id or shift.date != body.date:
            raise Problem("VALIDATION_ERROR", "No such shift that day.", [("shift_id", "No such shift that day")])
    note = (body.note or "").strip() or None
    if body.assessment != "suitable" and note is None:
        raise Problem(
            "VALIDATION_ERROR", "Say what you see.", [("note", "Say what you see (rain, flooding, lightning…)")]
        )
    row = WeatherAssessment(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, date=body.date, shift_id=body.shift_id,
        assessment=body.assessment, note=note, decision=(body.decision or "").strip() or None,
        recorded_by_id=user.id, recorded_by_name=user.name, recorded_at=now,
    )  # fmt: skip
    session.add(row)
    record_audit(
        session, at=now, action="weather.assessment", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="weather_assessment", target_id=row.id,
        after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return _view(row)
