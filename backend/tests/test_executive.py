"""Phase 6 of addons-4.md: the same cases as packages/mocks/src/executive.test.ts.

Pinned day 2026-11-28, 07:00 in Harare (the mocks' seed day). The Boss's portal reads the existing
records: the plan (440 L, 900 t), the fuel ledger, cash against the week's budget, the funnel.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import SignedIn, demo_sign_in

DAY = "from=2026-11-28&to=2026-11-29"


def usd(amount: str) -> dict[str, str]:
    return {"amount": amount, "currency": "USD"}


async def get(client: AsyncClient, who: SignedIn, url: str) -> tuple[int, Any]:
    response = await client.get(f"/api/v1{url}", headers=who.headers)
    return response.status_code, response.json()


async def test_fuel_figures_stay_apart_and_nothing_went_beyond_the_plan(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-54, ADD-58, INV-18."""
    boss = await demo_sign_in(client, "boss", app="executive")

    status, day = await get(client, boss, f"/executive/summary?{DAY}")

    assert status == 200, day
    fuel = day["fuel"]
    # ADD-58 (CQ-71): every seeded issue is within the plan, so nothing is beyond it.
    assert (fuel["planned_l"], fuel["issued_l"], fuel["beyond_plan_l"]) == (440.0, 340.0, 0.0)
    assert (fuel["planned_t_per_l"], fuel["actual_t_per_l"], fuel["baseline_t_per_l"]) == (2.05, 1.94, 2.0)


async def test_cash_within_the_budget_is_apart_from_cash_the_boss_approved(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-56, INV-17."""
    boss = await demo_sign_in(client, "boss", app="executive")

    _, day = await get(client, boss, f"/executive/summary?{DAY}")
    cash = day["cash"]

    assert (cash["within_plan"], cash["outside_plan"]) == (usd("200.00"), usd("25.00"))
    assert cash["waiting"] == {"count": 2, "amount": usd("2545.00")}
    assert (cash["released"], cash["verified"], cash["returned"], cash["unexplained"]) == (
        usd("200.00"), usd("180.00"), usd("20.00"), usd("0.00"),
    )  # fmt: skip
    by_category = {c["category"]: c for c in cash["categories"]}
    assert by_category["fuel"] == {
        "category": "fuel", "budget": usd("2000.00"), "within_plan": usd("0.00"), "outside_plan": usd("0.00"),
        "waiting": usd("2500.00"),
    }  # fmt: skip
    assert (by_category["transport"]["budget"], by_category["transport"]["outside_plan"]) == (None, usd("25.00"))


async def test_every_stage_by_section_and_the_plan_beside_the_estimate(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """INV-11, INV-16."""
    boss = await demo_sign_in(client, "boss", app="executive")

    _, day = await get(client, boss, f"/executive/summary?{DAY}")
    output = day["output"]

    assert (output["expected_t"]["kind"], output["expected_t"]["value"]) == ("expected", 900.0)
    assert (output["expected_gold_g"]["kind"], output["expected_gold_g"]["value"]) == ("expected", 60.0)
    assert (output["stockpile_t"]["kind"], output["stockpile_t"]["value"]) == ("count_estimate", 659.88)
    stages = {s["stage"]: s["quantity"] for s in output["stages"]}
    assert (stages["loaded_to_tipper"], stages["gold_recovered"]) == (None, 36.0)
    assert [s["section"] for s in output["by_section"]] == ["North pit", "Wash plant", "Not assigned to a section"]


async def test_problems_attendance_and_the_decisions_waiting(client: AsyncClient, riverbed: AsyncSession) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")

    _, day = await get(client, boss, f"/executive/summary?{DAY}")

    assert day["problems"] == [
        {"section": {"id": "sec_north", "name": "North pit"}, "open": 1, "critical_open": 0, "resolved": 0}
    ]
    assert day["decisions"] == {
        "budget_lines": 1, "cash_requests": 2, "fuel_requests": 1, "cash_waiting_on_others": 0, "pay_runs": 1,
    }  # fmt: skip
    assert day["attendance"] == {"present": 6, "late": 1, "absent": 1, "leave": 0}


async def test_steps_4_and_5_come_from_losses_hire_kitchen_and_payroll(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """additions.md Phase 10 (CQ-80): the same case as packages/mocks/src/executive.test.ts."""
    boss = await demo_sign_in(client, "boss", app="executive")

    _, day = await get(client, boss, f"/executive/summary?{DAY}")

    losses = day["losses"]
    assert (losses["downtime_min"], losses["open"], losses["open_without_owner"]) == (0, 1, 0)
    tyre = losses["items"][0]
    assert (tyre["equipment_code"], tyre["status"], tyre["owner_name"], tyre["duration_min"]) == (
        "TT 02", "open", "Farai Ncube", None,
    )  # fmt: skip
    assert tyre["cause"] == "Puncture from a sharp rock on the north haul road"
    hire = day["hire"]
    # Hire time is recorded for earlier days; the supplier's balance is to date.
    assert (hire["agreements"], hire["productive_h"], hire["unverified_days"], hire["other_currency"]) == (1, 0, 0, 0)
    assert (hire["cost_incurred"], hire["balance"]) == (usd("0.00"), usd("160.00"))
    assert day["kitchen"] == {
        "meals_planned": 1, "meals_served": 0, "portions_planned": 20, "served": 0, "estimated_cost": usd("76.90"),
        "unpriced_items": ["Cabbage"], "meals_short": 1, "unusual_waste_meals": 0,
    }  # fmt: skip
    assert day["payroll"] == {
        "runs_waiting": 1, "due": usd("113.07"), "paid": usd("0.00"), "outstanding": usd("113.07"),
        "employees_without_terms": 4,
    }  # fmt: skip


async def test_only_the_boss_and_a_real_period(client: AsyncClient, riverbed: AsyncSession) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")
    manager = await demo_sign_in(client, "manager")

    forbidden, _ = await get(client, manager, f"/executive/summary?{DAY}")
    _, empty = await get(client, boss, "/executive/summary?from=2026-11-28&to=2026-11-28")

    assert forbidden == 403
    assert empty["errors"] == [{"field": "to", "message": "Must be after from"}]


async def test_the_period_report_carries_the_plan_and_the_budget(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-56, ADD-58: the period report and its CSV match the portal."""
    boss = await demo_sign_in(client, "boss", app="executive")

    _, report = await get(client, boss, f"/reports/summary?{DAY}")

    assert (report["fuel"]["planned_l"], report["fuel"]["beyond_plan_l"]) == (440.0, 0.0)
    assert (report["cash"]["within_plan"], report["cash"]["outside_plan"]) == (usd("200.00"), usd("25.00"))


async def test_who_ran_each_machine(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-55: the operator from the release, the driver from the crew list, or nobody recorded."""
    boss = await demo_sign_in(client, "boss", app="executive")

    status, day = await get(client, boss, "/executive/machines?date=2026-11-28")
    rows = {r["equipment"]["code"]: r for r in day["rows"]}

    assert status == 200, day
    ex01 = rows["EX 01"]
    assert ex01["people"] == [{"id": "usr_tinashe", "name": "Tinashe Dube", "source": "release"}]
    assert (ex01["fuel_issued_l"], ex01["fuel_planned_l"], ex01["expected_t"], ex01["measured_t"]) == (
        100.0, 110.0, 576.0, 520.0,
    )  # fmt: skip
    assert rows["TT 01"]["people"] == [{"id": "usr_kuda", "name": "Kudakwashe Marufu", "source": "crew_list"}]
    assert (rows["TT 02"]["used"], rows["TT 02"]["people"]) == (True, [])
    assert (rows["WP 01"]["equipment"]["category"], rows["WP 01"]["plant_fed_t"]) == ("wash_plant", 520.0)
    assert (rows["GEN 01"]["used"], rows["GEN 01"]["fuel_planned_l"]) == (False, 20.0)


async def test_the_trend_gives_each_day_plan_issues_and_output(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-54: the week of history (seed/history.py), the same figures as the mock."""
    boss = await demo_sign_in(client, "boss", app="executive")

    status, trend = await get(client, boss, "/executive/trend?from=2026-11-22&to=2026-11-29")
    days = {d["date"]: d for d in trend["days"]}
    manager = await demo_sign_in(client, "manager")
    refused, _ = await get(client, manager, "/executive/trend?from=2026-11-22&to=2026-11-29")
    _, too_long = await get(client, boss, "/executive/trend?from=2026-01-01&to=2026-11-29")

    assert status == 200, trend
    assert list(days) == [f"2026-11-{d}" for d in range(22, 29)]
    assert days["2026-11-22"] == {
        "date": "2026-11-22", "fuel_planned_l": 465.0, "fuel_issued_l": 435.0, "stockpiled_t": 440.0,
        "processed_t": 425.0, "gold_g": 27.0,
    }  # fmt: skip
    assert (days["2026-11-27"]["stockpiled_t"], days["2026-11-27"]["gold_g"]) == (470.0, 31.0)
    assert (days["2026-11-28"]["fuel_planned_l"], days["2026-11-28"]["fuel_issued_l"]) == (440.0, 340.0)
    assert all(d["fuel_issued_l"] <= (d["fuel_planned_l"] or 0) for d in trend["days"])
    assert refused == 403
    assert too_long["errors"] == [{"field": "to", "message": "At most 92 days"}]
