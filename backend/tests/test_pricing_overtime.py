"""additions.md §L phases 14 and 16 (CQ-84, CQ-86): the same cases as packages/mocks/src/pricing-overtime.test.ts.

Diesel prices, oldest delivery first; fuel beyond the plan in USD; hire overtime terms; downtime as hire
cost and tonnes. Pinned day 2026-11-28, 07:00 Harare; FL 01's hire started 2026-11-18.
"""

from __future__ import annotations

import uuid
from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock
from tests.conftest import SignedIn, demo_sign_in, idem, late_clock

TODAY = "2026-11-28"


def usd(amount: str) -> dict[str, str]:
    return {"amount": amount, "currency": "USD"}


async def call(client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


def tank(tanks: list[dict[str, Any]], tank_id: str) -> dict[str, Any]:
    found: dict[str, Any] = next(t for t in tanks if t["tank_id"] == tank_id)
    return found


async def test_stock_is_valued_oldest_delivery_first_and_unpriced_litres_are_not_zero(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    _, tanks = await call(client, await demo_sign_in(client, "manager"), "GET", "/fuel/stock-value")
    main, bowser = tank(tanks, "tank_main"), tank(tanks, "tank_bowser")

    # 4 666 L came ten days ago at 1.52; 2 666 L went to the week's machines, 35 L to the dip count and
    # 340 L to today's: 1 625 L of it is left in front of the 6 000 L at 1.55.
    assert (main["book_balance_l"], main["priced_l"], main["unpriced_l"], main["value"]) == (
        7625, 7625, 0, usd("11770.00"),
    )  # fmt: skip
    assert [(x["litres"], x["usd_per_l"], x["reference"], x["verified"], x["value"]) for x in main["layers"]] == [
        (1625, "1.52", "ZP-5371", True, usd("2470.00")), (6000, "1.55", "ZP-5498", False, usd("9300.00")),
    ]  # fmt: skip
    assert (bowser["priced_l"], bowser["unpriced_l"], bowser["value"]) == (0, 1450, usd("0.00"))
    assert (bowser["layers"][0]["usd_per_l"], bowser["layers"][0]["value"]) == (None, None)


async def test_fuel_beyond_the_plan_is_valued_and_the_limits_apply(client: AsyncClient, riverbed: AsyncSession) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")
    farai = await demo_sign_in(client, "farai")
    _, page = await call(client, boss, "GET", "/fuel-requests")
    top_up = next(r for r in page["items"] if r["id"] == "frq_fl01_topup")["money_check"]

    def ask(equipment_id: str, litres: int) -> dict[str, Any]:
        return {"section_id": "sec_north", "equipment_id": equipment_id, "litres": litres, "reason": "More work",
                "low_fuel": False}  # fmt: skip

    _, one = await call(client, farai, "POST", "/fuel-requests", ask("eq_ex01", 300))
    _, approved = await call(client, boss, "POST", f"/fuel-requests/{one['id']}/approve", {})
    _, two = await call(client, farai, "POST", "/fuel-requests", ask("eq_tt01", 400))
    _, first = await call(client, boss, "POST", f"/fuel-requests/{two['id']}/approve", {})
    _, twice = await call(client, boss, "POST", f"/fuel-requests/{two['id']}/approve", {})
    _, summary = await call(client, boss, "GET", "/executive/summary?from=2026-11-28&to=2026-11-29")
    _, done = await call(
        client, await demo_sign_in(client, "boss2", app="executive"), "POST", f"/fuel-requests/{two['id']}/approve", {}
    )

    assert (top_up["value"], top_up["usd_per_l"], top_up["required"], top_up["limit_usd"]) == (
        usd("91.20"), "1.5200", 1, usd("500.00"),
    )  # fmt: skip
    assert top_up["basis"] == [
        "Oldest delivery first, from the main tank", "60 L at USD 1.52/L (invoice ZP-5371, Zuva Petroleum)",
    ]  # fmt: skip
    assert (one["money_check"]["value"], one["money_check"]["required"], approved["state"]) == (
        usd("456.00"),
        1,
        "approved",
    )
    assert (two["money_check"]["value"], two["money_check"]["required"]) == (usd("608.00"), 2)
    assert first["state"] == "requested"
    assert [a["by_name"] for a in first["money_check"]["approvals"]] == ["Simba Mutasa"]
    assert twice["code"] == "APPROVAL_ALREADY_GIVEN"
    assert summary["decisions"]["fuel_requests"] == 1  # FL 01's top-up still waits; TT 01's waits on another
    assert (done["state"], done["decided_by_name"]) == ("approved", "Ruvimbo Sithole")


async def test_a_delivery_price_is_verified_by_the_cashier_and_the_invoice_wins(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    storekeeper = await demo_sign_in(client, "storekeeper")
    quotation = {"kind": "quotation", "supplier": "Zuva Petroleum", "reference": "Q-77", "document_date": "2026-11-27",
                 "usd_per_l": "1.60"}  # fmt: skip
    status, delivery = await call(
        client, storekeeper, "POST", "/fuel/movements",
        {"tank_id": "tank_bowser", "kind": "delivery", "litres": 500, "occurred_at": "2026-11-28T04:00:00Z",
         "price": quotation},
    )  # fmt: skip
    invoice = {**quotation, "kind": "invoice", "reference": "ZP-5520", "document_date": TODAY, "usd_per_l": "1.58"}
    _, price = await call(client, storekeeper, "POST", f"/fuel/movements/{delivery['id']}/prices", invoice)
    _, on_issue = await call(client, storekeeper, "POST", "/fuel/movements/fm_ex01/prices", invoice)
    self_check, _ = await call(client, storekeeper, "POST", f"/fuel/prices/{price['id']}/verify")
    _, verified = await call(
        client, await demo_sign_in(client, "cashier"), "POST", f"/fuel/prices/{price['id']}/verify"
    )
    _, tanks = await call(client, storekeeper, "GET", "/fuel/stock-value")

    assert status == 201, delivery
    assert [(p["kind"], p["usd_per_l"], p["recorded_by_name"]) for p in delivery["prices"]] == [
        ("quotation", "1.6", "Chipo Sibanda")
    ]
    assert on_issue["errors"] == [{"field": "movement_id", "message": "Not a delivery"}]
    assert self_check == 403
    assert verified["verified_by_name"] == "Nyasha Gumbo"
    last = tank(tanks, "tank_bowser")["layers"][-1]
    assert (last["litres"], last["usd_per_l"], last["price_kind"], last["verified"], last["value"]) == (
        500, "1.58", "invoice", True, usd("790.00"),
    )  # fmt: skip


async def test_overtime_follows_the_terms_in_force_that_day(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    farai = await demo_sign_in(client, "farai")
    _, recorded = await call(
        client, farai, "POST", "/hire-agreements/hire_fl01/time-entries",
        {"date": TODAY, "working_h": 9.2, "standby_h": 0, "breakdown_h": 0},
    )  # fmt: skip
    entry = next(e for e in recorded["entries"] if e["date"] == TODAY)
    terms = "/hire-agreements/hire_fl01/overtime-terms"
    base = {"effective_from": TODAY, "hours_basis": "working"}
    _, both = await call(
        client, manager, "POST", terms,
        {**base, "included_hours_per_day": 8, "overtime_rate": "60", "multiplier": 1.5, "rounding": "none"},
    )  # fmt: skip
    status, later = await call(
        client, manager, "POST", terms, {**base, "included_hours_per_day": 9, "overtime_rate": "60", "rounding": "hour"}
    )

    # Terms from the start: 8 h included on chargeable time, 1.5 × USD 45 = 67.50, rounded up to the half
    # hour: 7.7 h × 45 + 1.5 h × 67.50.
    assert (entry["overtime_h"], entry["cost"]) == (1.5, usd("447.75"))
    assert entry["basis"][-1] == (
        "Overtime: 1.5 h of chargeable time beyond 8 h at 1.5 × the hourly rate (USD 67.50) (terms from 2026-11-18)"
    )
    assert both["errors"][0]["field"] == "overtime_rate"
    assert status == 201, later
    today = next(e for e in later["entries"] if e["date"] == TODAY)
    assert (today["overtime_h"], today["cost"]) == (1, usd("429.00"))
    assert len(later["overtime_terms"]) == 2
    earlier = next(e for e in later["entries"] if e["date"] == "2026-11-26")
    assert (earlier["overtime_h"], earlier["cost"]) == (0, usd("360.00"))


async def test_a_resolved_stoppage_is_estimated_as_hire_cost_and_tonnes_apart(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "19:00")
    farai = await demo_sign_in(client, "farai")
    manager = await demo_sign_in(client, "manager")

    async def report(equipment_id: str, kind: str, occurred_at: str) -> str:
        body = {"client_id": str(uuid.uuid4()), "kind": kind, "equipment_id": equipment_id, "description": "Stopped",
                "occurred_at": occurred_at}  # fmt: skip
        status, made = await call(client, farai, "POST", "/problem-reports", body)
        assert status in (200, 201), made
        await call(client, manager, "POST", f"/problem-reports/{made['id']}/resolve", {"note": "Fixed"})
        return str(made["id"])

    ex01 = await report("eq_ex01", "breakdown", "2026-11-28T09:00:00Z")
    fl01 = await report("eq_fl01", "problem", "2026-11-28T15:00:00Z")
    _, summary = await call(
        client,
        await demo_sign_in(client, "boss", app="executive"),
        "GET",
        "/executive/summary?from=2026-11-28&to=2026-11-29",
    )
    items = {i["id"]: i for i in summary["losses"]["items"]}

    down = items[ex01]["downtime"]
    assert (down["hours"], down["hire_cost"], down["hire_basis"], down["tonnes_lost"]) == (
        8, None, ["Not a hired machine: no hire charge"], 1152,
    )  # fmt: skip
    assert down["tonnes_basis"] == [
        "8 h × 144 t/h expected (576 t over 4 h planned working)", "Estimate: tonnes, not a dollar loss",
    ]  # fmt: skip
    hired = items[fl01]["downtime"]
    assert (hired["hours"], hired["hire_cost"]) == (2, usd("45.00"))
    assert hired["hire_basis"] == ["2 h down, standby at 50 % under CPH-HA-2026-031: 1 h × USD 45.00"]
    assert summary["losses"]["hire_cost_while_down"] == usd("45.00")
