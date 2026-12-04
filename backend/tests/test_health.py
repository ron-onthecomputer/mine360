from __future__ import annotations

from httpx import ASGITransport, AsyncClient

from app.core.clock import FixedClock
from app.core.config import Settings
from app.core.db import Database
from app.main import create_app
from tests.conftest import PINNED_NOW


async def test_healthz_reports_ok_with_the_pinned_time(client: AsyncClient) -> None:
    response = await client.get("/api/v1/healthz")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok", "time": "2026-11-28T05:00:00Z"}


async def test_healthz_is_503_when_the_database_is_unreachable(settings: Settings) -> None:
    unreachable = Database("postgresql+asyncpg://nobody:nothing@127.0.0.1:1/missing")
    app = create_app(settings, clock=FixedClock(PINNED_NOW), database=unreachable)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as http:
            response = await http.get("/api/v1/healthz")
    finally:
        await unreachable.dispose()

    assert response.status_code == 503
    assert response.json()["status"] == "degraded"
    assert response.json()["database"] == "unavailable"


async def test_openapi_document_is_served_where_contract_check_looks(client: AsyncClient) -> None:
    response = await client.get("/openapi.json")

    assert response.status_code == 200
    assert "/api/v1/healthz" in response.json()["paths"]
