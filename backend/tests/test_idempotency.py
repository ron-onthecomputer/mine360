"""Idempotency-Key (INV-09), ported from packages/mocks/src/rules.test.ts and behaviour.test.ts."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.audit import AuditLog
from app.core.clock import FixedClock
from app.core.config import Settings
from app.core.db import Database
from app.core.idempotency import IdempotencyRecord, idempotency, purge_expired
from app.main import create_app
from app.modules.identity.models import RefreshToken, Section, Site, Tenant, User, UserSection
from tests.conftest import idem, sign_in
from tests.factories import World, make_world
from tests.support_routes import router as support_router

NOTES = "/api/v1/_test/notes"


async def _note_count(session: AsyncSession, user_id: str) -> int:
    count = await session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.actor_id == user_id, AuditLog.action == "test.note")
    )
    return int(count or 0)


async def test_mutating_requests_need_the_header(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("supervisor"))

    response = await client.post(NOTES, json={"text": "a"}, headers=session.headers)

    assert response.status_code == 400
    assert response.json()["code"] == "VALIDATION_ERROR"
    assert "Idempotency-Key" in response.json()["detail"]


async def test_same_key_and_body_replays_without_a_second_write(
    client: AsyncClient, world: World, db_session: AsyncSession
) -> None:
    session = await sign_in(client, world.user("supervisor"))
    headers = {**session.headers, **idem("key-1")}

    first = await client.post(NOTES, json={"text": "pump down", "fail": False}, headers=headers)
    # Same body with keys in a different order counts as the same submission.
    again = await client.post(
        NOTES, content=b'{"fail": false, "text": "pump down"}', headers={**headers, "Content-Type": "application/json"}
    )

    assert first.status_code == 201
    assert "idempotent-replayed" not in first.headers
    assert again.status_code == 201
    assert again.json() == first.json()
    assert again.headers["idempotent-replayed"] == "true"
    assert await _note_count(db_session, world.user("supervisor").id) == 1


async def test_same_key_with_a_different_body_is_rejected(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("supervisor"))
    headers = {**session.headers, **idem("key-2")}
    await client.post(NOTES, json={"text": "one"}, headers=headers)

    response = await client.post(NOTES, json={"text": "two"}, headers=headers)

    assert response.status_code == 422
    assert response.json()["code"] == "IDEMPOTENCY_KEY_REUSED"


async def test_a_rejected_submission_is_not_stored_and_can_be_fixed_and_resent(
    client: AsyncClient, world: World, db_session: AsyncSession
) -> None:
    session = await sign_in(client, world.user("supervisor"))
    headers = {**session.headers, **idem("key-3")}

    rejected = await client.post(NOTES, json={"text": "x", "fail": True}, headers=headers)
    fixed = await client.post(NOTES, json={"text": "x"}, headers=headers)

    assert rejected.status_code == 422
    assert fixed.status_code == 201
    assert "idempotent-replayed" not in fixed.headers
    assert await _note_count(db_session, world.user("supervisor").id) == 1


async def test_keys_are_scoped_per_user(client: AsyncClient, world: World) -> None:
    farai = await sign_in(client, world.user("supervisor"))
    blessing = await sign_in(client, world.user("supervisor_south"))

    one = await client.post(NOTES, json={"text": "n"}, headers={**farai.headers, **idem("shared")})
    two = await client.post(NOTES, json={"text": "n"}, headers={**blessing.headers, **idem("shared")})

    assert one.status_code == two.status_code == 201
    assert one.json()["id"] != two.json()["id"]
    assert "idempotent-replayed" not in two.headers


async def test_keys_expire_after_the_ttl(client: AsyncClient, world: World, clock: FixedClock) -> None:
    session = await sign_in(client, world.user("supervisor"))
    first = await client.post(NOTES, json={"text": "n"}, headers={**session.headers, **idem("old")})

    clock.advance(timedelta(days=30))
    session = await sign_in(client, world.user("supervisor"))
    later = await client.post(NOTES, json={"text": "n"}, headers={**session.headers, **idem("old")})

    assert later.status_code == 201
    assert later.json()["id"] != first.json()["id"]


async def test_purge_removes_only_expired_keys(
    client: AsyncClient, world: World, clock: FixedClock, db_session: AsyncSession
) -> None:
    session = await sign_in(client, world.user("supervisor"))
    await client.post(NOTES, json={"text": "old"}, headers={**session.headers, **idem("old")})
    clock.advance(timedelta(days=29))
    session = await sign_in(client, world.user("supervisor"))
    await client.post(NOTES, json={"text": "new"}, headers={**session.headers, **idem("new")})
    clock.advance(timedelta(days=1))

    removed = await purge_expired(db_session, now=clock.now(), ttl_days=30)

    assert removed == 1
    keys = (await db_session.execute(select(IdempotencyRecord.key))).scalars().all()
    assert list(keys) == ["new"]


def _mutating_routes_without_idempotency(app: FastAPI) -> list[str]:
    def uses_idempotency(route: APIRoute) -> bool:
        stack = list(route.dependant.dependencies)
        while stack:
            dependency = stack.pop()
            if dependency.call is idempotency:
                return True
            stack.extend(dependency.dependencies)
        return False

    missing = []
    for route in app.routes:
        if not isinstance(route, APIRoute) or not route.path.startswith("/api/v1/"):
            continue
        if route.path.startswith("/api/v1/auth/"):
            continue  # sign-in endpoints carry no Idempotency-Key (the client skips them)
        methods = route.methods or set()
        if methods & {"POST", "PUT", "PATCH", "DELETE"} and not uses_idempotency(route):
            missing.append(f"{sorted(methods)} {route.path}")
    return missing


def test_every_mutating_endpoint_requires_an_idempotency_key(settings: Settings) -> None:
    """INV-09 guard: fails when a new POST/PUT/PATCH/DELETE route forgets IdempotencyDep."""
    assert _mutating_routes_without_idempotency(create_app(settings)) == []


def test_the_guard_notices_a_route_without_the_dependency(settings: Settings) -> None:
    app = create_app(settings)
    app.include_router(support_router)

    @app.post("/api/v1/_test/unguarded")
    async def unguarded() -> None:
        return None

    assert _mutating_routes_without_idempotency(app) == ["['POST'] /api/v1/_test/unguarded"]


# --- concurrency (real, committed transactions) --------------------------------------------------


@pytest.fixture
async def committed(engine: AsyncEngine, clock: FixedClock) -> AsyncIterator[World]:
    """A world committed to the test database (concurrent requests need separate sessions)."""
    async with AsyncSession(engine, expire_on_commit=False) as session:
        world = await make_world(session, clock.now())
        await session.commit()
    yield world
    user_ids = [u.id for u in world.users.values()]
    async with AsyncSession(engine) as session:
        await session.execute(delete(IdempotencyRecord).where(IdempotencyRecord.user_id.in_(user_ids)))
        await session.execute(delete(AuditLog).where(AuditLog.tenant_id == world.tenant_id))
        await session.execute(delete(RefreshToken).where(RefreshToken.user_id.in_(user_ids)))
        await session.execute(delete(UserSection).where(UserSection.user_id.in_(user_ids)))
        await session.execute(delete(User).where(User.tenant_id == world.tenant_id))
        await session.execute(delete(Section).where(Section.tenant_id == world.tenant_id))
        await session.execute(delete(Site).where(Site.tenant_id == world.tenant_id))
        await session.execute(delete(Tenant).where(Tenant.id == world.tenant_id))
        await session.commit()


async def test_concurrent_retries_with_one_key_write_once(
    settings: Settings, clock: FixedClock, engine: AsyncEngine, committed: World
) -> None:
    app = create_app(settings, clock=clock, database=Database(engine=engine))
    app.include_router(support_router)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as http:
        session = await sign_in(http, committed.user("supervisor"))
        headers = {**session.headers, **idem("race")}

        responses = await asyncio.gather(*(http.post(NOTES, json={"text": "race"}, headers=headers) for _ in range(5)))

    assert {r.status_code for r in responses} == {201}
    assert len({r.json()["id"] for r in responses}) == 1
    assert sum(1 for r in responses if r.headers.get("idempotent-replayed") == "true") == 4
    async with AsyncSession(engine) as check:
        assert await _note_count(check, committed.user("supervisor").id) == 1
