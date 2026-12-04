"""Live positions, tracks and GPS evidence (SWITCHOVER.md §3 "Live positions WebSocket").

GPS times are evidence beside the others: a base-camp exit or entry adds a `gps` deployment event
and never replaces a manual or camera one (INV-01/02).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AuthUser, load_auth_user
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.security import JwtKeys, decode_access_token
from app.modules.deployments.models import Deployment, DeploymentEvent
from app.modules.deployments.service import free_bookings
from app.modules.equipment.models import Equipment
from app.modules.identity.models import Site
from app.modules.telematics.models import GpsPoint, GpsTracker
from app.modules.telematics.schemas import LivePosition, TrackPoint

DEFAULT_TRACK_WINDOW = timedelta(minutes=15)
TRACK_MIN_STEP_S = 30
TRACK_MAX_POINTS = 2000

# Close codes the map client understands (CQ-22).
CLOSE_UNAUTHENTICATED = 4401
CLOSE_FORBIDDEN = 4403
CLOSE_UNKNOWN_SITE = 4404


# --- live positions ------------------------------------------------------------------------------


def position_view(tracker: GpsTracker, machine: Equipment) -> LivePosition | None:
    """The tracker's last fix as a LivePosition; a stale tracker shows where it was last seen."""
    if tracker.last_lat is None or tracker.last_lon is None or tracker.last_seen_at is None:
        return None
    stale = tracker.status != "ok"
    return LivePosition(
        equipment_id=machine.id,
        code=machine.code,
        category=machine.category,
        lat=tracker.last_lat,
        lon=tracker.last_lon,
        heading_deg=tracker.last_heading_deg or 0.0,
        speed_kmh=0.0 if stale else tracker.last_speed_kmh or 0.0,
        state="stale" if stale else tracker.last_state or "idle",
        operator_name=tracker.operator_name,
        state_since=(tracker.last_seen_at if stale else tracker.state_since) or tracker.last_seen_at,
        ts=tracker.last_seen_at,
    )


async def live_positions(session: AsyncSession, site_id: str) -> list[LivePosition]:
    rows = (
        await session.execute(
            select(GpsTracker, Equipment)
            .join(Equipment, Equipment.id == GpsTracker.equipment_id)
            .where(GpsTracker.site_id == site_id)
            .order_by(Equipment.code)
        )
    ).all()
    return [p for tracker, machine in rows if (p := position_view(tracker, machine)) is not None]


@dataclass(frozen=True)
class SocketDecision:
    user: AuthUser | None
    close_code: int | None
    reason: str = ""
    expires_at: datetime | None = None


async def authorize_socket(
    session: AsyncSession, *, token: str | None, site_id: str, now: datetime, keys: JwtKeys
) -> SocketDecision:
    """Who may stream a site's positions: a valid access token (4401), map.view (4403), the
    caller's own site (4404 for an unknown or foreign site)."""
    claims = decode_access_token(token, now=now, keys=keys) if token else None
    user = await load_auth_user(session, claims.user_id, claims.tenant_id) if claims else None
    if user is None:
        return SocketDecision(None, CLOSE_UNAUTHENTICATED, "Token missing or expired")
    if not user.has("map.view"):
        return SocketDecision(None, CLOSE_FORBIDDEN, "No map.view permission")
    site = await session.get(Site, site_id)
    if site is None or site.id != user.site_id:
        return SocketDecision(None, CLOSE_UNKNOWN_SITE, "Unknown site")
    return SocketDecision(user, None, expires_at=claims.expires_at if claims else None)


# --- tracks --------------------------------------------------------------------------------------


async def track(
    session: AsyncSession,
    user: AuthUser,
    equipment_id: str,
    *,
    now: datetime,
    period_from: datetime | None,
    period_to: datetime | None,
) -> list[TrackPoint]:
    """Stored fixes in [from, to), thinned to one per step so a long period stays ≤ 2000 points.
    Defaults to the last 15 minutes; never beyond now."""
    machine = await session.get(Equipment, equipment_id)
    if machine is None or machine.site_id != user.site_id:
        raise not_found("Machine")
    if user.role == "employee":
        mine = await session.scalar(
            select(Deployment.id).where(
                Deployment.primary_equipment_id == machine.id, Deployment.operator_id == user.id
            )
        )
        if mine is None:
            raise Problem("FORBIDDEN", "You can only see the track of your own machine.")
    to = min(now, period_to) if period_to is not None else now
    start = period_from if period_from is not None else to - DEFAULT_TRACK_WINDOW
    if start >= to:
        return []
    span_s = (to - start).total_seconds()
    step = max(TRACK_MIN_STEP_S, math.ceil(span_s / TRACK_MAX_POINTS / TRACK_MIN_STEP_S) * TRACK_MIN_STEP_S)
    rows = (
        await session.execute(
            select(GpsPoint.lat, GpsPoint.lon, GpsPoint.ts)
            .where(GpsPoint.equipment_id == machine.id, GpsPoint.ts >= start, GpsPoint.ts < to)
            .order_by(GpsPoint.ts)
        )
    ).all()
    points: list[TrackPoint] = []
    last_bucket: int | None = None
    for lat, lon, ts in rows:
        bucket = int(ts.timestamp() // step)
        if bucket != last_bucket:
            points.append(TrackPoint(lat=lat, lon=lon, ts=ts))
            last_bucket = bucket
    return points[:TRACK_MAX_POINTS]


# --- GPS evidence (INV-01/02) ----------------------------------------------------------------------


async def _has_gps_event(session: AsyncSession, deployment_id: str, kind: str) -> bool:
    found = await session.scalar(
        select(DeploymentEvent.id).where(
            DeploymentEvent.deployment_id == deployment_id,
            DeploymentEvent.kind == kind,
            DeploymentEvent.source == "gps",
        )
    )
    return found is not None


async def _first_event_at(session: AsyncSession, deployment_id: str, kind: str) -> datetime | None:
    return await session.scalar(
        select(DeploymentEvent.occurred_at)
        .where(DeploymentEvent.deployment_id == deployment_id, DeploymentEvent.kind == kind)
        .order_by(DeploymentEvent.occurred_at)
        .limit(1)
    )


async def record_base_camp_crossing(
    session: AsyncSession, *, equipment_id: str, exited: bool, at: datetime, now: datetime, tracker_name: str
) -> DeploymentEvent | None:
    """A base-camp exit is GPS departure evidence for the machine's released or departed deployment;
    an entry is GPS return evidence for its finished deployment. The event is added beside any
    manual or camera time (INV-02); a released deployment becomes departed, a finished one returned,
    exactly as a camera time would do it. Returns the event, or None when nothing applies."""
    statuses = ("released", "departed") if exited else ("finished",)
    deployment = (
        await session.execute(
            select(Deployment)
            .where(Deployment.primary_equipment_id == equipment_id, Deployment.status.in_(statuses))
            .order_by(Deployment.planned_start_at.desc())
            .limit(1)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if deployment is None:
        return None
    kind = "departed" if exited else "returned"
    earlier = await _first_event_at(session, deployment.id, "released" if exited else "finished")
    if earlier is None or at < earlier or await _has_gps_event(session, deployment.id, kind):
        return None
    event = DeploymentEvent(
        id=new_id(), deployment_id=deployment.id, kind=kind, occurred_at=at, recorded_at=now, source="gps",
        reported_by_id=None, reported_by_name=None, camera_observation_id=None,
        payload={"geofence": "base_camp", "tracker": tracker_name, "crossing": "exit" if exited else "entry"},
    )  # fmt: skip
    session.add(event)
    if exited and deployment.status == "released":
        deployment.status = "departed"
    if not exited and deployment.status == "finished":
        deployment.status = "returned"
        await free_bookings(session, deployment, at)
    await session.flush()
    return event
