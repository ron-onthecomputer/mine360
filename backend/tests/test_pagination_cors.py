"""Cursor pagination ({items, next_cursor, limit_applied}) and CORS for the four apps."""

from __future__ import annotations

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.clock import FixedClock
from app.core.errors import Problem
from app.core.pagination import decode_cursor, encode_cursor
from tests.conftest import sign_in
from tests.factories import World

AUDIT = "/api/v1/_test/audit"


async def test_pages_walk_every_row_once_newest_first(
    client: AsyncClient, world: World, db_session: AsyncSession, clock: FixedClock
) -> None:
    base = clock.now()
    for minute in (1, 2, 2, 3, 4):  # two rows share a timestamp: the id breaks the tie
        record_audit(db_session, at=base + timedelta(minutes=minute), action="test.page", tenant_id=world.tenant_id)
    await db_session.flush()
    session = await sign_in(client, world.user("manager"))

    seen: list[int] = []
    cursor: str | None = None
    pages = 0
    while True:
        params: dict[str, str | int] = {"limit": 2, "action": "test.page"}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get(AUDIT, params=params, headers=session.headers)).json()
        assert body["limit_applied"] == 2
        seen.extend(item["id"] for item in body["items"])
        pages += 1
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert pages == 3
    assert len(seen) == len(set(seen)) == 5
    times = [
        item["at"]
        for item in (
            await client.get(AUDIT, params={"limit": 10, "action": "test.page"}, headers=session.headers)
        ).json()["items"]
    ]
    assert times == sorted(times, reverse=True)
    assert all(t.endswith("Z") for t in times)


async def test_limit_is_capped_at_200(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("manager"))

    response = await client.get(AUDIT, params={"limit": 201}, headers=session.headers)

    assert response.status_code == 422
    assert response.json()["errors"][0]["field"] == "limit"


async def test_a_bad_cursor_is_a_field_error(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("manager"))

    response = await client.get(AUDIT, params={"cursor": "not-a-cursor"}, headers=session.headers)

    assert response.status_code == 422
    assert response.json()["errors"] == [{"field": "cursor", "message": "Invalid cursor"}]


def test_cursor_round_trip_keeps_types(clock: FixedClock) -> None:
    assert decode_cursor(encode_cursor(clock.now(), 42)) == (clock.now(), 42)
    assert decode_cursor(encode_cursor("EX 01", "eq_1")) == ("EX 01", "eq_1")
    with pytest.raises(Problem):
        decode_cursor(encode_cursor("x", "y")[:-3] + "!!!")


# --- CORS --------------------------------------------------------------------------------------


async def test_preflight_from_an_app_origin_is_allowed_with_credentials(client: AsyncClient) -> None:
    response = await client.options(
        "/api/v1/auth/refresh",
        headers={
            "Origin": "http://localhost:5172",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "idempotency-key,x-client-app,authorization,content-type",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5172"
    assert response.headers["access-control-allow-credentials"] == "true"
    assert response.headers["access-control-max-age"] == "600"
    allowed = response.headers["access-control-allow-headers"].lower()
    for header in ("idempotency-key", "x-client-app", "authorization", "content-type"):
        assert header in allowed


async def test_other_origins_get_no_cors_grant(client: AsyncClient) -> None:
    response = await client.options(
        "/api/v1/auth/refresh",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )

    assert "access-control-allow-origin" not in response.headers


async def test_responses_expose_the_replay_and_download_headers(client: AsyncClient) -> None:
    response = await client.get("/api/v1/healthz", headers={"Origin": "http://localhost:5173"})

    exposed = response.headers["access-control-expose-headers"].lower()
    assert "idempotent-replayed" in exposed
    assert "content-disposition" in exposed
