"""additions.md Phase 8 (CQ-78): the same cases as packages/mocks/src/payroll.test.ts.

Pinned day 2026-11-28; the seeded pay run covers 22–28 Nov, prepared by Tatenda. Pay terms: Tinashe
USD 2.00 an hour (clocked 06:38–15:10 yesterday), Tafadzwa USD 14.00 and Kudakwashe USD 12.00 a day,
Takudzwa USD 300.00 a month, Tapiwa USD 0.10 a measured t; a USD 5.00 allowance and a USD 5.00 advance.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import SignedIn, demo_sign_in, idem

TODAY = "2026-11-28"


async def call(client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


def line(run: dict[str, Any], name: str) -> dict[str, Any]:
    found: dict[str, Any] = next(x for x in run["lines"] if x["employee"]["name"] == name)
    return found


async def test_pay_comes_from_terms_and_approved_records_and_no_terms_means_no_amount(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")

    status, run = await call(client, boss, "GET", "/pay-runs/pr_week")

    assert status == 200, run
    tinashe = line(run, "Tinashe Dube")
    assert (tinashe["basis"], tinashe["hours_clocked"], tinashe["base"]["amount"]) == ("hourly", 8.53, "17.07")
    assert (tinashe["amount_due"]["amount"], tinashe["balance"]["amount"]) == ("22.07", "22.07")
    tafadzwa = line(run, "Tafadzwa Chirwa")
    assert (tafadzwa["days_present"], tafadzwa["amount_due"]["amount"]) == (1, "14.00")
    assert tafadzwa["breakdown"] == ["1 day(s) present × USD 14.00 a day"]
    assert line(run, "Kudakwashe Marufu")["amount_due"] == {"amount": "7.00", "currency": "USD"}
    takudzwa = line(run, "Takudzwa Banda")
    assert (takudzwa["amount_due"]["amount"], takudzwa["breakdown"]) == (
        "70.00", ["USD 300.00 a month, pro rata for 7 day(s)"],
    )  # fmt: skip
    tapiwa = line(run, "Tapiwa Mlambo")
    assert (tapiwa["basis"], tapiwa["output"], tapiwa["amount_due"]["amount"]) == ("output", 0, "0.00")
    nomsa = line(run, "Nomsa Ndlovu")
    assert (nomsa["days_present"], nomsa["base"], nomsa["amount_due"], nomsa["missing"]) == (
        1, None, None, "Pay terms not set",
    )  # fmt: skip
    assert (run["status"], run["employees_without_terms"]) == ("prepared", 4)
    # additions.md §L: within USD 500 one executive approves; paid from the week's salaries line.
    assert (run["approvals_required"], run["approvals"], run["total_usd"]["amount"]) == (1, [], "113.07")
    check = run["budget_check"]
    assert (check["category"], check["budget"]["amount"], check["spent"]["amount"], check["within"]) == (
        "salaries", "500.00", "0.00", True,
    )  # fmt: skip
    assert run["totals"] == [
        {"currency": "USD", "due": {"amount": "113.07", "currency": "USD"},
         "paid": {"amount": "0.00", "currency": "USD"}, "outstanding": {"amount": "113.07", "currency": "USD"}},
    ]  # fmt: skip


async def test_approval_is_by_someone_else_and_a_later_change_needs_approval_again(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss", app="executive")

    by_manager, _ = await call(client, manager, "POST", "/pay-runs/pr_week/approve")
    _, early_pay = await call(
        client, manager, "POST", "/pay-runs/pr_week/payments",
        {"employee_id": "usr_tafadzwa", "amount": "14", "date": TODAY, "reference": "R1", "method": "cash",
         "funding_source": "head_office", "paid_by": "Head office"},
    )  # fmt: skip
    _, approved = await call(client, boss, "POST", "/pay-runs/pr_week/approve")
    _, changed = await call(
        client, manager, "POST", "/pay-runs/pr_week/adjustments",
        {"employee_id": "usr_tafadzwa", "kind": "overtime", "amount": "6", "note": "Two hours on Sunday"},
    )  # fmt: skip
    _, reapproved = await call(client, boss, "POST", "/pay-runs/pr_week/approve")

    assert by_manager == 403
    assert early_pay["code"] == "SEQUENCE_VIOLATION"
    assert (approved["status"], approved["version"], approved["approved_by_name"]) == ("approved", 1, "Simba Mutasa")
    assert (changed["status"], changed["version"], changed["approved_by_name"]) == ("prepared", 2, None)
    assert [h["kind"] for h in changed["history"]] == ["prepared", "approved", "adjusted", "needs_approval_again"]
    assert line(reapproved, "Tafadzwa Chirwa")["amount_due"] == {"amount": "20.00", "currency": "USD"}


async def test_pay_is_recorded_against_the_balance_and_employees_see_only_their_own(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss", app="executive")
    employee = await demo_sign_in(client, "employee", app="employee")

    _, before = await call(client, employee, "GET", "/me/pay")
    await call(client, boss, "POST", "/pay-runs/pr_week/approve")
    pay = {"date": TODAY, "method": "mobile_money", "funding_source": "head_office", "paid_by": "Head office"}
    _, over = await call(
        client, manager, "POST", "/pay-runs/pr_week/payments",
        {**pay, "employee_id": "usr_tinashe", "amount": "30", "reference": "EC-1"},
    )  # fmt: skip
    _, no_terms = await call(
        client, manager, "POST", "/pay-runs/pr_week/payments",
        {**pay, "employee_id": "usr_nomsa", "amount": "1", "reference": "x"},
    )  # fmt: skip
    _, paid = await call(
        client, manager, "POST", "/pay-runs/pr_week/payments",
        {**pay, "employee_id": "usr_tinashe", "amount": "20", "reference": "EC-2"},
    )  # fmt: skip
    _, mine = await call(client, employee, "GET", "/me/pay")
    runs, _ = await call(client, employee, "GET", "/pay-runs")

    assert before == []
    assert over["errors"] == [{"field": "amount", "message": "At most USD 22.07"}]
    assert no_terms["errors"][0]["field"] == "employee_id"
    tinashe = line(paid, "Tinashe Dube")
    assert (tinashe["paid"]["amount"], tinashe["balance"]["amount"]) == ("20.00", "2.07")
    assert (tinashe["payments"][0]["method"], tinashe["payments"][0]["reference"]) == ("mobile_money", "EC-2")
    assert (tinashe["payments"][0]["funding_source"], tinashe["payments"][0]["paid_by_name"]) == (
        "head_office", "Head office",
    )  # fmt: skip
    assert len(mine) == 1
    assert (mine[0]["line"]["employee"]["name"], mine[0]["line"]["balance"]["amount"]) == ("Tinashe Dube", "2.07")
    assert runs == 403


async def test_a_pay_run_period_never_overlaps_and_is_never_in_the_future(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")

    _, overlap = await call(
        client, manager, "POST", "/pay-runs", {"period_from": "2026-11-26", "period_to": "2026-11-27"}
    )
    _, future = await call(
        client, manager, "POST", "/pay-runs", {"period_from": "2026-11-29", "period_to": "2026-11-30"}
    )
    status, good = await call(
        client, manager, "POST", "/pay-runs", {"period_from": "2026-11-15", "period_to": "2026-11-21"}
    )

    assert overlap["errors"] == [{"field": "period_from", "message": "Overlaps the pay run 2026-11-22 to 2026-11-28"}]
    assert future["errors"][0]["field"] == "period_to"
    assert status == 201, good
    assert (good["status"], good["prepared_by_name"], good["version"]) == ("prepared", "Tatenda Moyo", 1)


async def test_new_terms_close_the_current_ones_and_terms_are_restricted(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    employee = await demo_sign_in(client, "employee", app="employee")
    body = {"employee_id": "usr_kuda", "basis": "daily", "currency": "USD", "rate": "13"}

    _, early = await call(client, manager, "POST", "/pay-terms", {**body, "effective_from": "2026-10-01"})
    status, made = await call(client, manager, "POST", "/pay-terms", {**body, "effective_from": "2026-12-01"})
    _, no_unit = await call(
        client, manager, "POST", "/pay-terms",
        {"employee_id": "usr_nomsa", "basis": "output", "currency": "USD", "rate": "0.1",
         "effective_from": "2026-12-01"},
    )  # fmt: skip
    _, page = await call(client, manager, "GET", "/pay-terms?employee_id=usr_kuda")
    by_employee, _ = await call(client, employee, "GET", "/pay-terms")

    assert early["errors"][0]["field"] == "effective_from"
    assert status == 201, made
    assert (made["rate"]["amount"], made["effective_to"], made["set_by_name"]) == ("13.00", None, "Tatenda Moyo")
    assert no_unit["errors"][0]["field"] == "output_unit"
    assert [(t["effective_from"], t["effective_to"]) for t in page["items"]] == [
        ("2026-12-01", None), ("2026-10-29", "2026-11-30"),
    ]  # fmt: skip
    assert by_employee == 403


async def test_two_executives_above_the_limit_and_a_change_after_the_first_needs_both_again(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """additions.md §L: the same case as payroll.test.ts "needs two different executives above USD 500"."""
    manager = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss", app="executive")
    boss2 = await demo_sign_in(client, "boss2", app="executive")
    bonus = {"employee_id": "usr_tafadzwa", "kind": "allowance", "amount": "400", "note": "Bonus for the week"}
    await call(client, manager, "POST", "/pay-runs/pr_week/adjustments", bonus)
    _, first = await call(client, boss, "POST", "/pay-runs/pr_week/approve")
    _, again = await call(client, boss, "POST", "/pay-runs/pr_week/approve")
    _, changed = await call(
        client, manager, "POST", "/pay-runs/pr_week/adjustments",
        {"employee_id": "usr_tafadzwa", "kind": "overtime", "amount": "1", "note": "One more hour"},
    )  # fmt: skip
    await call(client, boss, "POST", "/pay-runs/pr_week/approve")
    _, second = await call(client, boss2, "POST", "/pay-runs/pr_week/approve")

    assert (first["status"], first["approvals_required"], first["total_usd"]["amount"]) == ("prepared", 2, "513.07")
    assert [a["by_name"] for a in first["approvals"]] == ["Simba Mutasa"]
    assert (first["budget_check"]["within"], first["budget_check"]["overrun"]["amount"]) == (False, "13.07")
    assert again["code"] == "APPROVAL_ALREADY_GIVEN"
    assert (changed["version"], changed["approvals"]) == (2, [])
    assert (second["status"], second["approved_by_name"]) == ("approved", "Ruvimbo Sithole")
    assert [a["by_name"] for a in second["approvals"]] == ["Simba Mutasa", "Ruvimbo Sithole"]
    assert [h["kind"] for h in second["history"]] == [
        "prepared", "adjusted", "approval_given", "adjusted", "needs_approval_again", "approval_given", "approved",
    ]  # fmt: skip


async def test_only_the_cashier_pays_from_site_cash_and_head_office_pay_names_who_paid(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    cashier = await demo_sign_in(client, "cashier")
    await call(client, await demo_sign_in(client, "boss", app="executive"), "POST", "/pay-runs/pr_week/approve")

    def pay(source: str, **extra: str) -> dict[str, str]:
        return {"employee_id": "usr_tinashe", "amount": "10", "date": TODAY, "reference": "V-1", "method": "cash",
                "funding_source": source, **extra}  # fmt: skip

    by_manager, _ = await call(client, manager, "POST", "/pay-runs/pr_week/payments", pay("site_cash"))
    _, no_payer = await call(client, manager, "POST", "/pay-runs/pr_week/payments", pay("head_office"))
    status, by_cashier = await call(client, cashier, "POST", "/pay-runs/pr_week/payments", pay("site_cash"))

    assert by_manager == 403
    assert no_payer["errors"] == [{"field": "paid_by", "message": "Name who paid (or Head office)"}]
    assert status == 201, by_cashier
    payment = line(by_cashier, "Tinashe Dube")["payments"][0]
    assert (payment["funding_source"], payment["paid_by_name"]) == ("site_cash", "Nyasha Gumbo")
