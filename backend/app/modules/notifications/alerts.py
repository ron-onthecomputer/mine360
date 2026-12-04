"""The alert evaluator (spec §18): runs every 30 s; every alert has a dedupe key, so re-running it
never raises the same alert twice.

INV-14/15: when the camera that would prove it is unhealthy, the server raises a camera problem —
never an operator-delay or slow-work accusation. Estimates stay labelled as estimates.
"""

from __future__ import annotations

import asyncio
import statistics
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import Clock, local_date, local_hhmm
from app.core.db import Database
from app.core.logging import get_logger
from app.modules.cameras.models import Camera, CvObservation
from app.modules.cash.models import CashEvent, CashRequest, Receipt
from app.modules.cash.service import balances
from app.modules.deployments.models import Deployment, DeploymentEvent, OutputMeasurement, Pause
from app.modules.estimates import engine
from app.modules.identity.models import Site
from app.modules.notifications.models import Notification
from app.modules.notifications.service import notify
from app.modules.site.service import settings_row

EVALUATE_EVERY_S = 30
MEASUREMENT_GRACE = timedelta(hours=2)
CASH_AGEING = timedelta(hours=24)
SLOW_WINDOW = timedelta(minutes=30)
log = get_logger("mine360.alerts")


def _num(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(round(value, 1))


async def evaluate(session: AsyncSession, site: Site, now: datetime) -> list[Notification]:
    """Raises every alert that is due now for one site. Returns the new notifications."""
    raised: list[Notification] = []
    rules = await settings_row(session, site.id, site.tenant_id)
    day = local_date(now).isoformat()

    async def raise_once(key: str, **fields: object) -> None:
        exists = await session.scalar(select(Notification.id).where(Notification.dedupe_key == key))
        if exists is None:
            notification = await notify(
                session,
                tenant_id=site.tenant_id,
                site_id=site.id,
                now=now,
                dedupe_key=key,
                **fields,  # type: ignore[arg-type]
            )
            raised.append(notification)

    cameras = (await session.execute(select(Camera).where(Camera.site_id == site.id))).scalars().all()
    gate_healthy = any(c.purpose == "base_exit" and c.health == "ok" for c in cameras)

    # Camera health (INV-14): the problem is the camera.
    for camera in cameras:
        if camera.health in ("stale", "offline"):
            since = f" since {local_hhmm(camera.last_frame_at)}" if camera.last_frame_at else ""
            await raise_once(
                f"camera:{camera.id}:{camera.health}:{day}", kind=f"camera_{camera.health}", severity="warning",
                title=f"{camera.name} is {camera.health}",
                body=f"No frames{since}. Counts and delay alerts that depend on it are paused until it is back.",
                link=f"/cameras/{camera.id}",
            )  # fmt: skip

    deployments = (
        (
            await session.execute(
                select(Deployment).where(Deployment.site_id == site.id, Deployment.status != "cancelled")
            )
        )
        .scalars()
        .all()
    )
    for d in deployments:
        code = d.primary_equipment_code
        link = f"/deployments/{d.id}"
        if d.status == "released":
            due = d.planned_start_at + timedelta(minutes=d.departure_alert_after_min)
            departed = await session.scalar(
                select(DeploymentEvent.id).where(
                    DeploymentEvent.deployment_id == d.id, DeploymentEvent.kind == "departed"
                )
            )
            if now > due and departed is None:
                if gate_healthy:
                    await raise_once(
                        f"late_departure:{d.id}", kind="late_departure", severity="warning",
                        title=f"{code} has not left base",
                        body=f"Planned start {local_hhmm(d.planned_start_at)}; no departure recorded "
                        f"{d.departure_alert_after_min} min later.",
                        link=link, section_id=d.section_id,
                    )  # fmt: skip
                else:
                    await raise_once(
                        f"departure_unconfirmed:{d.id}", kind="departure_unconfirmed", severity="warning",
                        title=f"Cannot confirm {code} departure (gate camera down)",
                        body="The gate camera is not working, so a missing departure may not be a delay. "
                        "Check by phone or record the departure manually.",
                        link=link, section_id=d.section_id,
                    )  # fmt: skip

        if d.status == "paused":
            pause = (
                await session.execute(
                    select(Pause).where(Pause.deployment_id == d.id, Pause.ended_at.is_(None)).limit(1)
                )
            ).scalar_one_or_none()
            if pause is not None and now - pause.started_at > timedelta(minutes=rules.pause_delay_after_min):
                minutes = int((now - pause.started_at).total_seconds() // 60)
                await raise_once(
                    f"pause_long:{pause.id}", kind="pause_long", severity="warning",
                    title=f"{code} paused for {minutes} min", body=f"Reason given: {pause.reason}.",
                    link=link, section_id=d.section_id,
                )  # fmt: skip

        if d.status in ("working", "paused"):
            events = (
                (await session.execute(select(DeploymentEvent).where(DeploymentEvent.deployment_id == d.id)))
                .scalars()
                .all()
            )
            fuel = engine.fuel_estimates(
                engine.Facts(
                    snapshot=engine.Snapshot.from_dict(d.snapshot),
                    plan=engine.Plan(
                        one_way_distance_km=d.one_way_distance_km, planned_working_h=d.planned_working_h,
                        planned_idle_h=d.planned_idle_h, fuel_at_release_l=d.fuel_at_release_l,
                        fuel_check_method=d.fuel_check_method, low_fuel_warning_margin_l=d.low_fuel_warning_margin_l,
                        status=d.status,
                    ),
                    events=[engine.Event(e.kind, e.occurred_at, e.payload) for e in events],
                )
            )  # fmt: skip
            remaining = fuel.remaining_after_return_l.value or 0.0
            threshold = fuel.low_fuel_threshold_l.value or 0.0
            if remaining <= threshold + d.low_fuel_warning_margin_l:
                await raise_once(
                    f"low_fuel:{d.id}", kind="low_fuel_estimate", severity="warning",
                    title=f"{code} may run low on fuel (estimate)",
                    body=f"About {_num(remaining)} L left by the plan; low-fuel threshold {_num(threshold)} L. "
                    "Estimate: do a physical check.",
                    link=link, section_id=d.section_id,
                )  # fmt: skip

        if d.status == "working":
            scoop_camera = next(
                (c for c in cameras if c.purpose == "scoop_count" and c.assigned_equipment_code == code), None
            )
            normal = d.snapshot.get("normal_cycle_s")
            # INV-14: only with a healthy camera; otherwise the camera alert above says why.
            if scoop_camera is not None and scoop_camera.health == "ok" and normal:
                durations = [
                    v
                    for v in (
                        await session.execute(
                            select(CvObservation.cycle_duration_s)
                            .where(
                                CvObservation.deployment_id == d.id,
                                CvObservation.kind == "scoop_cycle",
                                CvObservation.status == "accepted",
                                CvObservation.observed_at >= now - SLOW_WINDOW,
                            )
                            .order_by(CvObservation.observed_at.desc())
                            .limit(10)
                        )
                    ).scalars()
                    if v is not None
                ]
                limit = float(normal) * (1 + rules.slow_cycle_threshold_pct / 100)
                if len(durations) >= 5 and statistics.median(durations) > limit:
                    hour = now.strftime("%Y%m%dT%H")
                    suffix = " From the simulated camera feed." if scoop_camera.simulated else ""
                    await raise_once(
                        f"slow_work:{d.id}:{hour}", kind="slow_work", severity="info",
                        title=f"{code} cycles slower than normal (estimate)",
                        body=f"Median {_num(statistics.median(durations))} s against a normal {_num(float(normal))} s "
                        f"over the last {len(durations)} accepted cycles.{suffix}",
                        link=link, section_id=d.section_id,
                    )  # fmt: skip

        if d.status in ("finished", "returned"):
            measurement = await session.get(OutputMeasurement, d.id)
            finished_at = await session.scalar(
                select(DeploymentEvent.occurred_at).where(
                    DeploymentEvent.deployment_id == d.id, DeploymentEvent.kind == "finished"
                )
            )
            if (
                measurement is not None
                and measurement.status == "not_yet_available"
                and finished_at is not None
                and now - finished_at > MEASUREMENT_GRACE
            ):
                await raise_once(
                    f"measurement_missing:{d.id}", kind="measurement_missing", severity="info",
                    title=f"{code}: output still not measured",
                    body=f"Not measured — {measurement.reason_if_missing}. Record it when it is available.",
                    link=link, section_id=d.section_id,
                )  # fmt: skip

    # Unexplained cash that has been out too long (INV-17).
    open_cash = (
        (
            await session.execute(
                select(CashRequest).where(
                    CashRequest.site_id == site.id, CashRequest.state.in_(("released", "partially_accounted"))
                )
            )
        )
        .scalars()
        .all()
    )
    for row in open_cash:
        released_at = await session.scalar(
            select(CashEvent.occurred_at).where(CashEvent.cash_request_id == row.id, CashEvent.kind == "released")
        )
        receipts = (await session.execute(select(Receipt).where(Receipt.cash_request_id == row.id))).scalars().all()
        verified, unexplained = balances(row, receipts)
        if released_at is not None and unexplained > 0 and now - released_at > CASH_AGEING:
            await raise_once(
                f"unexplained_cash:{row.id}", kind="unexplained_cash", severity="critical",
                title=f"{unexplained:.2f} {row.currency} unexplained",
                body=f"{row.purpose}: {row.released:.2f} released, {verified:.2f} verified, "
                f"{row.returned:.2f} returned.",
                link=f"/cash/{row.id}", section_id=row.section_id,
            )  # fmt: skip

    await session.flush()
    return raised


async def evaluate_all(session: AsyncSession, now: datetime) -> int:
    sites = (await session.execute(select(Site))).scalars().all()
    count = 0
    for site in sites:
        count += len(await evaluate(session, site, now))
    await session.commit()
    return count


async def run_forever(database: Database, clock: Clock) -> None:
    while True:
        try:
            async with database.sessionmaker() as session:
                raised = await evaluate_all(session, clock.now())
            if raised:
                log.info("alerts_raised", count=raised)
        except Exception:
            log.exception("alert_evaluation_failed")
        await asyncio.sleep(EVALUATE_EVERY_S)
