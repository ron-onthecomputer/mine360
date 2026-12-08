"""Phase 5 demo data (mock: packages/mocks/src/seed.ts, "stockpiles and the gate"): two piles, the gate
guard's taps today and yesterday, and the wash plant's two days."""

from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.stockpiles.models import Stockpile, TripCount, WashPlantRun
from app.seed.riverbed import SITE, TENANT, SeedClock

GUARD = ("usr_kudzai", "Kudzai Nhamo")
HG1 = ("pile_hg1", "HG-1 North high grade")
LG1 = ("pile_lg1", "LG-1 South low grade")


async def seed_stockpiles(session: AsyncSession, clock: SeedClock) -> None:
    t, y = clock.t, clock.y
    created = clock.days_ago(10, "08:00")
    for (pile_id, name), grade in ((HG1, "high"), (LG1, "low")):
        session.add(
            Stockpile(
                id=pile_id, tenant_id=TENANT, site_id=SITE, name=name, grade=grade, active=True,
                created_by_id="usr_tatenda", created_by_name="Tatenda Moyo", created_at=created,
            )
        )  # fmt: skip
    await session.flush()

    def tap(n: str, pile: str, at: datetime, kind: str = "trip", reverses: str | None = None) -> None:
        session.add(
            TripCount(
                id=f"trip_{n}", tenant_id=TENANT, site_id=SITE, client_id=f"seed-{n}", pile_id=pile, kind=kind,
                reverses_id=reverses, tapped_at=at, recorded_at=at + timedelta(seconds=2), counted_by_id=GUARD[0],
                counted_by_name=GUARD[1],
            )
        )  # fmt: skip

    # ADD-49: HG-1 gets 26 trips today (one mistaken tap undone), LG-1 10; HG-1 24 yesterday.
    for i in range(26):
        tap(f"hg_{i}", HG1[0], t("08:20") + timedelta(minutes=i * 11))
    mistake = t("08:20") + timedelta(minutes=22, seconds=40)
    tap("hg_mistake", HG1[0], mistake)
    await session.flush()
    tap("hg_mistake_undo", HG1[0], mistake + timedelta(seconds=25), "undo", "trip_hg_mistake")
    for i in range(10):
        tap(f"lg_{i}", LG1[0], t("09:00") + timedelta(minutes=i * 18))
    for i in range(24):
        tap(f"y_hg_{i}", HG1[0], y("08:30") + timedelta(minutes=i * 12))
    # ADD-47: the wash plant's days.
    for run_id, day, fed, hours, gold, note, at in (
        ("wr_y", clock.yesterday, 470, 8.5, 31, None, y("18:35")),
        ("wr_today", clock.today, 520, 9.5, 36, "Trommel screen changed at 11:00", t("18:05")),
    ):
        session.add(
            WashPlantRun(
                id=run_id, tenant_id=TENANT, site_id=SITE, date=day, source_pile_id=HG1[0], tonnes_fed=fed,
                hours_run=hours, gold_g=gold, note=note, recorded_by_id="usr_tatenda", recorded_by_name="Tatenda Moyo",
                recorded_at=at,
            )
        )  # fmt: skip
    await session.flush()
