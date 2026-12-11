"""ADD-79: the forecast provider. Open-Meteo (free, no key) is called by the server, never the
browser, and its answer is cached for an hour per point. With no provider or a failed call the
forecast says why; planning still works. Tests swap the provider through `forecast_provider`.
"""

from __future__ import annotations

import asyncio
import json
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from app.core.logging import get_logger
from app.modules.weather.schemas import ForecastDay

log = get_logger("mine360.weather")
CACHE_FOR = timedelta(hours=1)
OPEN_METEO = "https://api.open-meteo.com/v1/forecast"
# additions.md §L: a seven-day forecast (today and the six days after it).
FORECAST_DAYS = 7
DAILY = "temperature_2m_min,temperature_2m_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max"


@dataclass(frozen=True)
class Fetched:
    provider: str
    fetched_at: datetime
    days: list[ForecastDay]


class ForecastProvider(Protocol):
    name: str | None

    async def daily(self, lat: float, lon: float, now: datetime) -> Fetched: ...


class NoProvider:
    """WEATHER_PROVIDER=none: the forecast is unavailable and says so."""

    name: str | None = None

    async def daily(self, lat: float, lon: float, now: datetime) -> Fetched:
        raise LookupError("No weather provider is set up")


def _num(values: list[Any], i: int) -> float | None:
    value = values[i] if i < len(values) else None
    return float(value) if value is not None else None


def parse_open_meteo(payload: dict[str, Any]) -> list[ForecastDay]:
    daily = payload.get("daily") or {}
    days = []
    for i, day in enumerate(daily.get("time") or []):
        days.append(
            ForecastDay(
                date=day,
                temp_min_c=_num(daily.get("temperature_2m_min") or [], i),
                temp_max_c=_num(daily.get("temperature_2m_max") or [], i),
                precipitation_mm=_num(daily.get("precipitation_sum") or [], i),
                precipitation_probability_pct=_num(daily.get("precipitation_probability_max") or [], i),
                wind_max_kmh=_num(daily.get("wind_speed_10m_max") or [], i),
            )
        )
    return days


class OpenMeteo:
    """Open-Meteo, seven days ahead in Africa/Harare (additions.md §L), cached an hour per point. Free and
    accurate (it blends the national weather models, ECMWF among them) with no API key; its free tier is
    for non-commercial use, so production needs its paid plan or another provider behind ForecastProvider."""

    name: str | None = "Open-Meteo"

    def __init__(self) -> None:
        self._cache: dict[tuple[float, float], Fetched] = {}

    def _get(self, lat: float, lon: float) -> dict[str, Any]:
        query = urllib.parse.urlencode(
            {
                "latitude": lat,
                "longitude": lon,
                "daily": DAILY,
                "timezone": "Africa/Harare",
                "forecast_days": FORECAST_DAYS,
            }
        )
        with urllib.request.urlopen(f"{OPEN_METEO}?{query}", timeout=6) as response:  # noqa: S310 (fixed https URL)
            data: dict[str, Any] = json.loads(response.read().decode("utf-8"))
            return data

    async def daily(self, lat: float, lon: float, now: datetime) -> Fetched:
        key = (round(lat, 4), round(lon, 4))
        cached = self._cache.get(key)
        if cached is not None and now - cached.fetched_at < CACHE_FOR:
            return cached
        payload = await asyncio.to_thread(self._get, lat, lon)
        fetched = Fetched(provider="Open-Meteo", fetched_at=now, days=parse_open_meteo(payload))
        self._cache[key] = fetched
        return fetched


_open_meteo = OpenMeteo()


def provider_for(setting: str) -> ForecastProvider:
    return _open_meteo if setting == "open-meteo" else NoProvider()
