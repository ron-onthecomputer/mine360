"""additions.md §L phases 12-13 (CQ-82, CQ-83): the same cases as packages/mocks/src/after-release.test.ts.

Changes after release, closing goods that will never arrive, what suppliers owe, and the site cash book.
Pinned day 2026-11-28, 07:00 Harare. cr_ex01_hose: $200 released, $180 verified, $20 returned, on the
parts line with $10 left.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import SignedIn, demo_sign_in, idem

HOSE = "cr_ex01_hose"
TODAY = "2026-11-28"


def usd(amount: str) -> dict[str, str]:
    return {"amount": amount, "currency": "USD"}


async def call(client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


# --- changes after release --------------------------------------------------------------------------


async def test_the_extra_is_approved_at_the_new_totals_level_then_released(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai")
    boss = await demo_sign_in(client, "boss", app="executive")
    cashier = await demo_sign_in(client, "cashier")

    _, revise = await call(
        client, farai, "POST", f"/cash-requests/{HOSE}/revise", {"reason": "x", "amount": usd("250")}
    )
    status, changed = await call(
        client, farai, "POST", f"/cash-requests/{HOSE}/amendments",
        {"reason": "Two more fittings at the shop", "extra": usd("50.00")},
    )  # fmt: skip
    _, another = await call(
        client, farai, "POST", f"/cash-requests/{HOSE}/amendments", {"reason": "x", "extra": usd("1.00")}
    )
    _, early = await call(client, cashier, "POST", f"/cash-requests/{HOSE}/release", {})
    amendment = changed["amendments"][0]
    own, _ = await call(client, farai, "POST", f"/cash-requests/{HOSE}/amendments/{amendment['id']}/approve", {})
    _, approved = await call(client, boss, "POST", f"/cash-requests/{HOSE}/amendments/{amendment['id']}/approve", {})
    _, released = await call(client, cashier, "POST", f"/cash-requests/{HOSE}/release", {})

    assert "Ask for a change after release" in revise["detail"]
    assert status == 200, changed
    assert (changed["amount"], changed["released"]) == (usd("200.00"), usd("200.00"))
    assert (amendment["extra"], amendment["new_total"], amendment["status"]) == (
        usd("50.00"),
        usd("250.00"),
        "requested",
    )
    assert (amendment["approvals_required"], amendment["within_budget"]) == (1, False)
    assert another["code"] == "SEQUENCE_VIOLATION"
    assert "waits for approval" in early["detail"]
    assert own == 403
    assert (approved["amount"], approved["released"]) == (usd("250.00"), usd("200.00"))
    assert (approved["amendments"][0]["status"], approved["amendments"][0]["decided_by_name"]) == (
        "approved", "Simba Mutasa",
    )  # fmt: skip
    assert (released["released"], released["unexplained"], released["state"]) == (
        usd("250.00"), usd("50.00"), "partially_accounted",
    )  # fmt: skip
    assert released["amendments"][0]["status"] == "released"
    # Events are in time order; the seeded ones run later in the day than the pinned 07:00.
    last = next(e for e in released["events"] if e["kind"] == "released" and e["amount"] == usd("50.00"))
    assert (last["kind"], last["amount"], last["note"]) == (
        "released", usd("50.00"), "Extra for change 1: Two more fittings at the shop",
    )  # fmt: skip


async def test_the_system_approves_an_extra_within_the_requests_own_line(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai")
    _, changed = await call(
        client, farai, "POST", f"/cash-requests/{HOSE}/amendments", {"reason": "Thread tape", "extra": usd("5.00")}
    )
    amendment = changed["amendments"][0]
    assert (amendment["status"], amendment["approvals_required"], amendment["within_budget"]) == ("approved", 0, True)
    assert (amendment["decided_by_name"], changed["amount"]) == ("System", usd("205.00"))


async def test_two_executives_above_the_limit_and_a_reason_to_reject(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai")
    boss = await demo_sign_in(client, "boss", app="executive")
    boss2 = await demo_sign_in(client, "boss2", app="executive")
    _, changed = await call(
        client, farai, "POST", f"/cash-requests/{HOSE}/amendments", {"reason": "Bigger pump", "extra": usd("400.00")}
    )
    aid = changed["amendments"][0]["id"]
    _, first = await call(client, boss, "POST", f"/cash-requests/{HOSE}/amendments/{aid}/approve", {})
    _, twice = await call(client, boss, "POST", f"/cash-requests/{HOSE}/amendments/{aid}/approve", {})
    _, no_reason = await call(client, boss2, "POST", f"/cash-requests/{HOSE}/amendments/{aid}/reject", {})

    assert (changed["amendments"][0]["approvals_required"], changed["amendments"][0]["total_usd"]) == (2, usd("600.00"))
    assert first["amendments"][0]["status"] == "requested"
    assert [a["by_name"] for a in first["amendments"][0]["approvals"]] == ["Simba Mutasa"]
    assert twice["code"] == "APPROVAL_ALREADY_GIVEN"
    assert no_reason["errors"] == [{"field": "note", "message": "A reason is required"}]


# --- goods that will never arrive, and what suppliers owe ---------------------------------------------

GOODS = {
    "section_id": "sec_north", "purpose": "Grinding discs", "category": "other", "supplier": "Bindura Spares",
    "fulfilment": "direct_purchase", "amount": usd("100.00"),
    "lines": [{"description": "Grinding disc", "amount": usd("100.00"), "quantity": 10, "unit": "pcs"}],
}  # fmt: skip


async def paid_and_partly_received(client: AsyncClient) -> str:
    manager = await demo_sign_in(client, "manager")
    cashier = await demo_sign_in(client, "cashier")
    _, request = await call(client, manager, "POST", "/cash-requests", GOODS)
    await call(
        client,
        await demo_sign_in(client, "boss", app="executive"),
        "POST",
        f"/cash-requests/{request['id']}/approve",
        {},
    )
    await call(client, cashier, "POST", f"/cash-requests/{request['id']}/release", {"reference": "EcoCash 9001"})
    _, delivered = await call(
        client,
        cashier,
        "POST",
        f"/cash-requests/{request['id']}/deliveries",
        {"lines": [{"line_index": 0, "quantity": 6}]},
    )
    delivery_id = delivered["deliveries"][0]["id"]
    await call(
        client, manager, "POST", f"/cash-requests/{request['id']}/deliveries/{delivery_id}/receive",
        {"lines": [{"line_index": 0, "accepted": 5, "damaged": 1}], "note": "One cracked"},
    )  # fmt: skip
    return str(request["id"])


async def test_closing_needs_an_executive_and_a_paid_purchase_leaves_a_refund_owed(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    rid = await paid_and_partly_received(client)
    manager = await demo_sign_in(client, "manager")
    reason = "Supplier out of stock"
    _, too_many = await call(
        client,
        manager,
        "POST",
        f"/cash-requests/{rid}/closures",
        {"lines": [{"line_index": 0, "quantity": 6}], "reason": reason},
    )
    _, proposed = await call(
        client,
        manager,
        "POST",
        f"/cash-requests/{rid}/closures",
        {"lines": [{"line_index": 0, "quantity": 5}], "reason": reason},
    )
    cid = proposed["closures"][0]["id"]
    by_proposer, _ = await call(client, manager, "POST", f"/cash-requests/{rid}/closures/{cid}/approve", {})
    boss = await demo_sign_in(client, "boss", app="executive")
    _, approved = await call(client, boss, "POST", f"/cash-requests/{rid}/closures/{cid}/approve", {})

    assert too_many["errors"] == [{"field": "lines[0].quantity", "message": "At most 5 outstanding"}]
    closure = proposed["closures"][0]
    assert (closure["status"], closure["value"], closure["proposed_by_name"]) == (
        "proposed",
        usd("50.00"),
        "Tatenda Moyo",
    )
    assert proposed["delivery_status"] == "partly_received"
    assert by_proposer == 403
    assert (approved["delivery_status"], approved["closures"][0]["status"]) == ("closed_short", "approved")
    assert len(approved["deliveries"]) == 1
    owed = approved["obligations"]
    assert [(o["kind"], o["amount"], o["status"], o["supplier"]) for o in owed] == [
        ("refund", usd("50.00"), "open", "Bindura Spares")
    ]


async def test_obligations_stay_open_until_settled_by_the_right_person_or_waived(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    rid = await paid_and_partly_received(client)
    manager = await demo_sign_in(client, "manager")
    cashier = await demo_sign_in(client, "cashier")
    boss = await demo_sign_in(client, "boss", app="executive")
    url = f"/cash-requests/{rid}/obligations"
    _, no_item = await call(client, manager, "POST", url, {"kind": "replacement", "reason": "Cracked disc"})
    _, raised = await call(
        client, manager, "POST", url, {"kind": "replacement", "reason": "Cracked disc", "line_index": 0, "quantity": 1}
    )
    _, credit = await call(
        client, manager, "POST", url, {"kind": "credit", "reason": "Late delivery discount", "amount": usd("5.00")}
    )
    replacement, owed = credit["obligations"]
    settle = "/supplier-obligations/{}/settle"
    cashier_replaces, _ = await call(
        client, cashier, "POST", settle.format(replacement["id"]), {"settlement": "replaced"}
    )
    _, replaced = await call(
        client,
        manager,
        "POST",
        settle.format(replacement["id"]),
        {"settlement": "replaced", "note": "New disc arrived"},
    )
    _, wrong_way = await call(client, cashier, "POST", settle.format(owed["id"]), {"settlement": "replaced"})
    by_raiser, _ = await call(client, manager, "POST", f"/supplier-obligations/{owed['id']}/waive", {"reason": "x"})
    _, open_page = await call(client, boss, "GET", "/supplier-obligations?status=open")
    _, waived = await call(
        client, boss, "POST", f"/supplier-obligations/{owed['id']}/waive", {"reason": "Supplier closed down"}
    )

    assert no_item["errors"][0]["field"] == "line_index"
    first = raised["obligations"][0]
    assert (first["kind"], first["item"], first["quantity"], first["status"]) == (
        "replacement",
        "Grinding disc",
        1,
        "open",
    )
    assert cashier_replaces == 403
    assert (replaced["status"], replaced["settlement"], replaced["settled_by_name"]) == (
        "settled",
        "replaced",
        "Tatenda Moyo",
    )
    assert wrong_way["errors"] == [{"field": "settlement", "message": "Use credited"}]
    assert by_raiser == 403
    assert [o["kind"] for o in open_page["items"]] == ["credit"]
    assert (waived["status"], waived["settlement_note"], waived["settled_by_name"]) == (
        "waived", "Supplier closed down", "Simba Mutasa",
    )  # fmt: skip


# --- the site cash book -----------------------------------------------------------------------------

PERIOD = "from=2026-11-22&to=2026-11-29"
OPENED_AT = "2026-11-26T04:00:00Z"


def usd_balance(book: dict[str, Any]) -> dict[str, Any]:
    found: dict[str, Any] = next(b for b in book["balances"] if b["currency"] == "USD")
    return found


async def test_the_cash_book_starts_at_its_opening_and_follows_every_movement(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    cashier = await demo_sign_in(client, "cashier")
    manager = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss", app="executive")
    entry = "/cash-book/entries"

    _, before = await call(client, boss, "GET", f"/cash-book?{PERIOD}")
    _, no_opening = await call(
        client, cashier, "POST", entry,
        {"kind": "transfer_in", "amount": usd("100.00"), "occurred_at": "2026-11-28T04:00:00Z", "reference": "T1"},
    )  # fmt: skip
    by_manager, _ = await call(
        client, manager, "POST", entry, {"kind": "opening", "amount": usd("1000.00"), "occurred_at": OPENED_AT}
    )
    status, _ = await call(
        client, cashier, "POST", entry,
        {"kind": "opening", "amount": usd("1000.00"), "occurred_at": OPENED_AT, "note": "Safe count"},
    )  # fmt: skip
    _, twice = await call(
        client, cashier, "POST", entry, {"kind": "opening", "amount": usd("5.00"), "occurred_at": OPENED_AT}
    )
    _, opened = await call(client, boss, "GET", f"/cash-book?{PERIOD}")
    _, no_reference = await call(
        client,
        cashier,
        "POST",
        entry,
        {"kind": "transfer_in", "amount": usd("100.00"), "occurred_at": "2026-11-28T04:00:00Z"},
    )
    await call(
        client, cashier, "POST", entry,
        {"kind": "transfer_in", "amount": usd("100.00"), "occurred_at": "2026-11-28T04:00:00Z", "reference": "CBZ-1"},
    )  # fmt: skip
    await call(client, boss, "POST", "/pay-runs/pr_week/approve")
    pay = {"date": TODAY, "method": "cash", "amount": "10"}
    await call(
        client, cashier, "POST", "/pay-runs/pr_week/payments",
        {**pay, "employee_id": "usr_tinashe", "reference": "V-1", "funding_source": "site_cash"},
    )  # fmt: skip
    await call(
        client, manager, "POST", "/pay-runs/pr_week/payments",
        {**pay, "employee_id": "usr_tafadzwa", "reference": "HO-1", "method": "bank_transfer",
         "funding_source": "head_office", "paid_by": "Head office"},
    )  # fmt: skip
    _, after = await call(client, boss, "GET", f"/cash-book?{PERIOD}")

    assert (usd_balance(before)["opening"], usd_balance(before)["balance"]) == (None, None)
    assert all(line["balance_after"] is None for line in before["lines"])
    assert no_opening["errors"] == [{"field": "kind", "message": "Opening balance first"}]
    assert by_manager == 403
    assert status == 201
    assert twice["code"] == "SEQUENCE_VIOLATION"
    assert no_reference["errors"] == [{"field": "reference", "message": "Bank or voucher reference"}]
    opened_balance = float(usd_balance(opened)["balance"]["amount"])
    moves = [x for x in opened["lines"] if x["occurred_at"] >= "2026-11-26T04:00:00Z" and x["kind"] != "opening"]
    expected = 1000 + sum((1 if x["direction"] == "in" else -1) * float(x["amount"]["amount"]) for x in moves)
    assert abs(opened_balance - expected) < 0.005
    assert opened["lines"][-1]["balance_after"] == usd_balance(opened)["balance"]
    assert abs(float(usd_balance(after)["balance"]["amount"]) - (opened_balance + 100 - 10)) < 0.005
    salary = [x for x in after["lines"] if x["kind"] == "salary_paid"]
    assert [(x["direction"], x["amount"], x["recorded_by_name"]) for x in salary] == [
        ("out", usd("10.00"), "Nyasha Gumbo")
    ]
    assert not any(x["reference"] == "HO-1" for x in after["lines"])
