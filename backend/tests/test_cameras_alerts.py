"""Phase 10: cameras and review (INV-02, INV-25), notifications, the alert engine (INV-14/15, INV-17)
and the simulated camera feed."""

from __future__ import annotations

import random
from datetime import timedelta

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock, local_time
from app.modules.cameras import simulator
from app.modules.cameras.models import Camera, CvObservation
from app.modules.identity.models import Site
from app.modules.notifications import alerts
from app.modules.notifications.models import Notification
from tests.conftest import PINNED_NOW, demo_sign_in, idem, late_clock

DAY = PINNED_NOW.date()


async def _site(session: AsyncSession) -> Site:
    site = await session.get(Site, "site_riverbed")
    assert site is not None
    return site


async def _set_health(session: AsyncSession, camera_id: str, health: str) -> None:
    camera = await session.get(Camera, camera_id)
    assert camera is not None
    camera.health = health
    await session.flush()


# --- cameras and observations ----------------------------------------------------------------------


async def test_cameras_are_listed_as_simulated(client: AsyncClient, riverbed: AsyncSession) -> None:
    """INV-25: the MVP's camera feed is simulated and says so."""
    pm = await demo_sign_in(client, "manager")

    cameras = (await client.get("/api/v1/cameras", headers=pm.headers)).json()["items"]

    assert {c["id"]: c["health"] for c in cameras} == {
        "cam_ex01": "ok", "cam_ex02": "stale", "cam_gate": "ok", "cam_stockpile": "offline",
    }  # fmt: skip
    assert all(c["simulated"] for c in cameras)


async def test_observation_filters(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    review = (
        await client.get("/api/v1/cv/observations", params={"status": "needs_review", "limit": 200}, headers=pm.headers)
    ).json()["items"]
    slow = (
        await client.get("/api/v1/cv/observations", params={"slow": "true", "limit": 200}, headers=pm.headers)
    ).json()

    assert {o["id"] for o in review} >= {"obs_gate_tt03", "obs_ex01_q1"}
    assert all(o["status"] == "needs_review" for o in review)
    # CQ-38: slower than normal (60 s) by more than 25 % → over 75 s.
    assert slow["items"]
    assert all(o["kind"] == "scoop_cycle" and o["cycle_duration_s"] > 75 for o in slow["items"])


async def test_an_accepted_gate_observation_adds_a_camera_departure(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    """INV-02: the camera time is added beside the others, with its observation."""
    late_clock(clock)
    riverbed.add(
        CvObservation(
            id="obs_fl01_gate", tenant_id="ten_riverbed", camera_id="cam_gate", kind="departure",
            observed_at=local_time(DAY, "15:02"), received_at=local_time(DAY, "15:02"), equipment_code=None,
            confidence=0.61, status="needs_review", late=False, simulated=True,
        )
    )  # fmt: skip
    await riverbed.flush()
    pm = await demo_sign_in(client, "manager")

    no_machine = await client.post(
        "/api/v1/cv/observations/obs_fl01_gate/review", json={"decision": "accepted"}, headers={**pm.headers, **idem()}
    )
    accepted = await client.post(
        "/api/v1/cv/observations/obs_fl01_gate/review",
        json={"decision": "accepted", "equipment_id": "eq_fl01"},
        headers={**pm.headers, **idem()},
    )
    again = await client.post(
        "/api/v1/cv/observations/obs_fl01_gate/review", json={"decision": "rejected"}, headers={**pm.headers, **idem()}
    )
    deployment = (await client.get("/api/v1/deployments/dep_fl01", headers=pm.headers)).json()
    timeline = (await client.get("/api/v1/deployments/dep_fl01/timeline", headers=pm.headers)).json()

    assert no_machine.json()["errors"] == [{"field": "equipment_id", "message": "Choose the machine"}]
    assert accepted.json()["status"] == "accepted"
    assert accepted.json()["equipment_code"] == "FL 01"
    assert again.status_code == 409
    assert deployment["status"] == "departed"
    departure = next(e for e in timeline if e["kind"] == "departed")
    assert departure["source"] == "camera"
    assert departure["camera_observation_id"] == "obs_fl01_gate"
    assert departure["reported_by_name"] is None


# --- notifications --------------------------------------------------------------------------------


async def test_notifications_respect_role_and_section(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tinashe = await demo_sign_in(client, "employee", app="employee")
    nyasha = await demo_sign_in(client, "cashier")

    everything = {
        n["id"]
        for n in (await client.get("/api/v1/notifications", params={"limit": 50}, headers=pm.headers)).json()["items"]
    }
    north = {
        n["id"]
        for n in (await client.get("/api/v1/notifications", params={"limit": 50}, headers=farai.headers)).json()[
            "items"
        ]
    }
    cashier = {
        n["id"]
        for n in (await client.get("/api/v1/notifications", params={"limit": 50}, headers=nyasha.headers)).json()[
            "items"
        ]
    }
    employee = (await client.get("/api/v1/notifications", headers=tinashe.headers)).json()["items"]

    assert "ntf_11" not in everything  # addressed to the cashier role
    assert "ntf_11" in cashier
    # ADD-37: every Site manager is site-wide, so Farai sees the South pit alerts too.
    assert "ntf_01" in everything and "ntf_01" in north
    assert "ntf_04" in north
    assert employee == []


async def test_acknowledging_keeps_the_first_ack(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    pm = await demo_sign_in(client, "manager")

    first = await client.post("/api/v1/notifications/ntf_03/ack", headers={**pm.headers, **idem()})
    clock.advance(timedelta(minutes=5))
    pm = await demo_sign_in(client, "manager")
    second = await client.post("/api/v1/notifications/ntf_03/ack", headers={**pm.headers, **idem()})

    assert first.json()["acked_at"] == "2026-11-28T05:00:00Z"
    assert second.json()["acked_at"] == "2026-11-28T05:00:00Z"
    stored = await riverbed.get(Notification, "ntf_03")
    assert stored is not None and stored.acked_by_name == "Tatenda Moyo"


# --- the alert engine ------------------------------------------------------------------------------


async def test_alerts_are_raised_once(riverbed: AsyncSession, clock: FixedClock) -> None:
    site = await _site(riverbed)

    first = await alerts.evaluate(riverbed, site, clock.now())
    second = await alerts.evaluate(riverbed, site, clock.now())

    # Only the stockpile camera is new at 07:00 (EX 02's stale camera was already reported).
    assert [n.kind for n in first] == ["camera_offline"]
    assert second == []


async def test_late_departure_and_unexplained_cash_later_in_the_day(riverbed: AsyncSession, clock: FixedClock) -> None:
    late_clock(clock)

    raised = {n.kind: n for n in await alerts.evaluate(riverbed, await _site(riverbed), clock.now())}

    assert raised["late_departure"].title == "FL 01 has not left base"
    # $40 released yesterday 15:05 with no receipt: over 24 h → critical (INV-17).
    assert raised["unexplained_cash"].severity == "critical"
    assert raised["unexplained_cash"].title == "40.00 USD unexplained"


async def test_a_dead_gate_camera_means_no_delay_accusation(riverbed: AsyncSession, clock: FixedClock) -> None:
    """INV-14: a missing departure with the gate camera down is a camera problem, not a delay."""
    late_clock(clock)
    await _set_health(riverbed, "cam_gate", "offline")

    kinds = {n.kind for n in await alerts.evaluate(riverbed, await _site(riverbed), clock.now())}

    assert "late_departure" not in kinds
    assert "departure_unconfirmed" in kinds


async def test_slow_work_is_only_reported_with_a_healthy_camera(riverbed: AsyncSession, clock: FixedClock) -> None:
    """INV-14: EX 02's camera is stale, so slow cycles raise nothing until it is healthy again."""
    now = clock.now() + timedelta(hours=5)  # 12:00, EX 02 working
    clock.set(now)
    for i in range(8):
        riverbed.add(
            CvObservation(
                id=f"obs_slow_{i}", tenant_id="ten_riverbed", camera_id="cam_ex02", kind="scoop_cycle",
                observed_at=now - timedelta(minutes=2 * i), received_at=now, equipment_code="EX 02", confidence=0.9,
                status="accepted", cycle_duration_s=120, late=False, simulated=True, deployment_id="dep_ex02",
            )
        )  # fmt: skip
    await riverbed.flush()
    site = await _site(riverbed)

    while_stale = {n.kind for n in await alerts.evaluate(riverbed, site, now)}
    await _set_health(riverbed, "cam_ex02", "ok")
    healthy = {n.kind: n for n in await alerts.evaluate(riverbed, site, now)}

    assert "slow_work" not in while_stale
    assert healthy["slow_work"].title == "EX 02 cycles slower than normal (estimate)"
    assert "simulated camera feed" in healthy["slow_work"].body


# --- the simulated camera feed --------------------------------------------------------------------


async def test_the_simulator_adds_cycles_only_for_healthy_simulated_cameras(
    riverbed: AsyncSession, clock: FixedClock
) -> None:
    now = clock.now() + timedelta(hours=5)

    async def ex02_cycles() -> int:
        return int(
            await riverbed.scalar(
                select(func.count()).select_from(CvObservation).where(CvObservation.deployment_id == "dep_ex02")
            )
            or 0
        )

    before = await ex02_cycles()
    stale = await simulator.tick(riverbed, now, random.Random(1))
    await _set_health(riverbed, "cam_ex02", "ok")
    healthy = await simulator.tick(riverbed, now, random.Random(1))

    assert stale == 0
    assert healthy > 0
    assert await ex02_cycles() == before + healthy
    newest = (
        await riverbed.execute(
            select(CvObservation)
            .where(CvObservation.deployment_id == "dep_ex02")
            .order_by(CvObservation.observed_at.desc())
            .limit(1)
        )
    ).scalar_one()
    assert newest.simulated is True
    assert newest.observed_at <= now
