"""Phase 11: the command dashboard (CQ-31, SCP-01…06), overview, people performance (CQ-42) and the
equipment CSV (INV-26). Cases ported from packages/mocks/src/operations.test.ts, estimates.test.ts
and contract.test.ts."""

from __future__ import annotations

from httpx import AsyncClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock
from app.modules.telematics.models import GpsTracker
from tests.conftest import demo_sign_in, idem, late_clock


async def _dashboard(client: AsyncClient, alias: str, **params: str | int) -> dict:  # type: ignore[type-arg]
    who = await demo_sign_in(client, alias)
    response = await client.get("/api/v1/dashboard", params=params, headers=who.headers)
    assert response.status_code == 200, response.text
    return response.json()  # type: ignore[no-any-return]


def _machine(dashboard: dict, code: str) -> dict:  # type: ignore[type-arg]
    return next(m for m in dashboard["machines"]["items"] if m["code"] == code)


async def test_pm_dashboard_puts_severity_first_and_keeps_estimates_apart(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "15:30")
    d = await _dashboard(client, "manager", forecast_hours=3)

    # SCP-01: critical items come before warnings.
    severities = [a["severity"] for a in d["attention"]]
    assert severities == sorted(severities, key=lambda s: 0 if s == "critical" else 1)
    assert "critical" in severities
    # INV-11: separate values per kind; INV-10: measured is the measurement.
    production = d["production"]
    assert production["expected_t"]["kind"] == "expected"
    assert production["camera_estimate_t"]["kind"] == "camera_estimate"
    assert production["measured_t"]["kind"] == "measured"
    assert production["measured_t"]["value"] == 520
    # SCP-04: TT 02 has an open breakdown report → broken, not off.
    assert _machine(d, "TT 02")["state"] == "broken"
    assert d["machines"]["counts"]["broken"] == 1
    assert set(d["machines"]["counts"]) == {"working", "idle", "travelling", "delayed", "broken", "off", "stale"}
    # SCP-03 / INV-15: EX 02's camera is stale, so no forecast — with the reason.
    assert d["forecast"]["hours"] == 3
    assert d["forecast"]["output_t"]["available"] is False
    assert d["forecast"]["output_t"]["value"] is None
    assert "EX 02" in " ".join(d["forecast"]["output_t"]["assumptions"])
    assert d["cash"] is not None
    assert d["cameras"]["simulated"] is True


async def test_the_shift_board_dashboard_narrows_to_one_section(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-37: a Site manager is site-wide; section_id narrows the shift board to one section.
    INV-20: a role without overview.view is refused."""
    farai = await demo_sign_in(client, "farai")
    tinashe = await demo_sign_in(client, "employee", app="employee")

    north = await client.get("/api/v1/dashboard", params={"section_id": "sec_north"}, headers=farai.headers)
    south = await client.get("/api/v1/dashboard", params={"section_id": "sec_south"}, headers=farai.headers)
    employee = await client.get("/api/v1/dashboard", params={"section_id": "sec_north"}, headers=tinashe.headers)

    assert north.status_code == 200
    assert "EX 02" not in [m["code"] for m in north.json()["machines"]["items"]]
    assert north.json()["attendance"]["expected"] > 0
    assert south.status_code == 200
    assert "EX 02" in [m["code"] for m in south.json()["machines"]["items"]]
    assert employee.status_code == 403


async def test_delayed_is_distinct_from_idle(client: AsyncClient, riverbed: AsyncSession, clock: FixedClock) -> None:
    """SCP-04: FL 01 is released for 14:45 with a 15-min departure alert."""
    late_clock(clock, "14:50")
    before = _machine(await _dashboard(client, "manager"), "FL 01")
    late_clock(clock, "15:10")
    after = _machine(await _dashboard(client, "manager"), "FL 01")

    assert before["state"] == "idle"
    assert after["state"] == "delayed"
    assert "15 min" in after["reason"]
    assert after["deployment_id"] == "dep_fl01"


async def test_resolving_the_breakdown_clears_broken(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai")

    resolved = await client.post(
        "/api/v1/problem-reports/prb_tt02_tyre/resolve", json={"note": "Tyre changed at base"},
        headers={**farai.headers, **idem()},
    )  # fmt: skip
    d = (await client.get("/api/v1/dashboard", params={"section_id": "sec_north"}, headers=farai.headers)).json()

    assert resolved.status_code == 200
    assert _machine(d, "TT 02")["state"] != "broken"


async def test_a_silent_tracker_makes_the_machine_stale(client: AsyncClient, riverbed: AsyncSession) -> None:
    d = await _dashboard(client, "manager")
    assert _machine(d, "TT 03")["state"] == "stale"
    assert _machine(d, "TT 03")["reason"] == "GPS tracker not reporting"

    await riverbed.execute(update(GpsTracker).where(GpsTracker.equipment_id == "eq_tt03").values(status="ok"))
    assert _machine(await _dashboard(client, "manager"), "TT 03")["state"] != "stale"


async def test_fuel_rows_predict_refuel_only_while_working(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    """SCP-05: refuel_by_at is an estimate with its assumptions, only for working machines."""
    late_clock(clock, "09:00")
    rows = {r["equipment_code"]: r for r in (await _dashboard(client, "manager"))["fuel"]["rows"]}

    ex02 = rows["EX 02"]
    assert ex02["remaining_l"]["kind"] == "expected"
    assert ex02["refuel_by_at"] is not None
    assert any("Estimate" in a for a in ex02["refuel_assumptions"])
    assert rows["FL 01"]["refuel_by_at"] is None
    assert rows["FL 01"]["refuel_assumptions"] == ["Predicted only while the machine is working"]


async def test_cash_card_needs_cash_view(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    settings = (await client.get("/api/v1/settings", headers=pm.headers)).json()
    boss = next(r for r in settings["roles"] if r["role"] == "boss")
    without = [p for p in boss["permissions"] if p not in ("cash.view", "cash.approve")]
    saved = await client.put(
        "/api/v1/settings/roles/boss", json={"permissions": without, "version": settings["version"]},
        headers={**pm.headers, **idem()},
    )  # fmt: skip
    assert saved.status_code == 200, saved.text

    assert (await _dashboard(client, "boss"))["cash"] is None
    assert (await _dashboard(client, "manager"))["cash"] is not None


async def test_dashboard_permissions(client: AsyncClient, riverbed: AsyncSession) -> None:
    for alias in ("admin", "storekeeper", "cashier", "employee"):
        who = await demo_sign_in(client, alias)
        response = await client.get("/api/v1/dashboard", headers=who.headers)
        assert response.status_code == 403, alias
        assert response.json()["code"] == "FORBIDDEN"
    pm = await demo_sign_in(client, "manager")
    bad = await client.get("/api/v1/dashboard", params={"forecast_hours": 25}, headers=pm.headers)
    assert bad.status_code == 422
    assert bad.json()["code"] == "VALIDATION_ERROR"


# --- overview --------------------------------------------------------------------------------------


async def test_overview_keeps_expected_and_measured_separate(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    """INV-10/11 (estimates.test.ts): measured is the measurement, expected stays the plan."""
    late_clock(clock, "15:30")
    boss = await demo_sign_in(client, "boss")

    overview = (await client.get("/api/v1/overview", headers=boss.headers)).json()

    assert overview["output"]["measured_t"] == 520
    assert overview["output"]["expected_t"] > 576
    assert overview["spend_today"]["currency"] == "USD"
    assert isinstance(overview["spend_today"]["amount"], str)
    assert overview["machines"]["stale"] == 1
    assert set(overview["machines"]) == {"working", "idle", "travelling", "off", "stale"}


# --- people performance (CQ-42) ------------------------------------------------------------------------


async def test_people_performance_keeps_figures_apart(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "23:30")
    pm = await demo_sign_in(client, "manager")

    listed = (await client.get("/api/v1/people/performance", params={"limit": 200}, headers=pm.headers)).json()
    tinashe = next(p for p in listed["items"] if p["employee"]["name"] == "Tinashe Dube")
    general_hand = next(p for p in listed["items"] if p["employee"]["name"] == "Munyaradzi Phiri")

    assert tinashe["deployments"] == 1
    assert tinashe["cycles_accepted"] == 230
    assert tinashe["camera_estimate_t"] == 552
    assert tinashe["measured_t"] == 520
    assert tinashe["simulated"] is True
    # INV-10: no deployment → nulls, never 0.
    assert general_hand["measured_t"] is None
    assert general_hand["cycles_accepted"] is None
    assert all(p["employee"]["name"] != "Tatenda Moyo" for p in listed["items"])
    cashier = await demo_sign_in(client, "cashier")
    assert (await client.get("/api/v1/people/performance", headers=cashier.headers)).status_code == 403


# --- equipment CSV (INV-26) -----------------------------------------------------------------------------


async def test_equipment_csv_states_period_and_limit_first(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "23:30")
    pm = await demo_sign_in(client, "manager")

    response = await client.get("/api/v1/reports/equipment", params={"format": "csv"}, headers=pm.headers)
    lines = response.text.split("\n")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["content-disposition"].startswith('attachment; filename="equipment-report-2026-11-28')
    assert lines[0] == "Period (Africa/Harare),2026-11-28 00:00 to 2026-11-29 00:00 (end excluded)"
    assert lines[1] == "Record limit,200 (3 of 3 records included)"
    assert lines[3].startswith("Date,Machine,Operator,Section,Status,Released,Departed (first),Departure sources")
    ex01 = next(line for line in lines if ",EX 01," in line)
    assert "552 (simulated)" in ex01
    assert ",520," in ex01
    # INV-01/02: both departure times with their sources.
    assert "manual by Farai Ncube" in ex01 and "camera" in ex01


async def test_equipment_csv_needs_format_and_permission(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    nyasha = await demo_sign_in(client, "cashier")

    missing = await client.get("/api/v1/reports/equipment", headers=pm.headers)
    # The cashier views reports but has no report.export.
    forbidden = await client.get("/api/v1/reports/equipment", params={"format": "csv"}, headers=nyasha.headers)

    assert missing.status_code == 422
    assert missing.json()["code"] == "VALIDATION_ERROR"
    assert forbidden.status_code == 403
