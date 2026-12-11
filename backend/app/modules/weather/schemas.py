"""Wire models mirroring packages/schemas/src/weather.ts (CONTRACT-PROPOSAL, CQ-79)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.types import UtcDateTime

Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]
Assessment = Literal["suitable", "caution", "not_suitable"]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]


class SiteLocationOut(BaseModel):
    lat: Latitude
    lon: Longitude
    source: Literal["base_camp", "confirmed"]
    confirmed_by_name: str | None
    confirmed_at: UtcDateTime | None


class ConfirmSiteLocationRequest(BaseModel):
    lat: Latitude
    lon: Longitude


class ForecastDay(BaseModel):
    date: dt.date
    temp_min_c: float | None
    temp_max_c: float | None
    precipitation_mm: Annotated[float, Field(ge=0)] | None
    precipitation_probability_pct: Annotated[float, Field(ge=0, le=100)] | None
    wind_max_kmh: Annotated[float, Field(ge=0)] | None


class WeatherForecast(BaseModel):
    available: bool
    provider: str | None
    simulated: bool
    location: SiteLocationOut
    fetched_at: UtcDateTime | None
    period_from: dt.date | None
    period_to: dt.date | None
    reason: str | None
    days: list[ForecastDay]


class WeatherAssessmentOut(BaseModel):
    id: str
    date: dt.date
    shift_id: str | None
    assessment: Assessment
    note: str | None
    decision: str | None
    recorded_by_name: str
    recorded_at: UtcDateTime


class CreateWeatherAssessmentRequest(BaseModel):
    date: dt.date
    shift_id: str | None = None
    assessment: Assessment
    note: Note | None = None
    decision: Note | None = None
