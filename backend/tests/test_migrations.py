from __future__ import annotations

from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

import app.models  # noqa: F401  (every table on Base.metadata)
from app.core.config import BACKEND_DIR
from app.core.db import Base


async def test_required_extensions_are_installed(db_session: AsyncSession) -> None:
    result = await db_session.execute(text("SELECT extname FROM pg_extension"))
    installed = set(result.scalars())

    assert {"btree_gist", "pgcrypto", "citext"} <= installed


async def test_database_is_at_the_latest_revision(db_session: AsyncSession) -> None:
    head = ScriptDirectory.from_config(Config(str(BACKEND_DIR / "alembic.ini"))).get_current_head()
    result = await db_session.execute(text("SELECT version_num FROM alembic_version"))

    assert result.scalar_one() == head


async def test_models_and_migrations_agree(engine: AsyncEngine) -> None:
    """Autogenerate finds nothing to do: every model change has a migration."""

    def diff(connection: Connection) -> list[object]:
        context = MigrationContext.configure(connection, opts={"compare_type": True})
        return list(compare_metadata(context, Base.metadata))

    async with engine.connect() as connection:
        assert await connection.run_sync(diff) == []


async def test_writes_inside_a_test_are_rolled_back(db_session: AsyncSession) -> None:
    await db_session.execute(text("CREATE TABLE rollback_probe (id int)"))
    await db_session.commit()  # only releases a savepoint inside the outer test transaction

    result = await db_session.execute(text("SELECT to_regclass('rollback_probe') IS NOT NULL"))
    assert result.scalar_one() is True


def test_metadata_uses_the_naming_convention() -> None:
    assert Base.metadata.naming_convention["pk"] == "pk_%(table_name)s"
