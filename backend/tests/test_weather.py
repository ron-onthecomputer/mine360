"""additions.md Phase 9 (CQ-79): the same rules as packages/mocks/src/weather.test.ts.

The server calls the forecast provider (never the browser) and caches it for an hour; a failed or
missing provider says "Forecast unavailable" and planning still works. Tests use a fake provider.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock
from app.modules.weather.provider import Fetched, OpenMeteo, parse_open_meteo
from app.modules.weather.router import forecast_provider
from tests.conftest import SignedIn, demo_sign_in, idem

TODAY = "2026-11-28"


async def call(client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


PAYLOAD = {
    "daily": {
        "time": ["2026-11-28", "2026-11-29", "2026-11-30"],
        "temperature_2m_min": [16.1, 17.0, 15.2],
        "temperature_2m_max": [29.4, 27.0, 26.1],
        "precipitation_sum": [0.0, 4.2, 12.5],
        "precipitation_probability_max": [10, 60, 85],
        "wind_speed_10m_max": [14.0, 22.3, 30.1],
    }
}


class CountingOpenMeteo(OpenMeteo):
    """Open-Meteo without the network: counts calls so the hour's cache can be checked."""

    def __init__(self) -> None:
        super().__init__()
        self.calls = 0

    def _get(self, lat: float, lon: float) -> dict[str, Any]:
        self.calls += 1
        return PAYLOAD


class Failing:
    name: str | None = "Open-Meteo"

    async def daily(self, lat: float, lon: float, now: datetime) -> Fetched:
        raise OSError("network down")


async def test_without_a_provider_the_forecast_is_unavailable_and_the_point_is_the_base_camp(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")

    status, forecast = await call(client, boss, "GET", "/weather/forecast")

    assert status == 200, forecast
    assert (forecast["available"], forecast["days"], forecast["simulated"]) == (False, [], False)
    assert forecast["reason"] == "Forecast unavailable: no weather provider is set up"
    assert (forecast["location"]["source"], forecast["location"]["lat"], forecast["location"]["lon"]) == (
        "base_camp", -17.1, 31.05,
    )  # fmt: skip


async def test_open_meteo_is_parsed_and_cached_for_an_hour(
    app: FastAPI, client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    provider = CountingOpenMeteo()
    app.dependency_overrides[forecast_provider] = lambda: provider
    manager = await demo_sign_in(client, "manager")

    _, first = await call(client, manager, "GET", "/weather/forecast")
    _, second = await call(client, manager, "GET", "/weather/forecast")
    clock.advance(timedelta(minutes=61))
    # The access token lasts 10 minutes: sign in again an hour later.
    later = await demo_sign_in(client, "manager")
    await call(client, later, "GET", "/weather/forecast")

    assert (first["available"], first["provider"], first["period_from"], first["period_to"]) == (
        True, "Open-Meteo", "2026-11-28", "2026-11-30",
    )  # fmt: skip
    assert first["days"][1] == {
        "date": "2026-11-29", "temp_min_c": 17.0, "temp_max_c": 27.0, "precipitation_mm": 4.2,
        "precipitation_probability_pct": 60, "wind_max_kmh": 22.3,
    }  # fmt: skip
    assert second["fetched_at"] == first["fetched_at"]
    assert provider.calls == 2


async def test_a_failed_call_says_unavailable(app: FastAPI, client: AsyncClient, riverbed: AsyncSession) -> None:
    app.dependency_overrides[forecast_provider] = Failing
    manager = await demo_sign_in(client, "manager")

    _, forecast = await call(client, manager, "GET", "/weather/forecast")

    assert (forecast["available"], forecast["reason"]) == (
        False,
        "Forecast unavailable: Open-Meteo could not be reached",
    )


async def test_a_site_manager_confirms_the_point_and_records_an_assessment_with_a_decision(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss", app="executive")

    _, point = await call(client, manager, "PUT", "/weather/location", {"lat": -17.0921, "lon": 31.0617})
    _, no_note = await call(client, manager, "POST", "/weather/assessments", {"date": TODAY, "assessment": "caution"})
    status, made = await call(
        client, manager, "POST", "/weather/assessments",
        {"date": TODAY, "shift_id": "shf_2026_11_28", "assessment": "not_suitable",
         "note": "Lightning over the north pit", "decision": "Stop the pit until 15:00"},
    )  # fmt: skip
    _, wrong_shift = await call(
        client, manager, "POST", "/weather/assessments",
        {"date": TODAY, "shift_id": "shf_2026_11_27", "assessment": "suitable"},
    )  # fmt: skip
    by_boss, _ = await call(client, boss, "POST", "/weather/assessments", {"date": TODAY, "assessment": "suitable"})
    _, listed = await call(client, manager, "GET", f"/weather/assessments?date={TODAY}")

    assert (point["source"], point["confirmed_by_name"]) == ("confirmed", "Tatenda Moyo")
    assert no_note["errors"][0]["field"] == "note"
    assert status == 201, made
    assert (made["assessment"], made["decision"], made["recorded_by_name"]) == (
        "not_suitable", "Stop the pit until 15:00", "Tatenda Moyo",
    )  # fmt: skip
    assert wrong_shift["errors"][0]["field"] == "shift_id"
    assert by_boss == 403
    assert [a["assessment"] for a in listed] == ["not_suitable", "suitable"]


def test_open_meteo_keeps_missing_values_missing() -> None:
    days = parse_open_meteo({"daily": {"time": ["2026-11-28"], "temperature_2m_max": [None]}})

    assert (days[0].temp_max_c, days[0].precipitation_mm) == (None, None)
