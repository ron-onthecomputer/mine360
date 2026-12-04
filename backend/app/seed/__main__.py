"""uv run python -m app.seed [--reset]"""

from __future__ import annotations

import argparse
import asyncio
import sys

from app.core.clock import SystemClock
from app.core.config import get_settings
from app.core.db import Database
from app.seed.runner import SeedRefused, seed


async def _main(reset: bool) -> int:
    settings = get_settings()
    database = Database(settings.database_url)
    try:
        async with database.sessionmaker() as session:
            done = await seed(session, SystemClock(), settings, reset=reset)
    except SeedRefused as exc:
        print(f"Refused: {exc}", file=sys.stderr)
        return 2
    finally:
        await database.dispose()
    print("Seeded the Riverbed demo world." if done else "Already seeded (use --reset to rebuild it).")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed the Riverbed demo data (never in production).")
    parser.add_argument("--reset", action="store_true", help="empty every table first, then seed")
    sys.exit(asyncio.run(_main(parser.parse_args().reset)))


main()
