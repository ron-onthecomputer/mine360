"""RFC 9457 Problem Details for every failure (backend/CLAUDE.md §4)."""

from __future__ import annotations

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.core.errors import Problem, field_path
from tests.conftest import idem, sign_in
from tests.factories import World

PROBLEM_KEYS = {"type", "title", "status", "code", "detail"}


async def test_unknown_routes_answer_problem_details(client: AsyncClient) -> None:
    response = await client.get("/api/v1/does-not-exist")

    assert response.status_code == 404
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body.keys() >= PROBLEM_KEYS
    assert body["code"] == "NOT_FOUND"
    assert body["type"] == "https://mine360.app/errors/not-found"
    assert "errors" not in body


async def test_wrong_method_is_405_problem(client: AsyncClient) -> None:
    response = await client.delete("/api/v1/healthz")

    assert response.status_code == 405
    assert response.json()["code"] == "METHOD_NOT_ALLOWED"


async def test_validation_errors_use_the_request_field_paths(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("supervisor"))

    response = await client.post(
        "/api/v1/_test/nested",
        json={"measurement": {"quantity": 0}, "support_equipment_ids": ["eq_1", ""]},
        headers={**session.headers, **idem()},
    )

    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "VALIDATION_ERROR"
    assert {e["field"] for e in body["errors"]} == {"measurement.quantity", "support_equipment_ids[1]"}


async def test_missing_fields_are_reported_by_name(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("supervisor"))

    response = await client.post("/api/v1/_test/nested", json={}, headers={**session.headers, **idem()})

    assert {e["field"] for e in response.json()["errors"]} == {"measurement", "support_equipment_ids"}


async def test_invalid_json_is_a_validation_error(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("supervisor"))

    response = await client.post(
        "/api/v1/_test/notes",
        content=b"{not json",
        headers={**session.headers, **idem(), "Content-Type": "application/json"},
    )

    assert response.status_code == 422
    assert response.json()["errors"] == [{"field": "", "message": "The request body is not valid JSON."}]


async def test_unexpected_errors_are_500_without_internal_details(app: FastAPI) -> None:
    async with AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False), base_url="http://testserver"
    ) as http:
        response = await http.get("/api/v1/_test/boom")

    assert response.status_code == 500
    body = response.json()
    assert body["code"] == "INTERNAL_ERROR"
    assert "secret" not in response.text
    assert "Traceback" not in response.text


def test_problem_status_comes_from_the_code_table() -> None:
    assert Problem("BOOKING_CONFLICT", "x").status == 409
    assert Problem("TANK_MISMATCH", "x").status == 422
    assert Problem("SECTION_FORBIDDEN", "x").status == 403
    assert Problem("IDEMPOTENCY_KEY_REUSED", "x").status == 422
    assert Problem("VALIDATION_ERROR", "x", status=400).status == 400


def test_field_paths() -> None:
    assert field_path(("body", "measurement", "quantity")) == "measurement.quantity"
    assert field_path(("body", "support_equipment_ids", 1)) == "support_equipment_ids[1]"
    assert field_path(("query", "limit")) == "limit"
    assert field_path(("body", "items", 0, "key")) == "items[0].key"
