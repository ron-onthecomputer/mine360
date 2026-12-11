"""Runs the demo seed: idempotent, refuses production, optional full reset."""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

import app.models  # noqa: F401  (every table on Base.metadata)
from app.core.clock import Clock
from app.core.config import Settings
from app.core.db import Base, Database
from app.core.logging import get_logger
from app.core.storage import LocalStorage
from app.modules.identity.models import Tenant
from app.seed import additions, operations, platform, riverbed
from app.seed import planning as planning_seed
from app.seed import stockpiles as stockpiles_seed
from app.seed.riverbed import SeedClock

log = get_logger("mine360.seed")

# Areas in dependency order; later phases append theirs.
AREAS: list[tuple[str, Callable[[AsyncSession, SeedClock], Awaitable[None]]]] = [
    ("identity", riverbed.seed_identity),
    ("site", riverbed.seed_site),
    ("equipment_and_shifts", riverbed.seed_equipment_and_shifts),
    ("deployments", riverbed.seed_deployments),
    ("planning", planning_seed.seed_planning),
    ("fuel", operations.seed_fuel),
    ("cash", operations.seed_cash),
    ("stockpiles", stockpiles_seed.seed_stockpiles),
    ("production_and_corrections", operations.seed_production),
    ("wash_plant", additions.seed_wash_plant),
    ("hire", additions.seed_hire),
    ("kitchen", additions.seed_kitchen),
    ("payroll", additions.seed_payroll),
    ("weather", additions.seed_weather),
    ("field_work", operations.seed_field),
    ("crew", operations.seed_crew),
    ("finance", operations.seed_finance),
    ("notifications", operations.seed_notifications),
    ("telematics", platform.seed_telematics),
    ("platform", platform.seed_platform),
    ("audit", platform.seed_audit),
]


class SeedRefused(RuntimeError):
    pass


def assert_allowed(settings: Settings) -> None:
    if settings.env == "production":
        raise SeedRefused("The demo seed never runs in production (demo users and password 'demo').")


async def is_seeded(session: AsyncSession) -> bool:
    return (await session.get(Tenant, riverbed.TENANT)) is not None


async def wipe(session: AsyncSession) -> None:
    """Empties every application table (keeps the schema and alembic_version)."""
    tables = ", ".join(f'"{table.name}"' for table in Base.metadata.sorted_tables)
    await session.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))


async def seed(session: AsyncSession, clock: Clock, settings: Settings, *, reset: bool = False) -> bool:
    """Seeds the Riverbed world. Returns False when it was already there (and reset is False)."""
    assert_allowed(settings)
    if reset:
        await wipe(session)
    elif await is_seeded(session):
        return False
    seed_clock = SeedClock(clock.now(), storage=LocalStorage(settings.upload_dir))
    for name, area in AREAS:
        await area(session, seed_clock)
        log.info("seeded", area=name)
    await session.commit()
    return True


async def ensure_seeded(database: Database, clock: Clock, settings: Settings) -> None:
    """On startup with SEED_DEMO=true: seed an empty database once."""
    if not settings.seed_demo or settings.env == "production":
        return
    async with database.sessionmaker() as session:
        if (await session.execute(select(Tenant.id).limit(1))).first() is not None:
            return
        await seed(session, clock, settings)
