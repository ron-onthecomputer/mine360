"""Server-side GPS route simulator (SIMULATORS=true; port of packages/mocks/src/gps).

Every simulated tracker reports on a 5 s grid. Each tick stores the fixes since the tracker was last
seen (gaps after a restart are back-filled on a coarser grid), updates the tracker's last fix,
publishes the new positions to the site's channel and turns base-camp exits and entries into GPS
evidence (INV-02). A silent tracker (TT 03 in the demo) reports nothing and stays stale.
Everything it produces is labelled simulated (INV-25).
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.broadcaster import Broadcaster, positions_channel
from app.core.clock import Clock
from app.core.db import Database
from app.core.geo import region
from app.core.logging import get_logger
from app.modules.deployments.models import Deployment
from app.modules.equipment.models import Equipment
from app.modules.site.models import Geofence
from app.modules.telematics import routes
from app.modules.telematics.models import GpsPoint, GpsTracker
from app.modules.telematics.service import position_view, record_base_camp_crossing

REPORT_EVERY_S = 5
BACKFILL_STEP_S = 30
BACKFILL_LIMIT = timedelta(hours=6)
LIVE_GAP = timedelta(minutes=10)
STALE_AFTER = timedelta(minutes=10)
ACTIVE = ("released", "departed", "working", "paused", "finished")
log = get_logger("mine360.simulator.gps")

FLEET = {v.equipment_id: v for v in routes.riverbed_fleet()}


def _grid(start: datetime, now: datetime, step_s: int) -> list[datetime]:
    """Report times on a step grid in (start, now]."""
    first = (int(start.timestamp()) // step_s + 1) * step_s
    last = int(now.timestamp())
    return [datetime.fromtimestamp(t, tz=now.tzinfo) for t in range(first, last + 1, step_s)]


async def _operator(session: AsyncSession, equipment_id: str, fallback: str) -> str:
    name = await session.scalar(
        select(Deployment.operator_name)
        .where(Deployment.primary_equipment_id == equipment_id, Deployment.status.in_(ACTIVE))
        .order_by(Deployment.planned_start_at.desc())
        .limit(1)
    )
    return name or fallback


async def tick(session: AsyncSession, now: datetime, broadcaster: Broadcaster | None = None) -> int:
    """Advances every simulated tracker to `now`. Returns the number of fixes stored."""
    stored = 0
    trackers = (
        (await session.execute(select(GpsTracker).where(GpsTracker.simulated.is_(True)).with_for_update()))
        .scalars()
        .all()
    )
    base_camps: dict[str, Callable[[float, float], bool]] = {}
    outgoing: dict[str, list[dict[str, Any]]] = {}
    for tracker in trackers:
        vehicle = FLEET.get(tracker.equipment_id)
        if vehicle is None or vehicle.silent:
            continue
        if tracker.site_id not in base_camps:
            base_camps[tracker.site_id] = region(
                list(
                    (
                        await session.execute(
                            select(Geofence.geojson).where(
                                Geofence.site_id == tracker.site_id, Geofence.kind == "base_camp"
                            )
                        )
                    ).scalars()
                )
            )
        in_base_camp = base_camps[tracker.site_id]

        start = tracker.last_seen_at or now - BACKFILL_LIMIT
        start = max(start, now - BACKFILL_LIMIT)
        live = now - start <= LIVE_GAP
        times = _grid(start, now, REPORT_EVERY_S if live else BACKFILL_STEP_S)
        if not times:
            continue
        previous_inside = await session.scalar(
            select(GpsPoint.in_base_camp)
            .where(GpsPoint.equipment_id == tracker.equipment_id, GpsPoint.ts <= start)
            .order_by(GpsPoint.ts.desc())
            .limit(1)
        )
        rows: list[dict[str, Any]] = []
        fix = None
        for ts in times:
            fix = routes.fix_at(vehicle, ts)
            inside = in_base_camp(fix.lat, fix.lon)
            if previous_inside is not None and inside != previous_inside:
                await record_base_camp_crossing(
                    session, equipment_id=tracker.equipment_id, exited=not inside, at=ts, now=now,
                    tracker_name=tracker.name,
                )  # fmt: skip
            previous_inside = inside
            rows.append(
                {
                    "tenant_id": tracker.tenant_id, "site_id": tracker.site_id, "equipment_id": tracker.equipment_id,
                    "ts": ts, "lat": fix.lat, "lon": fix.lon, "heading_deg": fix.heading_deg,
                    "speed_kmh": fix.speed_kmh, "state": fix.state, "in_base_camp": inside,
                }
            )  # fmt: skip
        for chunk in range(0, len(rows), 1000):
            await session.execute(
                insert(GpsPoint)
                .values(rows[chunk : chunk + 1000])
                .on_conflict_do_nothing(index_elements=["equipment_id", "ts"])
            )
        stored += len(rows)
        assert fix is not None
        tracker.status = "ok"
        tracker.last_seen_at = fix.ts
        tracker.last_lat, tracker.last_lon = fix.lat, fix.lon
        tracker.last_heading_deg, tracker.last_speed_kmh = fix.heading_deg, fix.speed_kmh
        tracker.last_state, tracker.state_since = fix.state, fix.state_since
        tracker.operator_name = await _operator(session, tracker.equipment_id, vehicle.operator_name)
        machine = await session.get(Equipment, tracker.equipment_id)
        if machine is not None:
            position = position_view(tracker, machine)
            if position is not None:
                outgoing.setdefault(tracker.site_id, []).append(position.model_dump(mode="json"))

    # Trackers that stopped reporting (the silent one, or any after a long outage) are stale.
    await session.execute(
        update(GpsTracker)
        .where(GpsTracker.status == "ok", GpsTracker.last_seen_at < now - STALE_AFTER)
        .values(status="stale")
    )
    await session.commit()
    if broadcaster is not None:
        for site_id, messages in outgoing.items():
            for message in messages:
                await broadcaster.publish(positions_channel(site_id), message)
    return stored


async def run_forever(database: Database, clock: Clock, broadcaster: Broadcaster) -> None:
    while True:
        try:
            async with database.sessionmaker() as session:
                await tick(session, clock.now(), broadcaster)
        except Exception:
            log.exception("gps_simulator_failed")
        await asyncio.sleep(REPORT_EVERY_S)
