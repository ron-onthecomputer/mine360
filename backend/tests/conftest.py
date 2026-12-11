"""Test harness: a real PostgreSQL per run, one rolled-back transaction per test, a pinned clock.

TEST_DATABASE_URL (environment or backend/.env) is a login allowed to CREATE DATABASE on a local
PostgreSQL server. Each run creates a throwaway database `mine360_test_<random>` there, migrates
it to head and drops it afterwards. No Docker.
"""

from __future__ import annotations

import asyncio
import secrets
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import asyncpg
import pytest
from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient, Response
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, create_async_engine

from app.core.clock import FixedClock
from app.core.config import BACKEND_DIR, Settings
from app.core.db import Database, get_session, get_session_factory
from app.core.ids import new_id
from app.main import create_app
from app.modules.identity.models import User
from app.seed.runner import seed
from tests.factories import PASSWORD, World, make_world
from tests.support_routes import router as support_router

# 07:00 in Africa/Harare on the demo day: the guide's release time for EX 01.
PINNED_NOW = datetime(2026, 11, 28, 5, 0, tzinfo=UTC)


class _TestEnvironment(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    test_database_url: str | None = None


def _plain_dsn(url: str) -> str:
    """asyncpg.connect() wants postgresql://, not the SQLAlchemy postgresql+asyncpg:// form."""
    return make_url(url).set(drivername="postgresql").render_as_string(hide_password=False)


async def _create_database(server_url: str, name: str) -> None:
    connection = await asyncpg.connect(_plain_dsn(server_url))
    try:
        await connection.execute(f'CREATE DATABASE "{name}"')
    finally:
        await connection.close()


async def _drop_database(server_url: str, name: str) -> None:
    connection = await asyncpg.connect(_plain_dsn(server_url))
    try:
        await connection.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
    finally:
        await connection.close()


def migrate(url: str, revision: str = "head") -> None:
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))  # configparser interpolation
    config.attributes["configure_logger"] = False
    command.upgrade(config, revision)


@pytest.fixture(scope="session")
def rs256_files(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Path]:
    """A throwaway RS256 key pair as PEM files (production signs access tokens with RS256)."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    folder = tmp_path_factory.mktemp("jwt")
    private, public = folder / "jwt_private.pem", folder / "jwt_public.pem"
    private.write_bytes(
        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    )
    public.write_bytes(
        key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
    )
    return private, public


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    server_url = _TestEnvironment().test_database_url
    if not server_url:
        pytest.exit(
            "TEST_DATABASE_URL is not set. Add it to backend/.env, e.g. "
            "postgresql+asyncpg://mine360:mine360@localhost:5432/postgres (see backend/CLAUDE.md §8).",
            returncode=2,
        )
    name = f"mine360_test_{secrets.token_hex(4)}"
    asyncio.run(_create_database(server_url, name))
    url = make_url(server_url).set(database=name).render_as_string(hide_password=False)
    try:
        migrate(url)
        yield url
    finally:
        asyncio.run(_drop_database(server_url, name))


@pytest.fixture(scope="session")
async def engine(database_url: str) -> AsyncIterator[AsyncEngine]:
    engine = create_async_engine(database_url)
    yield engine
    await engine.dispose()


@pytest.fixture
async def db_session(engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    """A session inside an outer transaction that is always rolled back.

    Service code may commit: with join_transaction_mode="create_savepoint" a commit only releases
    a savepoint, so nothing a test writes survives it.
    """
    async with engine.connect() as connection:
        transaction = await connection.begin()
        session = AsyncSession(bind=connection, join_transaction_mode="create_savepoint", expire_on_commit=False)
        try:
            yield session
        finally:
            await session.close()
            await transaction.rollback()


@pytest.fixture
def clock() -> FixedClock:
    return FixedClock(PINNED_NOW)


@pytest.fixture
def settings(database_url: str, tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        env="test",
        database_url=database_url,
        seed_demo=False,
        simulators=False,
        weather_provider="none",
        upload_dir=tmp_path / "uploads",
    )


@pytest.fixture
def app(settings: Settings, clock: FixedClock, engine: AsyncEngine, db_session: AsyncSession) -> FastAPI:
    application = create_app(settings, clock=clock, database=Database(engine=engine))
    application.include_router(support_router)

    async def _session() -> AsyncIterator[AsyncSession]:
        yield db_session

    application.dependency_overrides[get_session] = _session

    @asynccontextmanager
    async def _shared() -> AsyncIterator[AsyncSession]:
        yield db_session  # WebSocket handlers' short sessions share the test transaction

    application.dependency_overrides[get_session_factory] = lambda: _shared
    return application


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[AsyncClient]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as http:
        yield http


@pytest.fixture
async def world(db_session: AsyncSession, clock: FixedClock) -> World:
    return await make_world(db_session, clock.now())


@pytest.fixture
async def riverbed(db_session: AsyncSession, clock: FixedClock, settings: Settings) -> AsyncSession:
    """The full Riverbed demo seed, for the pinned day (rolled back after the test)."""
    await seed(db_session, clock, settings)
    return db_session


async def demo_sign_in(client: AsyncClient, alias: str, *, app: str = "management") -> SignedIn:
    """Signs in a seeded demo user by alias ("manager", "farai", …) with password "demo"."""
    response = await client.post(
        "/api/v1/auth/login", json={"phone_or_email": alias, "password": "demo"}, headers={"X-Client-App": app}
    )
    assert response.status_code == 200, response.text
    client.cookies.clear()
    cookie = set_cookie_value(response, f"refresh_{app}") or ""
    return SignedIn(access_token=response.json()["access_token"], refresh_cookie=cookie, cookie_name=f"refresh_{app}")


# --- helpers -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class SignedIn:
    access_token: str
    refresh_cookie: str
    cookie_name: str

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.access_token}"}


def set_cookie_value(response: Response, name: str) -> str | None:
    """The value a Set-Cookie header gives `name` ('' when it clears it), or None if absent."""
    for header in response.headers.get_list("set-cookie"):
        cookie_name, _, rest = header.partition("=")
        if cookie_name.strip() == name:
            return rest.split(";", 1)[0].strip().strip('"')
    return None


async def sign_in(client: AsyncClient, user: User, *, app: str = "management") -> SignedIn:
    response = await client.post(
        "/api/v1/auth/login",
        json={"phone_or_email": user.email, "password": PASSWORD},
        headers={"X-Client-App": app},
    )
    assert response.status_code == 200, response.text
    client.cookies.clear()  # tests send cookies explicitly
    cookie_name = f"refresh_{app}"
    cookie = set_cookie_value(response, cookie_name)
    assert cookie, response.headers
    return SignedIn(access_token=response.json()["access_token"], refresh_cookie=cookie, cookie_name=cookie_name)


def idem(key: str | None = None) -> dict[str, str]:
    return {"Idempotency-Key": key or new_id()}


def late_clock(clock: FixedClock, hhmm: str = "23:30") -> None:
    """Moves the pinned demo day to a later wall-clock time in Harare."""
    from app.core.clock import local_time

    clock.set(local_time(PINNED_NOW.date(), hhmm))
