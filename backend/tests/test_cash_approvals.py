"""Phase 2 of additions.md (ADD-60…63, 62a, CQ-72): who must approve cash outside the budget.

The same cases as packages/mocks/src/approvals.test.ts. The pinned day is 2026-11-28; the seeded RBZ
rate is for 26 Nov (26.5594 ZWG per USD). "Other" has no line in the week's plan, so every such request
needs an executive.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.cash.models import ExchangeRate, SplitAttempt
from app.modules.identity.models import User
from app.modules.notifications.models import Notification
from tests.conftest import SignedIn, demo_sign_in, idem


def usd(amount: str) -> dict[str, str]:
    return {"amount": amount, "currency": "USD"}


def other(amount: dict[str, str], supplier: str) -> dict[str, Any]:
    return {
        "section_id": "sec_north",
        "purpose": "Test purchase",
        "amount": amount,
        "category": "other",
        "supplier": supplier,
    }


async def post(client: AsyncClient, who: SignedIn, url: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    response = await client.post(f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


async def create(client: AsyncClient, who: SignedIn, body: dict[str, Any]) -> dict[str, Any]:
    status, request = await post(client, who, "/cash-requests", body)
    assert status == 201, request
    return request


async def test_one_executive_up_to_the_limit_and_two_above(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    required = [
        (await create(client, manager, other(usd(amount), supplier)))["approval"]["required"]
        for amount, supplier in (("499.99", "A"), ("500.00", "B"), ("500.01", "C"), ("2000.01", "D"))
    ]
    assert required == [1, 1, 2, 2]


async def test_spending_within_the_budget_stays_with_the_system(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    body = {"section_id": "sec_north", "purpose": "Cable ties", "amount": usd("5.00"), "category": "parts"}
    request = await create(client, manager, body)
    assert request["state"] == "approved"
    assert (request["approval"]["required"], request["approval"]["reason"]) == (0, "within_budget")
    assert (request["events"][-1]["kind"], request["events"][-1]["actor_name"]) == ("approved", "System")


async def test_two_different_executives_and_each_is_told_who_the_other_was(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss")
    boss2 = await demo_sign_in(client, "boss2")

    status, first = await post(client, boss, "/cash-requests/cr_north_diesel/approve", {})
    assert status == 200, first
    assert first["state"] == "requested"
    assert [a["by_name"] for a in first["approval"]["approvals"]] == ["Simba Mutasa"]
    given = next(e for e in first["events"] if e["kind"] == "approval_given")
    assert (given["actor_name"], given["version"]) == ("Simba Mutasa", 1)

    status, again = await post(client, boss, "/cash-requests/cr_north_diesel/approve", {})
    assert (status, again["code"]) == (409, "APPROVAL_ALREADY_GIVEN")

    status, second = await post(client, boss2, "/cash-requests/cr_north_diesel/approve", {})
    assert status == 200, second
    assert second["state"] == "approved"
    assert [a["by_name"] for a in second["approval"]["approvals"]] == ["Simba Mutasa", "Ruvimbo Sithole"]
    bodies = list((await riverbed.execute(select(Notification.body))).scalars())
    assert any("First approved by Simba Mutasa" in b for b in bodies)
    told = (
        await riverbed.execute(select(Notification).where(Notification.kind == "cash_second_approval_given"))
    ).scalar_one()
    assert told.recipient_user_id == "usr_simba"
    assert "Ruvimbo Sithole gave the second approval after Simba Mutasa" in told.body


async def test_a_requester_never_approves_their_own_request(client: AsyncClient, riverbed: AsyncSession) -> None:
    await riverbed.execute(update(User).where(User.id == "usr_tatenda").values(role="boss"))
    manager = await demo_sign_in(client, "manager")
    status, _ = await post(client, manager, "/cash-requests/cr_north_diesel/approve", {})
    assert status == 403


async def test_a_split_purchase_is_refused_and_the_fifth_refusal_tells_the_executives(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """additions.md §L: the same case as approvals.test.ts "refuses a second request to the same supplier"."""
    manager = await demo_sign_in(client, "manager")
    first = await create(client, manager, other(usd("400.00"), "Acme Hardware"))
    status, split = await post(client, manager, "/cash-requests", other(usd("300.00"), "acme hardware"))
    elsewhere = await create(client, manager, other(usd("300.00"), "Bindura Spares"))
    no_supplier = await create(client, manager, {**other(usd("20.00"), "x"), "supplier": None})
    for i in range(2, 6):
        await post(client, manager, "/cash-requests", other(usd(f"{10 * i}.00"), "Acme Hardware"))

    assert (status, split["code"]) == (409, "SPLIT_PURCHASE")
    assert split["errors"] == [
        {
            "field": "supplier",
            "message": 'Add it to "Test purchase" instead: one purchase is not split into smaller requests',
        }
    ]
    assert elsewhere["approval"]["required"] == 1
    assert no_supplier["state"] == "requested"
    notices = list(
        (await riverbed.execute(select(Notification).where(Notification.kind == "cash_split_attempts"))).scalars()
    )
    assert len(notices) == 1
    assert "Tatenda Moyo has been refused 5 times in 30 days" in notices[0].body
    attempts = list((await riverbed.execute(select(SplitAttempt.open_request_id))).scalars())
    assert attempts == [first["id"]] * 5


async def test_the_amount_is_the_items_plus_the_charges(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    lines = [{"description": "Grinding discs", "amount": usd("80.00")}]
    charges = [{"kind": "transport", "amount": usd("20.00")}]
    status, wrong = await post(
        client, manager, "/cash-requests", {**other(usd("90.00"), "X"), "lines": lines, "charges": charges}
    )
    assert (status, wrong["errors"]) == (
        422,
        [{"field": "amount.amount", "message": "Items and charges add up to 100.00"}],
    )
    right = await create(client, manager, {**other(usd("100.00"), "X"), "lines": lines, "charges": charges})
    assert right["charges"] == [{"kind": "transport", "description": None, "amount": usd("20.00")}]


async def test_zwg_is_assessed_at_the_recorded_rate(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    request = await create(client, manager, other({"amount": "13279.70", "currency": "ZWG"}, "Z"))
    approval = request["approval"]
    assert approval["total_usd"] == usd("500.00")
    assert approval["rate"]["zwg_per_usd"] == "26.5594"
    assert (approval["blocked_reason"], approval["required"]) == (None, 1)


async def test_zwg_waits_for_a_rate_in_the_last_7_days(client: AsyncClient, riverbed: AsyncSession) -> None:
    await riverbed.execute(ExchangeRate.__table__.delete())
    manager = await demo_sign_in(client, "manager")
    request = await create(client, manager, other({"amount": "1000.00", "currency": "ZWG"}, "Z"))
    assert "No ZWG rate recorded" in request["approval"]["blocked_reason"]
    boss = await demo_sign_in(client, "boss")
    status, refused = await post(client, boss, f"/cash-requests/{request['id']}/approve", {})
    assert (status, refused["code"]) == (422, "EXCHANGE_RATE_MISSING")

    cashier = await demo_sign_in(client, "cashier")
    rate = {"date": "2026-11-28", "zwg_per_usd": "26.5594", "source": "RBZ daily sheet"}
    status, recorded = await post(client, cashier, "/exchange-rates", rate)
    assert (status, recorded["recorded_by_name"]) == (201, "Nyasha Gumbo")
    employee = await demo_sign_in(client, "employee", app="employee")
    status, _ = await post(client, employee, "/exchange-rates", rate)
    assert status == 403
    status, approved = await post(client, boss, f"/cash-requests/{request['id']}/approve", {})
    assert (status, approved["state"]) == (200, "approved")


async def test_a_change_makes_a_new_version_that_needs_fresh_approval(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss")
    await post(client, boss, "/cash-requests/cr_north_diesel/approve", {})
    manager = await demo_sign_in(client, "manager")
    status, revised = await post(
        client,
        manager,
        "/cash-requests/cr_north_diesel/revise",
        {"reason": "Depot price went up", "amount": usd("2600.00")},
    )
    assert status == 200, revised
    assert (revised["version"], revised["state"], revised["amount"]) == (2, "requested", usd("2600.00"))
    assert revised["approval"]["approvals"] == []
    event = next(e for e in revised["events"] if e["kind"] == "revised")
    assert (event["actor_name"], event["version"], event["note"]) == ("Tatenda Moyo", 2, "Depot price went up")
    assert event["changes"] == [{"field": "amount", "old": "2500.00 USD", "new": "2600.00 USD"}]
    assert any(e["kind"] == "approval_given" and e["version"] == 1 for e in revised["events"])


async def test_a_change_needs_a_reason_and_a_real_change_and_not_after_release(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    status, _ = await post(client, manager, "/cash-requests/cr_north_water/revise", {"amount": usd("60.00")})
    assert status == 422
    status, same = await post(
        client, manager, "/cash-requests/cr_north_water/revise", {"reason": "x", "amount": usd("45.00")}
    )
    assert status == 422 and "Nothing changed" in same["detail"]
    status, _ = await post(
        client, manager, "/cash-requests/cr_ex01_hose/revise", {"reason": "x", "amount": usd("1.00")}
    )
    assert status == 409


async def test_executive_counts_only_what_they_can_act_on(client: AsyncClient, riverbed: AsyncSession) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")
    await post(client, boss, "/cash-requests/cr_north_diesel/approve", {})
    url = "/api/v1/executive/summary?from=2026-11-28&to=2026-11-29"
    mine = (await client.get(url, headers=boss.headers)).json()["decisions"]
    assert (mine["cash_requests"], mine["cash_waiting_on_others"]) == (1, 1)
    boss2 = await demo_sign_in(client, "boss2", app="executive")
    theirs = (await client.get(url, headers=boss2.headers)).json()["decisions"]
    assert (theirs["cash_requests"], theirs["cash_waiting_on_others"]) == (2, 0)


GOODS: dict[str, Any] = {
    "section_id": "sec_north", "purpose": "Grinding discs", "category": "other", "supplier": "Bindura Spares",
    "fulfilment": "direct_purchase", "amount": usd("120.00"),
    "lines": [{"description": "Grinding disc", "amount": usd("100.00"), "quantity": 10, "unit": "pcs"}],
    "charges": [{"kind": "delivery", "amount": usd("20.00")}],
}  # fmt: skip


async def test_a_direct_purchase_needs_a_supplier_and_a_payment_reference(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    status, no_supplier = await post(client, manager, "/cash-requests", {**GOODS, "supplier": None})
    assert (status, no_supplier["errors"]) == (422, [{"field": "supplier", "message": "Who is paid"}])
    request = await create(client, manager, GOODS)
    assert (request["fulfilment"], request["delivery_status"]) == ("direct_purchase", "awaiting_delivery")
    await post(client, await demo_sign_in(client, "boss"), f"/cash-requests/{request['id']}/approve", {})
    cashier = await demo_sign_in(client, "cashier")
    status, no_ref = await post(client, cashier, f"/cash-requests/{request['id']}/release", {})
    assert (status, no_ref["errors"]) == (
        422, [{"field": "reference", "message": "Bank, mobile-money or cheque reference"}],
    )  # fmt: skip
    status, paid = await post(client, cashier, f"/cash-requests/{request['id']}/release", {"reference": "EcoCash 8841"})
    assert status == 200, paid
    # ADD-65: paid is not delivered.
    assert (paid["state"], paid["payment_reference"], paid["delivery_status"]) == (
        "released", "EcoCash 8841", "awaiting_delivery",
    )  # fmt: skip


async def test_delivered_and_received_are_apart_by_different_people_and_partial_stays_open(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    request = await create(client, manager, GOODS)
    rid = request["id"]
    await post(client, await demo_sign_in(client, "boss"), f"/cash-requests/{rid}/approve", {})
    cashier = await demo_sign_in(client, "cashier")
    status, too_many = await post(
        client, cashier, f"/cash-requests/{rid}/deliveries", {"lines": [{"line_index": 0, "quantity": 11}]}
    )
    assert (status, too_many["errors"]) == (
        422,
        [{"field": "lines[0].quantity", "message": "At most 10 still to deliver"}],
    )
    _, delivered = await post(
        client, cashier, f"/cash-requests/{rid}/deliveries", {"lines": [{"line_index": 0, "quantity": 6}]}
    )
    assert delivered["delivery_status"] == "awaiting_receipt"
    first_id = delivered["deliveries"][0]["id"]

    farai = await demo_sign_in(client, "farai")
    _, own = await post(
        client, farai, f"/cash-requests/{rid}/deliveries", {"lines": [{"line_index": 0, "quantity": 1}]}
    )
    own_id = own["deliveries"][1]["id"]
    receive_one = {"lines": [{"line_index": 0, "accepted": 1, "damaged": 0}]}
    status, _ = await post(client, farai, f"/cash-requests/{rid}/deliveries/{own_id}/receive", receive_one)
    assert status == 403

    url = f"/cash-requests/{rid}/deliveries/{first_id}/receive"
    status, no_note = await post(client, manager, url, {"lines": [{"line_index": 0, "accepted": 5, "damaged": 1}]})
    assert (status, no_note["errors"]) == (
        422, [{"field": "note", "message": "A note is required when anything is damaged or short"}],
    )  # fmt: skip
    status, received = await post(
        client, manager, url, {"lines": [{"line_index": 0, "accepted": 5, "damaged": 1}], "note": "One disc cracked"}
    )
    assert status == 200, received
    check = received["deliveries"][0]["received"]
    assert check["received_by_name"] == "Tatenda Moyo"
    assert check["lines"] == [{"line_index": 0, "accepted": 5, "damaged": 1, "short": 0}]
    assert received["delivery_status"] == "awaiting_receipt"
    employee = await demo_sign_in(client, "employee", app="employee")
    status, _ = await post(client, employee, f"/cash-requests/{rid}/deliveries/{own_id}/receive", receive_one)
    assert status == 403
    _, last = await post(client, manager, f"/cash-requests/{rid}/deliveries/{own_id}/receive", receive_one)
    assert last["delivery_status"] == "partly_received"
    kinds = [(e["kind"], e["actor_name"]) for e in last["events"] if e["kind"] in ("delivered", "received")]
    assert kinds == [
        ("delivered", "Nyasha Gumbo"), ("delivered", "Farai Ncube"), ("received", "Tatenda Moyo"),
        ("received", "Tatenda Moyo"),
    ]  # fmt: skip
    dashboard = (await client.get("/api/v1/dashboard?date=2026-11-28", headers=manager.headers)).json()
    assert dashboard["deliveries_awaiting_receipt"] == 0
