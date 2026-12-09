"""Phase 6: fuel ledger, counts, reconciliation (INV-18) and fuel requests (SCP-07, SCP-10)."""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import ROLE_PERMISSIONS
from app.modules.fuel.models import FuelTank
from app.modules.notifications.models import Notification
from tests.conftest import demo_sign_in, idem

ISSUE: dict[str, Any] = {
    "tank_id": "tank_main",
    "kind": "issue",
    "litres": 50,
    # ADD-58 (CQ-71): WP 01 has 60 L planned today and none issued yet.
    "equipment_id": "eq_wp01",
    "occurred_at": "2026-11-28T04:55:00Z",
    "evidence": "Issue slip 1050",
}


async def test_tanks_and_ledger(client: AsyncClient, riverbed: AsyncSession) -> None:
    chipo = await demo_sign_in(client, "storekeeper")

    tanks = (await client.get("/api/v1/fuel/tanks", headers=chipo.headers)).json()["items"]
    movements = (await client.get("/api/v1/fuel/movements", headers=chipo.headers)).json()["items"]

    main = next(t for t in tanks if t["id"] == "tank_main")
    assert main["book_balance_l"] == 7625  # 7 965 counted − 340 issued today
    assert main["last_count"] == {"litres": 7965.0, "counted_at": "2026-11-27T16:00:00Z"}
    assert movements[0]["id"] == "fm_ex02_topup"  # newest first
    # Newest first throughout (the week of history pushes the delivery to a later page).
    assert [m["occurred_at"] for m in movements] == sorted((m["occurred_at"] for m in movements), reverse=True)


async def test_employees_never_issue_fuel(client: AsyncClient, riverbed: AsyncSession) -> None:
    """SCP-10: only the Fuel Controller or a Site manager records a fuel issue."""
    tinashe = await demo_sign_in(client, "employee", app="employee")

    response = await client.post("/api/v1/fuel/movements", json=ISSUE, headers={**tinashe.headers, **idem()})

    assert response.status_code == 403
    assert response.json()["code"] == "FORBIDDEN"


async def test_the_fuel_controller_records_an_issue_and_the_book_follows(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    chipo = await demo_sign_in(client, "storekeeper")

    issued = await client.post("/api/v1/fuel/movements", json=ISSUE, headers={**chipo.headers, **idem()})
    too_much = await client.post(
        "/api/v1/fuel/movements", json={**ISSUE, "litres": 9000}, headers={**chipo.headers, **idem()}
    )
    no_machine = await client.post(
        "/api/v1/fuel/movements", json={**ISSUE, "equipment_id": None}, headers={**chipo.headers, **idem()}
    )
    overfill = await client.post(
        "/api/v1/fuel/movements",
        json={"tank_id": "tank_main", "kind": "delivery", "litres": 13000, "occurred_at": ISSUE["occurred_at"]},
        headers={**chipo.headers, **idem()},
    )

    assert issued.status_code == 201
    assert issued.json()["equipment_code"] == "WP 01"
    assert issued.json()["recorded_by_name"] == "Chipo Sibanda"
    tank = await riverbed.get(FuelTank, "tank_main")
    assert tank is not None and tank.book_balance_l == 7575
    assert too_much.json()["errors"][0]["field"] == "litres"
    assert no_machine.json()["errors"] == [{"field": "equipment_id", "message": "Required for an issue"}]
    assert overfill.json()["errors"] == [{"field": "litres", "message": "More than the tank can hold"}]


async def test_the_pm_records_issues_only_while_the_site_allows_it(client: AsyncClient, riverbed: AsyncSession) -> None:
    """SCP-07 + CQ-43 pm_may_record_fuel_issue."""
    pm = await demo_sign_in(client, "manager")

    allowed = await client.post("/api/v1/fuel/movements", json=ISSUE, headers={**pm.headers, **idem()})
    await client.put(
        "/api/v1/settings/operating-rules",
        json={
            "default_departure_alert_after_min": 15, "default_low_fuel_warning_margin_l": 10,
            "pause_delay_after_min": 30, "slow_cycle_threshold_pct": 25, "pm_may_record_fuel_issue": False,
            "version": 1,
        },
        headers={**pm.headers, **idem()},
    )  # fmt: skip
    refused = await client.post("/api/v1/fuel/movements", json=ISSUE, headers={**pm.headers, **idem()})

    assert allowed.status_code == 201
    assert refused.status_code == 403
    assert "Fuel Controller" in refused.json()["detail"]


async def test_a_count_records_the_variance_as_an_adjustment(client: AsyncClient, riverbed: AsyncSession) -> None:
    chipo = await demo_sign_in(client, "storekeeper")

    tank = await client.post(
        "/api/v1/fuel/counts",
        json={"tank_id": "tank_main", "litres": 7450, "counted_at": "2026-11-28T04:58:00Z"},
        headers={**chipo.headers, **idem()},
    )
    movements = (await client.get("/api/v1/fuel/movements", headers=chipo.headers)).json()["items"]

    assert tank.json()["book_balance_l"] == 7450
    assert tank.json()["last_count"]["litres"] == 7450
    adjustment = next(m for m in movements if m["kind"] == "count_adjustment" and m["litres"] == -175)
    assert adjustment["evidence"] == "Count 7450 L vs book 7625 L"


async def test_reconciliation_keeps_four_separate_columns(client: AsyncClient, riverbed: AsyncSession) -> None:
    """INV-18: issued, field-recorded, estimated and sensor are never merged."""
    pm = await demo_sign_in(client, "manager")

    everything = (await client.get("/api/v1/fuel/reconciliation", headers=pm.headers)).json()["items"]
    today = (
        await client.get("/api/v1/fuel/reconciliation", params={"from": "2026-11-27T22:00:00Z"}, headers=pm.headers)
    ).json()["items"]

    assert len(everything) == 15  # 3 machines today + 6 closed days × 2
    assert today == [
        {"equipment_code": "EX 01", "date": "2026-11-28", "issued_l": 100.0, "field_recorded_l": 0.0,
         "estimated_l": 101.0, "sensor_l": None, "variance_flag": False},
        {"equipment_code": "EX 02", "date": "2026-11-28", "issued_l": 110.0, "field_recorded_l": 40.0,
         "estimated_l": 149.0, "sensor_l": None, "variance_flag": True},
        {"equipment_code": "FL 01", "date": "2026-11-28", "issued_l": 40.0, "field_recorded_l": 0.0,
         "estimated_l": 54.5, "sensor_l": None, "variance_flag": True},
    ]  # fmt: skip


# --- fuel requests (SCP-10) -------------------------------------------------------------------------


REQUEST = {"section_id": "sec_north", "equipment_id": "eq_fl01", "deployment_id": "dep_fl01", "litres": 60,
           "reason": "Afternoon haul", "low_fuel": True}  # fmt: skip


async def test_a_request_beyond_the_plan_waits_for_the_boss_then_is_confirmed(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-58: FL 01 has 50 L planned today; 60 L is 10 L beyond it, so the Boss decides."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    pm = await demo_sign_in(client, "boss")

    created = await client.post("/api/v1/fuel-requests", json=REQUEST, headers={**farai.headers, **idem()})
    request_id = created.json()["id"]
    early = await client.post(
        f"/api/v1/fuel-requests/{request_id}/received",
        json={"litres": 60, "received_at": "2026-11-28T04:50:00Z"},
        headers={**farai.headers, **idem()},
    )
    farai_approves = await client.post(
        f"/api/v1/fuel-requests/{request_id}/approve", json={}, headers={**farai.headers, **idem()}
    )
    approved = await client.post(
        f"/api/v1/fuel-requests/{request_id}/approve",
        json={"note": "Bowser at 10:00"},
        headers={**pm.headers, **idem()},
    )
    received = await client.post(
        f"/api/v1/fuel-requests/{request_id}/received",
        json={"litres": 60, "received_at": "2026-11-28T04:50:00Z"},
        headers={**farai.headers, **idem()},
    )

    assert created.status_code == 201
    assert created.json()["state"] == "requested"
    assert created.json()["plan_check"] == {
        "date": "2026-11-28", "planned_l": 50.0, "committed_l": 40.0, "remaining_l": 10.0, "within": False,
        "over_l": 50.0,
    }  # fmt: skip
    alert = (await riverbed.execute(select(Notification).where(Notification.kind == "low_fuel"))).scalar_one()
    assert alert.title == "Low fuel: 60 L for FL 01"
    assert early.status_code == 409
    assert farai_approves.status_code == 403
    assert approved.json()["decided_by_name"] == "Simba Mutasa"
    body = received.json()
    assert body["state"] == "received"
    # SCP-10: "lasts until" is a server estimate: 60 L ÷ 18 L/h = 3.3 h after receipt.
    assert body["received"]["lasts_until_at"] == "2026-11-28T08:10:00Z"
    assert body["received"]["lasts_assumptions"][0] == "60 L ÷ 18 L/h working (figures op_fl01_v1) = 3.3 h"


async def test_rejection_needs_a_note_and_nobody_decides_their_own(client: AsyncClient, riverbed: AsyncSession) -> None:
    boss = await demo_sign_in(client, "boss")
    manager = await demo_sign_in(client, "manager")
    no_note = await client.post(
        "/api/v1/fuel-requests/frq_fl01_topup/reject", json={}, headers={**boss.headers, **idem()}
    )
    by_manager = await client.post(
        "/api/v1/fuel-requests/frq_fl01_topup/approve", json={}, headers={**manager.headers, **idem()}
    )
    # INV-21: a Boss given fuel.request too still cannot decide their own request.
    await client.put(
        "/api/v1/settings/roles/boss",
        json={"permissions": [*ROLE_PERMISSIONS["boss"], "fuel.request"], "version": 1},
        headers={**manager.headers, **idem()},
    )
    boss = await demo_sign_in(client, "boss")
    own = await client.post("/api/v1/fuel-requests", json=REQUEST, headers={**boss.headers, **idem()})
    self_decided = await client.post(
        f"/api/v1/fuel-requests/{own.json()['id']}/approve", json={}, headers={**boss.headers, **idem()}
    )

    assert no_note.status_code == 422
    assert no_note.json()["errors"] == [{"field": "note", "message": "A reason is required"}]
    assert by_manager.status_code == 403
    assert own.json()["state"] == "requested"
    assert self_decided.status_code == 403


async def test_fuel_requests_are_site_wide_and_narrow_by_section(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-37: every Site manager sees every section's fuel requests."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    pm = await demo_sign_in(client, "manager")

    north = (await client.get("/api/v1/fuel-requests", headers=farai.headers)).json()["items"]
    everything = (await client.get("/api/v1/fuel-requests", headers=pm.headers)).json()["items"]
    south = await client.get("/api/v1/fuel-requests", params={"section_id": "sec_south"}, headers=farai.headers)

    assert {r["id"] for r in north} == {r["id"] for r in everything} == {"frq_fl01_topup", "frq_ex02_low"}
    assert [r["id"] for r in south.json()["items"]] == ["frq_ex02_low"]
