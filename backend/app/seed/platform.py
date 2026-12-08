"""Phase 12–13 seed areas: GPS trackers with today's simulated trail, and the platform team's
view (a second trial tenant, feature flags, the last backup, and the audit history of the demo day).
Mirrors packages/mocks/src/seed.ts (platform, tenants, featureFlags) and handlers/platform.ts
(auditEntries)."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.clock import local_hhmm
from app.core.geo import region
from app.modules.cash.models import CashEvent, CashRequest
from app.modules.corrections.models import Correction
from app.modules.deployments.models import Deployment, DeploymentEvent
from app.modules.equipment.models import Equipment
from app.modules.fuel.models import FuelMovement
from app.modules.identity.models import Site, Tenant, User
from app.modules.platform.models import FeatureFlag, PlatformState
from app.modules.production.models import MaterialRecord
from app.modules.site.models import Geofence
from app.modules.telematics import routes
from app.modules.telematics.models import GpsPoint, GpsTracker
from app.seed.riverbed import SITE, TENANT, SeedClock

TRAIL = timedelta(hours=3)
TRAIL_STEP_S = 60
SILENT_FOR = timedelta(minutes=40)
KADOMA = "ten_kadoma"


def _grid(start: datetime, end: datetime, step_s: int) -> list[datetime]:
    first = (int(start.timestamp()) // step_s + 1) * step_s
    return [datetime.fromtimestamp(t, tz=end.tzinfo) for t in range(first, int(end.timestamp()) + 1, step_s)]


async def seed_telematics(session: AsyncSession, clock: SeedClock) -> None:
    """One simulated tracker per machine (INV-25) and the last three hours of its trail, so the live
    map and GET /equipment/{id}/track have data before the simulator's first tick. TT 03's tracker
    went quiet 40 min ago and is stale."""
    now = clock.now
    base_camp = [
        g for g in (await session.execute(select(Geofence.geojson).where(Geofence.kind == "base_camp"))).scalars()
    ]
    in_base_camp = region(base_camp)
    machines = {m.id: m for m in (await session.execute(select(Equipment).where(Equipment.site_id == SITE))).scalars()}
    day_start = clock.t("00:00")
    for vehicle in routes.riverbed_fleet():
        machine = machines.get(vehicle.equipment_id)
        if machine is None:
            continue
        until = now - SILENT_FOR if vehicle.silent else now
        times = _grid(max(day_start, now - TRAIL), until, TRAIL_STEP_S)
        rows: list[dict[str, Any]] = []
        for ts in times:
            fix = routes.fix_at(vehicle, ts)
            rows.append(
                {
                    "tenant_id": TENANT, "site_id": SITE, "equipment_id": machine.id, "ts": ts, "lat": fix.lat,
                    "lon": fix.lon, "heading_deg": fix.heading_deg, "speed_kmh": fix.speed_kmh, "state": fix.state,
                    "in_base_camp": in_base_camp(fix.lat, fix.lon),
                }
            )  # fmt: skip
        if rows:
            await session.execute(insert(GpsPoint).values(rows).on_conflict_do_nothing())
        last = routes.fix_at(vehicle, times[-1]) if times else routes.fix_at(vehicle, until)
        session.add(
            GpsTracker(
                id=f"trk_{machine.id.removeprefix('eq_')}", tenant_id=TENANT, site_id=SITE, equipment_id=machine.id,
                name=f"Tracker {machine.code}", status="stale" if vehicle.silent else "ok", simulated=True,
                last_seen_at=last.ts, last_lat=last.lat, last_lon=last.lon, last_heading_deg=last.heading_deg,
                last_speed_kmh=last.speed_kmh, last_state=last.state, state_since=last.state_since,
                operator_name=vehicle.operator_name,
            )
        )  # fmt: skip
    await session.flush()


FLAGS: list[tuple[str, str, str, bool, str | None]] = [
    # ADD-40: off, the Site manager clocks workers in and out. Migration 0017 also creates it (off).
    ("employee_self_clock", "Self clock-in",
     "Workers clock themselves in and out on their phones (with location). Off: the Site manager clocks them in.",
     False, None),
    ("camera_feed_simulated", "Simulated camera feed",
     "Camera observations come from the simulator until the pilot cameras are installed.", True, None),
    ("gps_route_simulator", "Simulated GPS trackers",
     "Machine positions come from the route simulator until hardware trackers are fitted.", True, None),
    ("offline_outbox", "Offline outbox",
     "Problem reports and delay notes queue on the phone when there is no signal.", True, None),
    ("live_map", "Live map", "Live machine positions on the management maps.", True, TENANT),
    ("cash_module", "Cash requests", "Cash requests, receipts and returned balances.", True, TENANT),
    ("live_map_kadoma", "Live map", "Live machine positions (trial tenant: off until trackers are fitted).",
     False, KADOMA),
    ("cv_scoop_count_model", "Camera scoop-count model", "Real computer-vision scoop counting. Roadmap.", False, None),
    ("sms_alerts", "SMS alerts", "Alerts by SMS. Roadmap.", False, None),
    ("whatsapp_alerts", "WhatsApp alerts", "Alerts by WhatsApp. Roadmap.", False, None),
    ("push_notifications", "Push notifications", "Phone push notifications. Roadmap.", False, None),
]  # fmt: skip

EVENT_LABEL = {
    "released": "released", "departed": "departure recorded", "work_started": "work start recorded",
    "paused": "paused", "resumed": "resumed", "fuel_added": "fuel added", "finished": "finish recorded",
    "returned": "return recorded", "cancelled": "release cancelled",
}  # fmt: skip


async def seed_platform(session: AsyncSession, clock: SeedClock) -> None:
    """A second (trial) tenant, the feature flags, the last nightly backup."""
    kadoma_created = clock.days_ago(6, "11:30")
    session.add(Tenant(id=KADOMA, name="Kadoma Alluvial Co-op", status="trial", created_at=kadoma_created))
    await session.flush()
    session.add(Site(id="site_kadoma", tenant_id=KADOMA, name="Kadoma East", timezone="Africa/Harare",
                     created_at=kadoma_created))  # fmt: skip
    await session.flush()
    for user_id, name, role in [
        ("usr_kad_owner", "Rutendo Chikore", "boss"),
        ("usr_kad_pm", "Garikai Sithole", "site_manager"),
        ("usr_kad_sup", "Ropafadzo Moyo", "site_manager"),
    ]:
        # No password: these people sign in on their own tenant, not in the Riverbed demo.
        session.add(User(id=user_id, tenant_id=KADOMA, site_id="site_kadoma", name=name, role=role,
                         active=True, created_at=kadoma_created))  # fmt: skip
    flag_day = clock.days_ago(5, "10:00")
    for key, name, description, enabled, tenant_id in FLAGS:
        # merge: a migration may already have created the flag (employee_self_clock, 0017).
        await session.merge(
            FeatureFlag(
                key=key, name=name, description=description, enabled=enabled,
                scope="tenant" if tenant_id else "global", tenant_id=tenant_id,
                updated_at=kadoma_created if tenant_id == KADOMA else flag_day, updated_by_name="Tendai Mhlanga",
            )
        )  # fmt: skip
    session.add(PlatformState(id=1, last_backup_at=clock.t("02:06"), updated_at=clock.t("02:06")))
    await session.flush()


async def seed_audit(session: AsyncSession, clock: SeedClock) -> None:
    """The audit trail of what people entered in the seeded day (handlers/platform.ts auditEntries)."""
    codes = {k: v for k, v in (await session.execute(select(Deployment.id, Deployment.primary_equipment_code))).all()}

    def add(at: datetime, actor_id: str | None, actor: str, action: str, target_type: str, target_id: str,
            summary: str) -> None:  # fmt: skip
        record_audit(
            session, at=at, action=action, tenant_id=TENANT, actor_id=actor_id, actor_name=actor,
            target_type=target_type, target_id=target_id, after={"summary": summary},
        )  # fmt: skip

    for e in (
        await session.execute(select(DeploymentEvent).where(DeploymentEvent.reported_by_name.is_not(None)))
    ).scalars():
        code = codes.get(e.deployment_id, e.deployment_id)
        add(e.recorded_at, e.reported_by_id, e.reported_by_name or "", f"deployment.{e.kind}", "deployment",
            e.deployment_id, f"{code}: {EVENT_LABEL.get(e.kind, e.kind)} ({e.source}) at {local_hhmm(e.occurred_at)}")  # fmt: skip
    for event, purpose in (
        await session.execute(
            select(CashEvent, CashRequest.purpose).join(CashRequest, CashRequest.id == CashEvent.cash_request_id)
        )
    ).all():
        amount = f" {event.amount:.2f} {event.currency}" if event.amount is not None else ""
        add(event.occurred_at, event.actor_id, event.actor_name, f"cash.{event.kind}", "cash_request",
            event.cash_request_id, f"{purpose}: {event.kind.replace('_', ' ')}{amount}")  # fmt: skip
    for m in (await session.execute(select(FuelMovement))).scalars():
        to = f" to {m.equipment_code}" if m.equipment_code else ""
        add(m.occurred_at, m.recorded_by_id, m.recorded_by_name, f"fuel.{m.kind}", "fuel_movement", m.id,
            f"{m.kind.replace('_', ' ')} {m.litres:g} L{to}")  # fmt: skip
    for r in (await session.execute(select(MaterialRecord))).scalars():
        add(r.occurred_at, r.confirmed_by_id, r.confirmed_by_name, "production.record", "material_record", r.id,
            f"{r.stage.replace('_', ' ')} {r.quantity:g} {r.unit} ({r.method})")  # fmt: skip
    for c in (await session.execute(select(Correction))).scalars():
        add(c.requested_at, c.requested_by_id, c.requested_by_name, "correction.request", c.target_type, c.target_id,
            f"Asked to change {c.field}: {c.reason}")  # fmt: skip
    await session.flush()
