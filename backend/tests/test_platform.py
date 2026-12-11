"""Phase 13: the platform team's endpoints and the permission boundary both ways (INV-20,
role-scope: the Admin app sees no client business data)."""

from __future__ import annotations

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock
from app.core.metrics import RequestMetrics
from tests.conftest import demo_sign_in, late_clock

PLATFORM = ["/platform/health", "/platform/tenants", "/platform/users", "/platform/audit", "/platform/feature-flags"]
BUSINESS = [
    "/dashboard", "/overview", "/deployments", "/cash-requests", "/fuel/tanks", "/shifts", "/equipment",
    "/people/performance", "/material-records", "/corrections",
]  # fmt: skip


@pytest.mark.parametrize("alias", ["manager", "boss", "farai", "employee", "storekeeper", "cashier"])
async def test_client_roles_cannot_reach_platform_endpoints(
    client: AsyncClient, riverbed: AsyncSession, alias: str
) -> None:
    who = await demo_sign_in(client, alias)
    for path in PLATFORM:
        response = await client.get(f"/api/v1{path}", headers=who.headers)
        assert response.status_code == 403, (alias, path)
        assert response.json()["code"] == "FORBIDDEN"


async def test_platform_admin_sees_no_client_business_data(client: AsyncClient, riverbed: AsyncSession) -> None:
    admin = await demo_sign_in(client, "admin", app="admin")
    for path in BUSINESS:
        response = await client.get(f"/api/v1{path}", headers=admin.headers)
        assert response.status_code == 403, path
    for path in PLATFORM:
        assert (await client.get(f"/api/v1{path}", headers=admin.headers)).status_code == 200, path


async def test_health_reports_metrics_devices_and_backup(client: AsyncClient, riverbed: AsyncSession) -> None:
    admin = await demo_sign_in(client, "admin", app="admin")
    await demo_sign_in(client, "farai", app="supervisor")  # a phone signs in

    health = (await client.get("/api/v1/platform/health", headers=admin.headers)).json()

    assert health["db"]["ok"] is True
    assert 0 <= health["db"]["disk_pct"] <= 100
    assert health["api"]["p95_ms"] > 0  # the sign-in requests above were timed
    assert health["api"]["error_rate"] == 0
    assert health["last_backup_at"] == "2026-11-28T00:06:00Z"
    assert health["ws_connections"] == 0
    devices = {d["id"]: d for d in health["devices"]}
    # INV-25: trackers and cameras are simulated and say so.
    assert devices["trk_ex01"] == {**devices["trk_ex01"], "kind": "gps_tracker", "status": "ok", "simulated": True}
    assert devices["trk_tt03"]["status"] == "stale"
    assert devices["cam_ex01"]["kind"] == "camera" and devices["cam_ex01"]["simulated"] is True
    assert devices["phn_usr_farai"] == {**devices["phn_usr_farai"], "kind": "phone", "simulated": False}


def test_request_metrics_summary() -> None:
    metrics = RequestMetrics(window=100)
    for ms in range(1, 101):
        metrics.record(float(ms), server_error=ms > 98)

    summary = metrics.summary()

    assert summary.p95_ms == 95.0
    assert summary.error_rate == 0.02
    assert RequestMetrics().summary().p95_ms == 0


async def test_tenants_users_and_flags(client: AsyncClient, riverbed: AsyncSession) -> None:
    admin = await demo_sign_in(client, "admin", app="admin")

    tenants = (await client.get("/api/v1/platform/tenants", headers=admin.headers)).json()["items"]
    users = (
        await client.get(
            "/api/v1/platform/users", params={"tenant_id": "ten_riverbed", "limit": 200}, headers=admin.headers
        )
    ).json()["items"]
    kadoma = (
        await client.get("/api/v1/platform/users", params={"tenant_id": "ten_kadoma"}, headers=admin.headers)
    ).json()
    flags = (await client.get("/api/v1/platform/feature-flags", headers=admin.headers)).json()["items"]

    assert [(t["id"], t["status"], t["user_count"]) for t in tenants] == [
        ("ten_riverbed", "active", 19), ("ten_kadoma", "trial", 3),
    ]  # fmt: skip
    assert tenants[0]["sites"] == [{"id": "site_riverbed", "name": "Riverbed"}]
    # No phone numbers or emails for the platform team.
    assert all(set(u) == {"id", "name", "role", "tenant_id", "status", "last_sign_in_at"} for u in users)
    tendai = next(u for u in users if u["id"] == "usr_tendai")
    assert tendai["last_sign_in_at"] is not None
    assert next(u for u in users if u["id"] == "usr_farai")["last_sign_in_at"] is None
    assert {u["id"] for u in kadoma["items"]} == {"usr_kad_owner", "usr_kad_pm", "usr_kad_sup"}
    by_key = {f["key"]: f for f in flags}
    assert by_key["gps_route_simulator"]["enabled"] is True
    assert by_key["sms_alerts"]["enabled"] is False
    assert by_key["live_map_kadoma"] == {**by_key["live_map_kadoma"], "scope": "tenant", "tenant_id": "ten_kadoma"}


async def test_audit_is_newest_first_and_searchable(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock)  # after every seeded record of the day
    await demo_sign_in(client, "manager")
    admin = await demo_sign_in(client, "admin", app="admin")

    page = (await client.get("/api/v1/platform/audit", params={"limit": 200}, headers=admin.headers)).json()
    released = (await client.get("/api/v1/platform/audit", params={"q": "released"}, headers=admin.headers)).json()

    times = [e["occurred_at"] for e in page["items"]]
    assert times == sorted(times, reverse=True)
    newest = page["items"][0]
    assert newest["action"] == "auth.login" and newest["actor_name"] == "Tendai Mhlanga"
    assert newest["actor_role"] == "platform_admin"
    assert released["items"]
    assert all("released" in e["action"] for e in released["items"])
    ex01 = next(e for e in released["items"] if e["target_id"] == "dep_ex01")
    assert ex01["summary"].startswith("EX 01: released (manual)")
    assert ex01["actor_role"] == "site_manager"
