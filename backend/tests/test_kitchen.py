"""additions.md Phase 7 (CQ-77): the same cases as packages/mocks/src/kitchen.test.ts.

Pinned day 2026-11-28 (07:00 Harare). Seeded: an opening count three days ago, a delivery yesterday,
yesterday's supper issued and served (18 planned, 17 served), today's lunch planned (beef 1 kg short;
cabbage has no price).
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import SignedIn, demo_sign_in, idem

DAY = "2026-11-28"
YESTERDAY = "2026-11-27"


async def call(client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


async def balances(client: AsyncClient, who: SignedIn) -> dict[str, float]:
    _, page = await call(client, who, "GET", "/kitchen/items")
    return {i["name"]: i["balance"] for i in page["items"]}


async def test_balances_come_from_the_ledger(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")

    _, page = await call(client, manager, "GET", "/kitchen/items")

    assert {i["name"]: i["balance"] for i in page["items"]} == {
        "Beef": 9, "Cabbage": 14, "Cooking oil": 9, "Mealie meal": 40, "Tea leaves": 6,
    }  # fmt: skip
    assert next(i for i in page["items"] if i["name"] == "Cabbage")["unit_price"] is None


async def test_receipts_and_counts_are_recorded_and_an_issue_never_exceeds_stock(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss", app="executive")

    receipt, _ = await call(
        client, manager, "POST", "/kitchen/movements",
        {"item_id": "ki_beef", "kind": "receipt", "quantity": 3, "date": DAY, "note": "Butcher delivery"},
    )  # fmt: skip
    _, too_much = await call(
        client,
        manager,
        "POST",
        "/kitchen/movements",
        {"item_id": "ki_oil", "kind": "issue", "quantity": 50, "date": DAY},
    )
    _, future = await call(
        client, manager, "POST", "/kitchen/movements",
        {"item_id": "ki_oil", "kind": "count", "quantity": 8, "date": "2026-11-29"},
    )  # fmt: skip
    await call(
        client, manager, "POST", "/kitchen/movements",
        {"item_id": "ki_oil", "kind": "count", "quantity": 8, "date": DAY, "note": "Weekly count"},
    )  # fmt: skip
    by_boss, _ = await call(
        client, boss, "POST", "/kitchen/movements", {"item_id": "ki_oil", "kind": "receipt", "quantity": 1, "date": DAY}
    )
    after = await balances(client, manager)

    assert receipt == 201
    assert too_much["errors"] == [{"field": "quantity", "message": "Only 9 L in stock"}]
    assert future["errors"][0]["field"] == "date"
    assert by_boss == 403
    assert (after["Beef"], after["Cooking oil"]) == (12, 8)


async def test_the_plan_counts_each_person_once_and_shows_stock_shortages_and_cost(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")

    status, day = await call(client, boss, "GET", f"/kitchen/day?date={DAY}")
    _, yesterday = await call(client, boss, "GET", f"/kitchen/day?date={YESTERDAY}")

    assert status == 200, day
    assert day["crew_expected"] == 7
    assert day["crew_basis"] == [
        "7 marked present or late",
        "0 more on the day's work schedule (releases, crew list, tasks), not yet marked",
        "Each person is counted once",
    ]
    lunch = next(p for p in day["plans"] if p["id"] == "mp_today_lunch")
    assert lunch["headcount"] == {"crew": 7, "visitors": 2, "contractors": 1, "total": 10, "basis": day["crew_basis"]}
    # 10 kg × 0.95 + 10 kg × 6.50 + 1 L × 2.40; cabbage has no price and is left out, never 0.
    assert lunch["estimated_cost"] == {"amount": "76.90", "currency": "USD"}
    assert (lunch["unpriced"], lunch["shortages"], lunch["status"]) == (["Cabbage"], ["Beef: 1 kg short"], "planned")
    beef = next(i for i in lunch["ingredients"] if i["item"]["id"] == "ki_beef")
    assert (beef["available"], beef["short"]) == (9, 1)
    supper = yesterday["plans"][0]
    assert (supper["status"], supper["unusual_waste"], supper["actuals"]["served"]) == ("served", False, 17)
    assert supper["actuals"]["reason"] == "One worker left early"


async def test_issue_needs_stock_and_actuals_need_a_reason_when_served_differs(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    base = "/kitchen/meal-plans/mp_today_lunch"

    _, short = await call(client, manager, "POST", f"{base}/issue")
    _, early = await call(
        client, manager, "POST", f"{base}/actuals", {"served": 20, "leftover_portions": 0, "waste_kg": 0}
    )
    await call(
        client,
        manager,
        "POST",
        "/kitchen/movements",
        {"item_id": "ki_beef", "kind": "receipt", "quantity": 2, "date": DAY},
    )
    status, issued = await call(client, manager, "POST", f"{base}/issue")
    _, twice = await call(client, manager, "POST", f"{base}/issue")
    # additions.md §L: the kitchen confirms receipt before the meal is recorded.
    _, unconfirmed = await call(
        client, manager, "POST", f"{base}/actuals", {"served": 20, "leftover_portions": 0, "waste_kg": 0}
    )
    cook = await demo_sign_in(client, "cook", app="employee")
    _, received = await call(client, cook, "POST", f"{base}/receive", {})
    _, no_reason = await call(
        client, manager, "POST", f"{base}/actuals", {"served": 16, "leftover_portions": 4, "waste_kg": 1.5}
    )
    _, served = await call(
        client, manager, "POST", f"{base}/actuals",
        {"served": 16, "leftover_portions": 4, "waste_kg": 1.5, "reason": "Four went to the wash plant early"},
    )  # fmt: skip
    after = await balances(client, manager)

    assert (short["code"], short["detail"]) == ("SEQUENCE_VIOLATION", "Not enough in stock: Beef: 1 kg short.")
    assert early["code"] == "SEQUENCE_VIOLATION"
    assert status == 200, issued
    assert (issued["status"], issued["issued_by_name"], issued["shortages"]) == ("issued", "Tatenda Moyo", [])
    assert twice["code"] == "SEQUENCE_VIOLATION"
    assert "reached the kitchen" in unconfirmed["detail"]
    assert (received["status"], received["received_by_name"]) == ("received", "Rudo Chikwanha")
    assert no_reason["errors"] == [{"field": "reason", "message": "Served differs from the 20 planned: say why"}]
    # 4 of 20 left over is 20 %: unusual waste.
    assert (served["status"], served["unusual_waste"]) == ("served", True)
    assert after["Beef"] == 1


async def test_one_plan_per_date_and_meal_and_an_unknown_item_is_refused(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    body = {
        "date": DAY, "meal": "supper", "visitors": 0, "contractors": 0, "planned_portions": 18,
        "menu": "Rice and beans", "cook_name": "Mai Chipo (cook)",
        "ingredients": [{"item_id": "ki_mealie", "quantity": 5}],
    }  # fmt: skip

    status, made = await call(client, manager, "POST", "/kitchen/meal-plans", body)
    _, again = await call(client, manager, "POST", "/kitchen/meal-plans", body)
    _, bad = await call(
        client, manager, "POST", "/kitchen/meal-plans",
        {**body, "meal": "breakfast", "ingredients": [{"item_id": "nope", "quantity": 1}]},
    )  # fmt: skip

    assert status == 201, made
    assert (made["meal"], made["planned_by_name"], made["estimated_cost"]["amount"]) == (
        "supper",
        "Tatenda Moyo",
        "4.75",
    )
    assert again["errors"][0]["field"] == "meal"
    assert bad["errors"] == [{"field": "ingredients[0].item_id", "message": "No such item"}]


async def test_the_storekeeper_issues_and_the_cook_confirms_and_records_use(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """additions.md §L (CQ-85): the same case as kitchen.test.ts "the cook and the stores"."""
    cook = await demo_sign_in(client, "cook", app="employee")
    storekeeper = await demo_sign_in(client, "storekeeper")
    employee = await demo_sign_in(client, "employee", app="employee")
    base = "/kitchen/meal-plans/mp_today_lunch"
    beef = {"item_id": "ki_beef", "kind": "receipt", "quantity": 2, "date": DAY}

    receipt, _ = await call(client, storekeeper, "POST", "/kitchen/movements", beef)
    cook_receipt, _ = await call(client, cook, "POST", "/kitchen/movements", beef)
    _, early = await call(client, cook, "POST", f"{base}/receive", {})
    _, issued = await call(client, storekeeper, "POST", f"{base}/issue")
    cook_issue, _ = await call(client, cook, "POST", f"{base}/issue")
    _, received = await call(client, cook, "POST", f"{base}/receive", {"note": "All there"})
    meal = {"served": 20, "leftover_portions": 0, "waste_kg": 0.5}
    _, too_much = await call(
        client, cook, "POST", f"{base}/actuals", {**meal, "ingredients_used": [{"item_id": "ki_beef", "quantity": 11}]}
    )
    _, served = await call(
        client, cook, "POST", f"{base}/actuals", {**meal, "ingredients_used": [{"item_id": "ki_beef", "quantity": 9.5}]}
    )
    by_employee, _ = await call(client, employee, "GET", "/kitchen/day")

    assert (receipt, cook_receipt, cook_issue, by_employee) == (201, 403, 403, 403)
    assert early["code"] == "SEQUENCE_VIOLATION"
    assert (issued["status"], issued["issued_by_name"]) == ("issued", "Chipo Sibanda")
    assert (received["status"], received["received_by_name"], received["receipt_note"]) == (
        "received", "Rudo Chikwanha", "All there",
    )  # fmt: skip
    assert too_much["errors"] == [{"field": "ingredients_used[0].quantity", "message": "At most the 10 issued"}]
    assert (served["status"], served["actuals"]["recorded_by_name"]) == ("served", "Rudo Chikwanha")
    assert served["actuals"]["ingredients_used"] == [{"item_id": "ki_beef", "quantity": 9.5}]
