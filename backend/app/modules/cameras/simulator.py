"""Simulated camera feed (SIMULATORS=true). Everything it writes is marked simulated (INV-25).

While a deployment is working, its healthy simulated scoop camera produces accepted scoop cycles
of 56–85 s (like the mock's scripted feed); healthy simulated cameras keep their last frame fresh.
Stale, offline or uncalibrated cameras produce nothing, so no figure pretends they work (INV-14).
"""

from __future__ import annotations

import asyncio
import random
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import Clock
from app.core.db import Database
from app.core.ids import new_id
from app.core.logging import get_logger
from app.modules.cameras.models import Camera, CvObservation
from app.modules.deployments.models import Deployment, DeploymentEvent

TICK_S = 10
MAX_CYCLES_PER_TICK = 20
log = get_logger("mine360.simulator.cameras")


async def tick(session: AsyncSession, now: datetime, rng: random.Random) -> int:
    """Advances the simulated feed to `now`. Returns the number of cycles added."""
    await session.execute(
        update(Camera).where(Camera.simulated.is_(True), Camera.health == "ok").values(last_frame_at=now)
    )
    working = (
        await session.execute(
            select(Deployment, Camera)
            .join(
                Camera,
                (Camera.site_id == Deployment.site_id)
                & (Camera.assigned_equipment_code == Deployment.primary_equipment_code)
                & (Camera.purpose == "scoop_count"),
            )
            .where(Deployment.status == "working", Camera.simulated.is_(True), Camera.health == "ok")
        )
    ).all()
    added = 0
    for deployment, camera in working:
        last = await session.scalar(
            select(CvObservation.observed_at)
            .where(CvObservation.deployment_id == deployment.id, CvObservation.kind == "scoop_cycle")
            .order_by(CvObservation.observed_at.desc())
            .limit(1)
        )
        if last is None:
            last = await session.scalar(
                select(DeploymentEvent.occurred_at)
                .where(
                    DeploymentEvent.deployment_id == deployment.id,
                    DeploymentEvent.kind.in_(("work_started", "resumed")),
                )
                .order_by(DeploymentEvent.occurred_at.desc())
                .limit(1)
            )
        if last is None:
            continue
        cursor = last
        for _ in range(MAX_CYCLES_PER_TICK):
            duration = 56 + rng.randrange(30)
            if cursor + timedelta(seconds=duration) > now:
                break
            cursor = cursor + timedelta(seconds=duration)
            session.add(
                CvObservation(
                    id=new_id(), tenant_id=deployment.tenant_id, camera_id=camera.id, kind="scoop_cycle",
                    observed_at=cursor, received_at=now, equipment_code=deployment.primary_equipment_code,
                    confidence=round(0.82 + rng.random() * 0.16, 2), status="accepted", cycle_duration_s=duration,
                    late=False, simulated=True, deployment_id=deployment.id,
                )
            )  # fmt: skip
            added += 1
    await session.commit()
    return added


async def run_forever(database: Database, clock: Clock) -> None:
    rng = random.Random()  # noqa: S311  (simulation, not security)
    while True:
        try:
            async with database.sessionmaker() as session:
                await tick(session, clock.now(), rng)
        except Exception:
            log.exception("camera_simulator_failed")
        await asyncio.sleep(TICK_S)
