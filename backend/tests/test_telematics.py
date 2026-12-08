"""Phase 12: the live positions WebSocket (close codes, snapshot first), the GPS route simulator,
GPS evidence beside manual times (INV-01/02, INV-25) and GET /equipment/{id}/track."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.broadcaster import InProcessBroadcaster, positions_channel
from app.core.clock import FixedClock, local_time
from app.core.config import Settings
from app.core.geo import contains
from app.core.logging import TokenRedactionFilter, redact_tokens
from app.modules.deployments.models import Deployment
from app.modules.site.models import Geofence
from app.modules.telematics import routes, simulator
from app.modules.telematics.models import GpsPoint, GpsTracker
from app.modules.telematics.router import positions_socket
from app.modules.telematics.service import record_base_camp_crossing
from tests.conftest import PINNED_NOW, demo_sign_in, idem

DAY = PINNED_NOW.date()


class FakeSocket:
    """Just enough of starlette's WebSocket for the positions endpoint."""

    def __init__(self, token: str | None) -> None:
        self.query_params = {"token": token} if token else {}
        self.accepted = False
        self.closed: int | None = None
        self.sent: list[dict[str, Any]] = []
        self.incoming: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.changed = asyncio.Event()

    async def accept(self) -> None:
        self.accepted = True

    async def close(self, code: int = 1000, reason: str | None = None) -> None:
        self.closed = code

    async def send_json(self, data: dict[str, Any]) -> None:
        self.sent.append(data)
        self.changed.set()

    async def wait_sent(self, count: int) -> None:
        async with asyncio.timeout(2):
            while len(self.sent) < count:
                self.changed.clear()
                await self.changed.wait()

    async def receive(self) -> dict[str, Any]:
        return await self.incoming.get()


def _sessions(session: AsyncSession) -> Any:
    @asynccontextmanager
    async def factory() -> AsyncIterator[AsyncSession]:
        yield session

    return factory


async def _open(
    socket: FakeSocket, site_id: str, session: AsyncSession, clock: FixedClock, settings: Settings,
    broadcaster: InProcessBroadcaster,
) -> None:  # fmt: skip
    await positions_socket(socket, site_id, _sessions(session), clock, settings, broadcaster)  # type: ignore[arg-type]


# --- WebSocket ------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("alias", "site", "code"),
    [(None, "site_riverbed", 4401), ("cashier", "site_riverbed", 4403), ("manager", "site_nowhere", 4404)],
)
async def test_socket_close_codes(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock, settings: Settings,
    alias: str | None, site: str, code: int,
) -> None:  # fmt: skip
    """CQ-22: accepted first, then closed with a code the map client understands."""
    token = (await demo_sign_in(client, alias)).access_token if alias else None
    socket = FakeSocket(token)

    await _open(socket, site, riverbed, clock, settings, InProcessBroadcaster())

    assert socket.accepted
    assert socket.closed == code
    assert socket.sent == []


async def test_expired_token_is_refused(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock, settings: Settings
) -> None:
    token = (await demo_sign_in(client, "manager")).access_token
    clock.set(PINNED_NOW + timedelta(seconds=settings.jwt_access_ttl + 1))
    socket = FakeSocket(token)

    await _open(socket, "site_riverbed", riverbed, clock, settings, InProcessBroadcaster())

    assert socket.closed == 4401


async def test_first_message_is_a_snapshot_then_updates(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock, settings: Settings
) -> None:
    token = (await demo_sign_in(client, "manager")).access_token
    broadcaster = InProcessBroadcaster()
    socket = FakeSocket(token)
    task = asyncio.create_task(_open(socket, "site_riverbed", riverbed, clock, settings, broadcaster))

    await socket.wait_sent(1)
    assert broadcaster.connections == 1
    update = {"type": "position", "equipment_id": "eq_ex01", "code": "EX 01"}
    await broadcaster.publish(positions_channel("site_riverbed"), update)
    await socket.wait_sent(2)
    await socket.incoming.put({"type": "websocket.disconnect", "code": 1000})
    await asyncio.wait_for(task, 2)

    snapshot = socket.sent[0]
    assert snapshot["type"] == "snapshot"
    states = {p["code"]: p["state"] for p in snapshot["items"]}
    assert set(states) == {"EX 01", "EX 02", "FL 01", "TT 01", "TT 02", "TT 03"}
    assert states["TT 03"] == "stale"
    assert all(p["type"] == "position" and p["ts"].endswith("Z") for p in snapshot["items"])
    assert socket.sent[1] == update
    assert broadcaster.connections == 0


def test_tokens_never_reach_the_log() -> None:
    line = '127.0.0.1:5000 - "WebSocket /ws/sites/site_riverbed/positions?token=eyJhbGciOi.x.y" [accepted]'
    record = logging.LogRecord("uvicorn.error", logging.INFO, __file__, 1, "%s", (line,), None)

    TokenRedactionFilter().filter(record)

    assert "eyJ" not in record.getMessage()
    assert "?token=[redacted]" in record.getMessage()
    assert redact_tokens("/x?a=1&token=abc") == "/x?a=1&token=[redacted]"


# --- simulator ---------------------------------------------------------------------------------------


async def test_simulator_stores_fixes_publishes_and_leaves_the_silent_tracker_stale(
    riverbed: AsyncSession, clock: FixedClock
) -> None:
    broadcaster = InProcessBroadcaster()
    now = PINNED_NOW + timedelta(seconds=60)
    before = await riverbed.scalar(select(func.count()).select_from(GpsPoint))

    async with broadcaster.subscribe(positions_channel("site_riverbed")) as subscription:
        stored = await simulator.tick(riverbed, now, broadcaster)
        published = [await asyncio.wait_for(subscription.get(), 1) for _ in range(5)]
    again = await simulator.tick(riverbed, now, broadcaster)

    after = await riverbed.scalar(select(func.count()).select_from(GpsPoint))
    assert stored > 0 and after == (before or 0) + stored
    assert again == 0  # nothing new, nothing duplicated (unique equipment_id, ts)
    assert {m["code"] for m in published} == {"EX 01", "EX 02", "FL 01", "TT 01", "TT 02"}
    ex01 = await riverbed.get(GpsTracker, "trk_ex01")
    tt03 = await riverbed.get(GpsTracker, "trk_tt03")
    assert ex01 is not None and ex01.status == "ok" and ex01.last_seen_at == now
    assert tt03 is not None and tt03.status == "stale"
    assert tt03.simulated and ex01.simulated  # INV-25


def _exit_time(vehicle: routes.SimVehicle, fence: dict[str, Any], after: datetime) -> datetime:
    """The first 5 s report time after `after` when the vehicle leaves the fence."""
    ts = after
    inside = contains(fence, *_pos(vehicle, ts))
    for _ in range(int(vehicle.routine.period_s // 5) + 2):
        ts += timedelta(seconds=5)
        now_inside = contains(fence, *_pos(vehicle, ts))
        if inside and not now_inside:
            return ts
        inside = now_inside
    raise AssertionError("the routine never leaves the fence")


def _pos(vehicle: routes.SimVehicle, ts: datetime) -> tuple[float, float]:
    fix = routes.fix_at(vehicle, ts)
    return fix.lat, fix.lon


async def test_a_base_camp_exit_adds_gps_departure_beside_the_manual_one(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock, monkeypatch: pytest.MonkeyPatch
) -> None:
    """INV-01/02: the GPS time is added; the supervisor's manual departure stays."""
    vehicle = routes.SimVehicle("eq_fl01", "Tafadzwa Chirwa", routes.compile_routine(routes.excavator_routine()), 3300)
    monkeypatch.setitem(simulator.FLEET, "eq_fl01", vehicle)
    fence = await riverbed.scalar(select(Geofence.geojson).where(Geofence.id == "gf_base_camp"))
    assert fence is not None
    exit_at = _exit_time(vehicle, fence, local_time(DAY, "15:00"))
    clock.set(exit_at + timedelta(seconds=20))
    farai = await demo_sign_in(client, "farai", app="supervisor")
    manual = await client.post(
        "/api/v1/deployments/dep_fl01/depart", json={"occurred_at": (exit_at - timedelta(minutes=1)).isoformat()},
        headers={**farai.headers, **idem()},
    )  # fmt: skip
    assert manual.status_code == 200, manual.text
    tracker = await riverbed.get(GpsTracker, "trk_fl01")
    assert tracker is not None
    tracker.last_seen_at = exit_at - timedelta(seconds=30)
    lat, lon = _pos(vehicle, tracker.last_seen_at)
    riverbed.add(GpsPoint(tenant_id="ten_riverbed", site_id="site_riverbed", equipment_id="eq_fl01",
                          ts=tracker.last_seen_at, lat=lat, lon=lon, heading_deg=0, speed_kmh=0, state="idle",
                          in_base_camp=True))  # fmt: skip
    await riverbed.flush()

    await simulator.tick(riverbed, clock.now())
    timeline = (await client.get("/api/v1/deployments/dep_fl01/timeline", headers=farai.headers)).json()

    departures = [e for e in timeline if e["kind"] == "departed"]
    assert {e["source"] for e in departures} == {"manual", "gps"}
    gps = next(e for e in departures if e["source"] == "gps")
    assert gps["occurred_at"] == exit_at.isoformat().replace("+00:00", "Z")
    assert gps["reported_by_name"] is None
    assert next(e for e in departures if e["source"] == "manual")["reported_by_name"] == "Farai Ncube"

    # A second tick does not add a second GPS departure.
    await simulator.tick(riverbed, clock.now() + timedelta(seconds=10))
    again = (await client.get("/api/v1/deployments/dep_fl01/timeline", headers=farai.headers)).json()
    assert sum(1 for e in again if e["kind"] == "departed" and e["source"] == "gps") == 1


async def test_a_base_camp_entry_returns_a_finished_deployment(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    clock.set(local_time(DAY, "17:00"))
    farai = await demo_sign_in(client, "farai", app="supervisor")
    headers = {**farai.headers}
    for path, body in [
        ("depart", {"occurred_at": local_time(DAY, "15:00").isoformat()}),
        ("start", {"occurred_at": local_time(DAY, "15:10").isoformat()}),
        ("finish", {"occurred_at": local_time(DAY, "16:30").isoformat(),
                    "measurement": {"status": "not_yet_available", "reason_if_missing": "Weighbridge closed"}}),
    ]:  # fmt: skip
        response = await client.post(f"/api/v1/deployments/dep_fl01/{path}", json=body, headers={**headers, **idem()})
        assert response.status_code == 200, response.text

    entry = await record_base_camp_crossing(
        riverbed, equipment_id="eq_fl01", exited=False, at=local_time(DAY, "16:50"), now=clock.now(),
        tracker_name="Tracker FL 01",
    )  # fmt: skip
    before_finish = await record_base_camp_crossing(
        riverbed, equipment_id="eq_ex02", exited=False, at=local_time(DAY, "16:50"), now=clock.now(),
        tracker_name="Tracker EX 02",
    )  # fmt: skip

    deployment = await riverbed.get(Deployment, "dep_fl01")
    assert entry is not None and entry.source == "gps" and entry.kind == "returned"
    assert deployment is not None and deployment.status == "returned"
    assert before_finish is None  # EX 02 is still working: an entry is not a return


# --- tracks ------------------------------------------------------------------------------------------


async def test_track_returns_stored_fixes_in_the_period(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    period = {"from": local_time(DAY, "06:00").isoformat(), "to": local_time(DAY, "07:00").isoformat()}

    hour = (await client.get("/api/v1/equipment/eq_ex01/track", params=period, headers=pm.headers)).json()
    recent = (await client.get("/api/v1/equipment/eq_ex01/track", headers=pm.headers)).json()

    assert len(hour) == 60  # the seeded trail has one fix a minute
    assert hour == sorted(hour, key=lambda p: p["ts"])
    assert hour[0]["ts"] >= "2026-11-28T04:00:00Z" and hour[-1]["ts"] < "2026-11-28T05:00:00Z"
    assert 14 <= len(recent) <= 15  # default: the last 15 minutes


async def test_track_of_someone_elses_machine_is_forbidden_to_an_employee(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")

    own = await client.get("/api/v1/equipment/eq_ex01/track", headers=tinashe.headers)
    other = await client.get("/api/v1/equipment/eq_fl01/track", headers=tinashe.headers)
    missing = await client.get("/api/v1/equipment/eq_nope/track", headers=tinashe.headers)

    assert own.status_code == 200
    assert other.status_code == 403 and other.json()["code"] == "FORBIDDEN"
    assert missing.status_code == 404
