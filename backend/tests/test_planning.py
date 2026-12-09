"""Phase 4 of addons-4.md: the same cases as packages/mocks/src/planning.test.ts.

Pinned day 2026-11-28, 07:00 in Harare. Seeded: North pit graded high (0.08 g/t) and South pit low
(0.04 g/t) this morning; today's plan of 440 L for 900 t; EX 01's task plan; site baseline 2 t/L.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock
from app.modules.notifications.models import Notification
from app.modules.planning.models import OreGrading
from tests.conftest import SignedIn, demo_sign_in, idem, late_clock
from tests.test_deployments import release_body

DAY = "2026-11-28"


async def call(client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


async def test_a_grading_records_rock_pct_and_a_later_one_replaces_it(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    body = {"date": DAY, "work_area_id": "gf_north_pit", "sand_pct": 70, "grade_g_per_t": 0.1, "label": "high",
            "geologist_name": "Dr Rudo Chari", "note": "Richer seam"}  # fmt: skip

    status, grading = await call(client, manager, "POST", "/ore-gradings", body)
    _, listed = await call(client, manager, "GET", f"/ore-gradings?from={DAY}&to={DAY}")
    _, past = await call(client, manager, "POST", "/ore-gradings", {**body, "date": "2026-11-27"})
    _, wash = await call(client, manager, "POST", "/ore-gradings", {**body, "work_area_id": "gf_wash_plant"})

    assert status == 201, grading
    assert (grading["rock_pct"], grading["entered_by_name"], grading["current"]) == (30.0, "Tatenda Moyo", True)
    north = [(g["grade_g_per_t"], g["current"]) for g in listed["items"] if g["work_area"]["id"] == "gf_north_pit"]
    assert north == [(0.1, True), (0.08, False)]
    assert past["errors"] == [{"field": "date", "message": "Cannot be in the past"}]
    assert wash["errors"] == [{"field": "work_area_id", "message": "Choose one of the site's work areas"}]


async def test_release_waits_for_the_grading_of_its_work_area(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-43: ORE_GRADE_REQUIRED on the work area; a work area is required."""
    farai = await demo_sign_in(client, "farai")
    await riverbed.execute(delete(OreGrading).where(OreGrading.work_area_id == "gf_north_pit"))
    # No support machines: TT 02 failed its seeded pre-start check (ADD-07).
    body = release_body(support_equipment_ids=[], support_unavailable_reason="Night dig, no trucks")
    no_area_body = {k: v for k, v in body.items() if k != "work_area_id"}

    status, ungraded = await call(client, farai, "POST", "/deployments", body)
    _, no_area = await call(client, farai, "POST", "/deployments", no_area_body)

    assert status == 422
    assert ungraded["code"] == "ORE_GRADE_REQUIRED"
    assert ungraded["errors"] == [
        {
            "field": "work_area_id",
            "message": "North pit (block B) has no ore grading for 2026-11-28: enter the geologist's grading first",
        }
    ]
    assert {"field": "work_area_id", "message": "Choose the work area"} in no_area["errors"]


async def test_the_day_plan_totals_fuel_tonnes_tpl_and_gold(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-44, ADD-51, ADD-52: gold = tonnes × grade; planned t/L = tonnes ÷ litres."""
    boss = await demo_sign_in(client, "boss")
    nyasha_free = await demo_sign_in(client, "storekeeper")
    employee = await demo_sign_in(client, "employee", app="employee")

    status, period = await call(client, boss, "GET", f"/production-plans?from={DAY}&to={DAY}")
    fuel_controller, _ = await call(client, nyasha_free, "GET", f"/production-plans?from={DAY}&to={DAY}")
    refused, _ = await call(client, employee, "GET", f"/production-plans?from={DAY}&to={DAY}")

    assert status == 200, period
    [day] = period["days"]
    assert day["totals"] == {
        "fuel_l": 440.0, "oil_l": 8.0, "grease_kg": 7.5, "expected_t": 900.0, "expected_gold_g": 60.0,
        "planned_t_per_l": 2.05,
    }  # fmt: skip
    assert (period["from"], period["baseline_t_per_l"], day["baseline_t_per_l"]) == (DAY, 2.0, 2.0)
    areas = [
        (a["work_area"]["id"], a["planned_t"], a["grading"]["label"], a["expected_gold_g"]) for a in day["area_lines"]
    ]
    assert areas == [("gf_north_pit", 600.0, "high", 48.0), ("gf_south_pit", 300.0, "low", 12.0)]
    wash = next(line for line in day["fuel_lines"] if line["equipment"]["code"] == "WP 01")
    assert (wash["category"], wash["fuel_l"]) == ("wash_plant", 60.0)
    # Forecast and measured stay apart from the plan (INV-11).
    assert day["output"]["forecast_t"]["kind"] == "forecast"
    assert day["output"]["measured_t"]["kind"] == "measured"
    assert fuel_controller == 200
    assert refused == 403


async def test_a_site_manager_sets_a_day_and_a_week_is_the_sum(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    body = {
        "fuel_lines": [{"equipment_id": "eq_ex01", "fuel_l": 120, "oil_l": 2, "grease_kg": 1}],
        "area_lines": [{"work_area_id": "gf_north_pit", "planned_t": 360}],
    }

    status, plan = await call(client, manager, "PUT", "/production-plans/2026-11-29", body)
    _, week = await call(client, manager, "GET", "/production-plans?from=2026-11-28&to=2026-11-29")
    past, _ = await call(client, manager, "PUT", "/production-plans/2026-11-27", body)
    _, twice = await call(
        client, manager, "PUT", "/production-plans/2026-11-29", {**body, "fuel_lines": body["fuel_lines"] * 2}
    )
    _, empty = await call(client, manager, "PUT", "/production-plans/2026-11-29", {"fuel_lines": [], "area_lines": []})
    employee = await demo_sign_in(client, "employee", app="employee")
    refused, _ = await call(client, employee, "PUT", "/production-plans/2026-11-29", body)

    assert status == 200, plan
    # Not graded for the 29th yet: no gold expected until it is.
    assert (plan["totals"]["expected_t"], plan["totals"]["planned_t_per_l"], plan["totals"]["expected_gold_g"]) == (
        360.0, 3.0, None,
    )  # fmt: skip
    assert [d["date"] for d in week["days"]] == [DAY, "2026-11-29"]
    assert (week["totals"]["fuel_l"], week["totals"]["expected_t"], week["totals"]["planned_t_per_l"]) == (
        560.0, 1260.0, 2.25,
    )  # fmt: skip
    assert week["totals"]["expected_gold_g"] is None
    assert past == 409
    assert twice["errors"] == [{"field": "fuel_lines[1].equipment_id", "message": "Already planned"}]
    assert empty["errors"] == [{"field": "area_lines", "message": "Plan at least one machine or work area"}]
    assert refused == 403


async def test_fuel_within_the_plan_is_approved_by_the_system(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-58: GEN 01 has 20 L planned today and nothing issued yet."""
    farai = await demo_sign_in(client, "farai")
    request = {"section_id": "sec_north", "equipment_id": "eq_gen01", "litres": 15, "reason": "Lights",
               "low_fuel": False}  # fmt: skip

    _, within = await call(client, farai, "POST", "/fuel-requests", request)
    _, beyond = await call(client, farai, "POST", "/fuel-requests", {**request, "litres": 10})

    assert (within["state"], within["decided_by_name"]) == ("approved", "System")
    assert within["plan_check"]["within"] is True
    assert beyond["state"] == "requested"
    check = beyond["plan_check"]
    # The approved 15 L counts until it is received.
    assert (check["committed_l"], check["remaining_l"], check["over_l"]) == (15.0, 5.0, 5.0)
    boss_alert = (
        await riverbed.execute(select(Notification).where(Notification.kind == "fuel_beyond_plan"))
    ).scalar_one()
    assert boss_alert.recipient_role == "boss"


async def test_nothing_is_issued_beyond_the_plan_until_the_boss_approves(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-58 (CQ-71): the store issues within the plan; beyond it only what the Boss approved; with no
    plan for the day, nothing."""
    storekeeper = await demo_sign_in(client, "storekeeper")
    boss = await demo_sign_in(client, "boss", app="executive")

    async def issue(equipment_id: str, litres: float, occurred_at: str = "2026-11-28T04:50:00Z") -> tuple[int, Any]:
        body = {"tank_id": "tank_main", "kind": "issue", "litres": litres, "equipment_id": equipment_id,
                "occurred_at": occurred_at}  # fmt: skip
        return await call(client, storekeeper, "POST", "/fuel/movements", body)

    tt02_status, tt02 = await issue("eq_tt02", 10)  # TT 02 already had its 30 L
    _, fl01_before = await issue("eq_fl01", 60)  # 40 L of 50 issued; frq_fl01_topup waits for the Boss
    await call(client, boss, "POST", "/fuel-requests/frq_fl01_topup/approve", {})
    approved_status, approved = await issue("eq_fl01", 60)
    _, fl01_after = await issue("eq_fl01", 1)
    _, no_plan = await issue("eq_ex01", 10, "2026-11-20T06:00:00Z")  # before the week of history

    assert (tt02_status, tt02["code"]) == (422, "FUEL_BEYOND_PLAN")
    assert tt02["errors"] == [{"field": "litres", "message": "Nothing left without the Boss's approval"}]
    assert fl01_before["errors"] == [{"field": "litres", "message": "At most 10 L without the Boss's approval"}]
    assert approved_status == 201, approved
    assert approved["beyond_plan"] is True
    assert fl01_after["code"] == "FUEL_BEYOND_PLAN"
    assert (no_plan["code"], no_plan["errors"]) == (
        "FUEL_BEYOND_PLAN", [{"field": "litres", "message": "No fuel plan for this day"}],
    )  # fmt: skip


async def test_a_top_up_during_a_job_stays_within_the_plan(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    """ADD-58 (CQ-71): EX 02 may have 110 L today; 40 L were already topped up in the field."""
    late_clock(clock)
    farai = await demo_sign_in(client, "farai")
    body = {"occurred_at": "2026-11-28T16:40:00Z", "note": "Top-up"}

    _, over = await call(client, farai, "POST", "/deployments/dep_ex02/fuel-added", {**body, "litres": 80})
    within, _ = await call(client, farai, "POST", "/deployments/dep_ex02/fuel-added", {**body, "litres": 20})

    assert (over["code"], over["errors"]) == (
        "FUEL_BEYOND_PLAN", [{"field": "litres", "message": "At most 70 L without the Boss's approval"}],
    )  # fmt: skip
    assert within == 200


async def test_the_task_plan_shows_to_the_operator_and_stays_inside_the_planned_hours(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-48."""
    employee = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "farai")
    _, day = await call(client, employee, "GET", "/me/today")
    status, released = await call(
        client, farai, "POST", "/deployments",
        release_body(support_equipment_ids=[], support_unavailable_reason="Night dig, no trucks"),
    )  # fmt: skip
    url = f"/deployments/{released['id']}/task-plan"
    tasks = [
        {"kind": "loading_tippers", "from_at": "2026-11-28T17:30:00Z", "to_at": "2026-11-28T19:00:00Z"},
        {"kind": "other", "other_text": "Clear the ramp",
         "from_at": "2026-11-28T19:00:00Z", "to_at": "2026-11-28T20:00:00Z"},
    ]  # fmt: skip

    _, plan = await call(client, farai, "PUT", url, {"tasks": tasks})
    _, outside = await call(client, farai, "PUT", url, {"tasks": [{**tasks[0], "from_at": "2026-11-28T17:00:00Z"}]})
    _, overlap = await call(
        client, farai, "PUT", url, {"tasks": [tasks[0], {**tasks[1], "from_at": "2026-11-28T18:30:00Z"}]}
    )
    by_employee, _ = await call(client, employee, "PUT", url, {"tasks": []})
    _, read = await call(client, farai, "GET", url)

    assert [t["kind"] for t in day["task_plan"]] == ["scraping", "loading_tippers", "stockpiling"]
    assert status == 201, released
    assert plan["set_by_name"] == "Farai Ncube"
    assert [(t["kind"], t["other_text"]) for t in plan["tasks"]] == [
        ("loading_tippers", None),
        ("other", "Clear the ramp"),
    ]
    assert outside["errors"] == [{"field": "tasks[0].from_at", "message": "Before the planned start (19:30)"}]
    assert overlap["errors"] == [{"field": "tasks[1].from_at", "message": "Overlaps the task before"}]
    assert by_employee == 403
    assert len(read["tasks"]) == 2
