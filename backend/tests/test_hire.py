"""additions.md Phase 6 (CQ-76): the same cases as packages/mocks/src/hire.test.ts.

Pinned day 2026-11-28 (07:00 Harare). Seeded: FL 01 hired from Chitungwiza Plant Hire at USD 45.00 an hour,
6 h a day at least, standby at 50 %, breakdowns not charged. Two days ago: 7 h working + 2 h standby,
verified; yesterday: 3 h working + 4 h breakdown, not verified. Invoiced USD 360.00, paid USD 200.00.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import SignedIn, demo_sign_in, idem

TODAY = "2026-11-28"
YESTERDAY = "2026-11-27"
TWO_DAYS_AGO = "2026-11-26"


async def call(client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


async def test_time_is_charged_by_the_agreement_and_only_verified_time_is_incurred(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")

    status, detail = await call(client, boss, "GET", "/hire-agreements/hire_fl01")

    assert status == 200, detail
    yesterday, older = detail["entries"]
    assert (older["chargeable"], older["cost"]["amount"], older["verified_by_name"]) == (
        {"quantity": 8, "unit": "h"}, "360.00", "Tatenda Moyo",
    )  # fmt: skip
    assert (yesterday["chargeable"], yesterday["cost"]["amount"], yesterday["verified_by_name"]) == (
        {"quantity": 6, "unit": "h"}, "270.00", None,
    )  # fmt: skip
    assert "Minimum 6 h a day applies" in yesterday["basis"]
    assert "4 h breakdown, not charged" in yesterday["basis"]
    totals = detail["totals"]
    assert (totals["productive_h"], totals["chargeable"], totals["unverified_entries"]) == (
        7,
        {"quantity": 8, "unit": "h"},
        1,
    )
    assert totals["cost_incurred"] == {"amount": "360.00", "currency": "USD"}
    assert (totals["invoiced"]["amount"], totals["paid"]["amount"], totals["balance"]["amount"]) == (
        "360.00", "200.00", "160.00",
    )  # fmt: skip


async def test_a_day_is_verified_by_a_different_person(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai")
    manager = await demo_sign_in(client, "manager")
    url = "/hire-agreements/hire_fl01/time-entries/hte_fl01_y/verify"

    own, _ = await call(client, farai, "POST", url)
    status, other = await call(client, manager, "POST", url)
    _, twice = await call(client, manager, "POST", url)

    assert own == 403
    assert status == 200, other
    assert other["totals"]["cost_incurred"] == {"amount": "630.00", "currency": "USD"}
    assert twice["code"] == "SEQUENCE_VIOLATION"


async def test_an_agreement_is_recorded_and_its_rules_are_checked(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    employee = await demo_sign_in(client, "employee", app="employee")
    body = {
        "equipment_id": "eq_ex02", "supplier": "Mutare Earthmovers", "reference": "ME-77", "starts_on": "2026-11-20",
        "currency": "USD", "rate": "320", "rate_basis": "daily", "standby_rule": "full_rate",
        "breakdown_rule": "not_charged", "fuel_by": "site", "maintenance_by": "owner",
    }  # fmt: skip

    _, again = await call(client, manager, "POST", "/hire-agreements", {**body, "equipment_id": "eq_fl01"})
    _, no_pct = await call(client, manager, "POST", "/hire-agreements", {**body, "standby_rule": "part_rate"})
    _, min_daily = await call(client, manager, "POST", "/hire-agreements", {**body, "minimum_hours_per_day": 4})
    status, made = await call(client, manager, "POST", "/hire-agreements", body)
    url = f"/hire-agreements/{made['agreement']['id']}/time-entries"
    _, day = await call(
        client, manager, "POST", url, {"date": YESTERDAY, "working_h": 6, "standby_h": 2, "breakdown_h": 0}
    )
    _, idle = await call(
        client, manager, "POST", url, {"date": TWO_DAYS_AGO, "working_h": 0, "standby_h": 0, "breakdown_h": 9}
    )
    _, twice = await call(
        client, manager, "POST", url, {"date": YESTERDAY, "working_h": 1, "standby_h": 0, "breakdown_h": 0}
    )
    _, too_many = await call(
        client, manager, "POST", url, {"date": "2026-11-25", "working_h": 20, "standby_h": 5, "breakdown_h": 0}
    )
    by_employee, _ = await call(client, employee, "POST", "/hire-agreements", body)

    assert again["errors"] == [
        {"field": "equipment_id", "message": "FL 01 already has an active hire agreement (CPH-HA-2026-031)"}
    ]
    assert no_pct["errors"][0]["field"] == "standby_pct"
    assert min_daily["errors"][0]["field"] == "minimum_hours_per_day"
    assert status == 201, made
    assert (made["agreement"]["rate"], made["agreement"]["status"], made["agreement"]["created_by_name"]) == (
        {"amount": "320.00", "currency": "USD"}, "active", "Tatenda Moyo",
    )  # fmt: skip
    # A daily rate charges a day with any chargeable time; a breakdown-only day is not charged.
    assert (day["entries"][0]["chargeable"], day["entries"][0]["cost"]["amount"]) == (
        {"quantity": 1, "unit": "day"}, "320.00",
    )  # fmt: skip
    breakdown_day = next(e for e in idle["entries"] if e["date"] == TWO_DAYS_AGO)
    assert (breakdown_day["chargeable"], breakdown_day["cost"]["amount"]) == ({"quantity": 0, "unit": "day"}, "0.00")
    assert twice["errors"] == [{"field": "date", "message": f"{YESTERDAY} is already recorded"}]
    assert too_many["errors"][0]["field"] == "breakdown_h"
    assert by_employee == 403


async def test_payments_never_exceed_invoices_and_an_ended_hire_takes_no_time(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    base = "/hire-agreements/hire_fl01"

    _, over = await call(
        client, manager, "POST", f"{base}/payments", {"reference": "CBZ-1", "date": TODAY, "amount": "200.00"}
    )
    _, invoice = await call(
        client, manager, "POST", f"{base}/invoices", {"reference": "CPH-INV-0413", "date": TODAY, "amount": "270"}
    )
    _, paid = await call(
        client, manager, "POST", f"{base}/payments", {"reference": "CBZ-2", "date": TODAY, "amount": "200.00"}
    )
    _, early = await call(client, manager, "POST", f"{base}/end", {"ends_on": TWO_DAYS_AGO})
    _, ended = await call(client, manager, "POST", f"{base}/end", {"ends_on": TODAY, "closing_meter_h": 4190})
    _, late = await call(
        client,
        manager,
        "POST",
        f"{base}/time-entries",
        {"date": TODAY, "working_h": 1, "standby_h": 0, "breakdown_h": 0},
    )
    _, page = await call(client, manager, "GET", "/hire-agreements?equipment_id=eq_fl01")

    assert over["errors"] == [{"field": "amount", "message": "Paid would exceed the USD 360.00 invoiced"}]
    assert invoice["totals"]["invoiced"] == {"amount": "630.00", "currency": "USD"}
    assert (paid["totals"]["paid"]["amount"], paid["totals"]["balance"]["amount"]) == ("400.00", "230.00")
    assert early["errors"][0] == {"field": "ends_on", "message": f"Time is recorded up to {YESTERDAY}"}
    assert (ended["agreement"]["status"], ended["agreement"]["closing_meter_h"]) == ("ended", 4190)
    assert late["code"] == "SEQUENCE_VIOLATION"
    assert len(page["items"]) == 1
