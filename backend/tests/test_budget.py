"""Phase 3 of addons-4.md (ADD-38, ADD-39): weekly budget plans and cash against them.

The same cases as packages/mocks/src/budget.test.ts. The pinned day is 2026-11-28, so the seeded
week runs 25 Nov–1 Dec: fuel $2,000, food $300 and parts $400 approved (parts $390 spent), PPE $150
pending, transport $100 rejected.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import SignedIn, demo_sign_in, idem


def usd(amount: str) -> dict[str, str]:
    return {"amount": amount, "currency": "USD"}


async def plans(client: AsyncClient, who: SignedIn) -> list[dict[str, Any]]:
    response = await client.get("/api/v1/budget-plans", headers=who.headers)
    assert response.status_code == 200, response.text
    items: list[dict[str, Any]] = response.json()["items"]
    return items


def line(plan: dict[str, Any], category: str) -> dict[str, Any]:
    lines: list[dict[str, Any]] = [entry for entry in plan["lines"] if entry["category"] == category]
    return lines[-1]


async def post(client: AsyncClient, who: SignedIn, url: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    response = await client.post(f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


async def test_the_week_shows_spent_and_remaining_per_approved_line(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss")
    nyasha = await demo_sign_in(client, "cashier")
    tinashe = await demo_sign_in(client, "employee", app="employee")

    [week] = await plans(client, boss)
    cashier_view = await client.get("/api/v1/budget-plans", headers=nyasha.headers)
    employee_view = await client.get("/api/v1/budget-plans", headers=tinashe.headers)

    assert (week["starts_on"], week["ends_on"], week["created_by_name"]) == ("2026-11-25", "2026-12-01", "Tatenda Moyo")
    parts = line(week, "parts")
    assert (parts["state"], parts["amount"], parts["spent"], parts["remaining"]) == (
        "approved", usd("400.00"), usd("390.00"), usd("10.00"),
    )  # fmt: skip
    assert line(week, "fuel")["remaining"] == usd("2000.00")
    assert (line(week, "ppe")["state"], line(week, "ppe")["remaining"]) == ("pending", None)
    assert line(week, "transport")["decision_note"] == "Use the site truck for collections"
    assert cashier_view.status_code == 200
    assert employee_view.status_code == 403


async def test_a_site_manager_plans_a_week_without_overlaps_or_repeats(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    body = {
        "starts_on": "2026-12-02", "ends_on": "2026-12-08", "currency": "USD",
        "lines": [{"category": "fuel", "amount": usd("1800.00")}, {"category": "food", "amount": usd("250.00")}],
    }  # fmt: skip

    created = await post(client, manager, "/budget-plans", body)
    overlap = await post(client, manager, "/budget-plans", {**body, "starts_on": "2026-12-05", "ends_on": "2026-12-11"})
    twice = await post(client, manager, "/budget-plans", {
        **body, "starts_on": "2026-12-09", "ends_on": "2026-12-15",
        "lines": [{"category": "fuel", "amount": usd("1.00")}, {"category": "fuel", "amount": usd("2.00")}],
    })  # fmt: skip
    too_long = await post(
        client, manager, "/budget-plans", {**body, "starts_on": "2026-12-09", "ends_on": "2027-01-31"}
    )
    past = await post(client, manager, "/budget-plans", {**body, "starts_on": "2026-11-01", "ends_on": "2026-11-07"})
    zero = await post(client, manager, "/budget-plans", {
        **body, "starts_on": "2026-12-09", "ends_on": "2026-12-15", "lines": [{"category": "fuel", "amount": usd("0")}],
    })  # fmt: skip

    assert created[0] == 201, created[1]
    assert [(entry["category"], entry["state"]) for entry in created[1]["lines"]] == [
        ("fuel", "pending"), ("food", "pending"),
    ]  # fmt: skip
    assert overlap[1]["errors"] == [{"field": "starts_on", "message": "Overlaps the plan for 2–8 Dec"}]
    assert twice[1]["errors"] == [{"field": "lines[1].category", "message": "Already in this plan"}]
    assert too_long[1]["errors"] == [{"field": "ends_on", "message": "At most 31 days"}]
    assert past[1]["errors"] == [{"field": "ends_on", "message": "Cannot be in the past"}]
    assert zero[1]["errors"] == [{"field": "lines[0].amount.amount", "message": "Must be more than zero"}]


async def test_only_the_boss_decides_a_line_with_a_reason_to_reject(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """INV-20, INV-21: the Site manager plans and the Boss decides; a rejected line can be proposed again."""
    boss = await demo_sign_in(client, "boss")
    manager = await demo_sign_in(client, "manager")
    decision = "/budget-plans/bp_week/lines/bl_ppe/decision"

    by_manager = await post(client, manager, decision, {"decision": "approved"})
    no_reason = await post(client, boss, decision, {"decision": "rejected"})
    approved = await post(client, boss, decision, {"decision": "approved"})
    again = await post(client, boss, decision, {"decision": "rejected", "note": "Changed my mind"})
    duplicate = await post(client, manager, "/budget-plans/bp_week/lines", {"category": "fuel", "amount": usd("100")})
    transport = await post(
        client, manager, "/budget-plans/bp_week/lines", {"category": "transport", "amount": usd("60")}
    )

    assert by_manager[0] == 403
    assert no_reason[1]["errors"] == [{"field": "note", "message": "A reason is required"}]
    ppe = line(approved[1], "ppe")
    assert (ppe["state"], ppe["decided_by_name"], ppe["remaining"]) == ("approved", "Simba Mutasa", usd("150.00"))
    assert again[0] == 409
    assert duplicate[1]["errors"] == [{"field": "category", "message": "Fuel already has an approved line"}]
    assert [e["state"] for e in transport[1]["lines"] if e["category"] == "transport"] == ["rejected", "pending"]


async def test_cash_within_the_budget_is_approved_at_once_by_the_system(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai")
    body = {"section_id": "sec_north", "purpose": "Diesel for the week", "amount": usd("800.00"), "category": "fuel"}

    status, request = await post(client, farai, "/cash-requests", body)
    [week] = await plans(client, farai)

    assert status == 201, request
    assert request["state"] == "approved"
    check = request["budget_check"]
    assert (check["within"], check["budget"], check["spent"], check["remaining"], check["overrun"]) == (
        True, usd("2000.00"), usd("0.00"), usd("2000.00"), None,
    )  # fmt: skip
    assert [(e["kind"], e["actor_name"], e["note"]) for e in request["events"]] == [
        ("requested", "Farai Ncube", None), ("approved", "System", "Within budget (Fuel, 25 Nov–1 Dec)"),
    ]  # fmt: skip
    assert (line(week, "fuel")["spent"], line(week, "fuel")["remaining"]) == (usd("800.00"), usd("1200.00"))


async def test_cash_over_the_budget_waits_for_the_boss_and_counts_once_approved(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai")
    boss = await demo_sign_in(client, "boss")
    manager = await demo_sign_in(client, "manager")

    _, over = await post(client, farai, "/cash-requests", {
        "section_id": "sec_north", "purpose": "Filters", "amount": usd("50.00"), "category": "parts",
    })  # fmt: skip
    by_manager = await client.post(
        f"/api/v1/cash-requests/{over['id']}/approve", json={}, headers={**manager.headers, **idem()}
    )
    by_boss = await client.post(
        f"/api/v1/cash-requests/{over['id']}/approve", json={}, headers={**boss.headers, **idem()}
    )
    [week] = await plans(client, boss)

    assert over["state"] == "requested"
    assert (over["budget_check"]["remaining"], over["budget_check"]["overrun"]) == (usd("10.00"), usd("40.00"))
    assert by_manager.status_code == 403
    assert by_boss.status_code == 200, by_boss.text
    assert (line(week, "parts")["spent"], line(week, "parts")["remaining"]) == (usd("440.00"), usd("-40.00"))


async def test_a_pending_or_rejected_line_is_no_budget(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai")

    _, ppe = await post(client, farai, "/cash-requests", {
        "section_id": "sec_north", "purpose": "Gloves", "amount": usd("20.00"), "category": "ppe",
    })  # fmt: skip
    _, transport = await post(client, farai, "/cash-requests", {
        "section_id": "sec_north", "purpose": "Bus", "amount": usd("20.00"), "category": "transport",
    })  # fmt: skip
    missing = await client.post(
        "/api/v1/cash-requests",
        json={"section_id": "sec_north", "purpose": "x", "amount": usd("5.00")},
        headers={**farai.headers, **idem()},
    )

    assert ppe["state"] == "requested"
    check = ppe["budget_check"]
    assert (check["budget"], check["line_id"], check["overrun"]) == (None, None, usd("20.00"))
    assert transport["state"] == "requested"
    assert missing.status_code == 422
    assert missing.json()["errors"][0]["field"] == "category"
