"""Phases 3 and 4 of addons.md: fuel issue estimates (ADD-26), fuel per machine (ADD-27), invoices
(ADD-28), daily costs (ADD-29), profit and loss (ADD-30) and the period report (ADD-31)."""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import SignedIn, demo_sign_in, idem

TODAY, TOMORROW, YESTERDAY = "2026-11-28", "2026-11-29", "2026-11-27"


async def post(client: AsyncClient, who: SignedIn, path: str, body: dict[str, Any]) -> Response:
    return await client.post(f"/api/v1{path}", json=body, headers={**who.headers, **idem()})


def usd(amount: str) -> dict[str, str]:
    return {"amount": amount, "currency": "USD"}


async def test_a_fuel_issue_estimates_the_next_refill_and_the_output(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-26: usable = level − threshold; working h = (usable − travel there and back − idle) ÷ L/h."""
    chipo = await demo_sign_in(client, "storekeeper")
    issued = await post(
        client,
        chipo,
        "/fuel/movements",
        {
            "tank_id": "tank_main",
            "kind": "issue",
            # EX 01 had 100 L of its 110 L plan this morning (ADD-58): 5 L now, 5 L below.
            "litres": 5,
            "equipment_id": "eq_ex01",
            "deployment_id": "dep_ex01",
            "occurred_at": "2026-11-28T04:50:00Z",
            "level_after_l": 240,
        },
    )
    guessed = await post(
        client,
        chipo,
        "/fuel/movements",
        {
            "tank_id": "tank_main",
            "kind": "issue",
            "litres": 5,
            "equipment_id": "eq_ex01",
            "occurred_at": "2026-11-28T04:55:00Z",
        },
    )

    e = issued.json()["issue_estimate"]
    assert issued.status_code == 201, issued.text
    # EX 01: reserve 40 L, 4 km each way at 2 L/km, 1 h idle at 5 L/h, 20 L/h working,
    # 60 s cycle, 2 m³ × 80 % × 1.5 t/m³.
    assert (e["usable_l"], e["travel_l"], e["idle_l"], e["working_h"]) == (200, 16, 5, 9)  # (200 − 16 − 5) ÷ 20 = 8.95
    assert e["expected_output_t"] == 1288.8
    assert e["next_refill_at"] == "2026-11-28T16:23:00Z"  # 04:50 + 1.6 h travel + 1 h idle + 8.95 h = 11.55 h
    assert e["available"] is True
    assert any("Estimate" in a for a in e["assumptions"])
    assert "Assumes the tank held only" in guessed.json()["issue_estimate"]["assumptions"][0]


async def test_a_site_manager_sees_each_machines_fuel_today(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-27: issued, received, field-recorded and the estimate stay separate (INV-18). ADD-37: site-wide;
    section_id narrows it."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    rows = (await client.get("/api/v1/fuel/machines", headers=farai.headers)).json()
    south = await client.get("/api/v1/fuel/machines", params={"section_id": "sec_south"}, headers=farai.headers)

    by_code = {r["equipment_code"]: r for r in rows}
    assert {"EX 01", "FL 01", "TT 01", "TT 02", "EX 02", "TT 03"} <= set(by_code)
    assert by_code["TT 02"]["issued_l"] == 30
    assert by_code["TT 02"]["issues_today"][0]["recorded_by_name"]
    assert by_code["EX 01"]["fuel_type"] == "diesel"
    assert {r["equipment_code"] for r in south.json()} == {"EX 02", "TT 03"}


async def test_an_invoice_is_uploaded_like_a_receipt(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-28: receipt or invoice, PDF or photo, checked by content."""
    tatenda = await demo_sign_in(client, "manager")
    pdf = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"
    sent = await client.post(
        "/api/v1/cash-requests/cr_south_welding/receipts",
        data={"amount": "5.00", "currency": "USD", "kind": "invoice"},
        files={"file": ("invoice.pdf", pdf, "application/pdf")},
        headers={**tatenda.headers, **idem()},
    )
    bad_kind = await client.post(
        "/api/v1/cash-requests/cr_south_welding/receipts",
        data={"amount": "5.00", "currency": "USD", "kind": "photo"},
        files={"file": ("x.pdf", pdf, "application/pdf")},
        headers={**tatenda.headers, **idem()},
    )

    assert sent.status_code == 201, sent.text
    assert sent.json()["kind"] == "invoice"
    assert bad_kind.json()["errors"] == [{"field": "kind", "message": "Receipt or invoice"}]


async def test_costs_are_recorded_by_management_and_corrected_not_edited(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-29: hire names the machine or supplier; a correction changes the amount on read (INV-21)."""
    tatenda = await demo_sign_in(client, "manager")
    simba = await demo_sign_in(client, "boss")
    chipo = await demo_sign_in(client, "storekeeper")

    hire = await post(
        client, tatenda, "/costs", {"date": TODAY, "category": "hire", "description": "Bowser", "amount": usd("90.00")}
    )
    wages = await post(
        client,
        tatenda,
        "/costs",
        {"date": TODAY, "category": "wages", "description": "Overtime", "amount": usd("80.00")},
    )
    by_supervisor = await post(
        client, chipo, "/costs", {"date": TODAY, "category": "other", "description": "x", "amount": usd("1.00")}
    )
    cost_id = wages.json()["id"]
    await post(
        client,
        tatenda,
        "/corrections",
        {
            "target_type": "cost_entry",
            "target_id": cost_id,
            "field": "amount",
            "new_value": 85,
            "reason": "Rate was 8.50/h",
        },
    )
    pending = (await client.get("/api/v1/corrections", params={"target_id": cost_id}, headers=tatenda.headers)).json()
    await post(
        client, simba, f"/corrections/{pending['items'][0]['id']}/decision", {"decision": "accepted", "note": "Checked"}
    )
    listed = (await client.get("/api/v1/costs", params={"from": TODAY, "to": TOMORROW}, headers=simba.headers)).json()

    assert hire.json()["errors"] == [{"field": "equipment_id", "message": "Choose the machine or name the supplier"}]
    assert by_supervisor.status_code == 403
    corrected = next(c for c in listed if c["id"] == cost_id)
    assert (corrected["amount"], corrected["corrected"]) == (usd("85.00"), True)


async def test_profit_and_loss_counts_cash_once(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-30: gold sold against each cost; cash that paid a recorded cost is not counted twice."""
    tatenda = await demo_sign_in(client, "manager")
    period = {"from": YESTERDAY, "to": TOMORROW}

    before = (await client.get("/api/v1/reports/pnl", params=period, headers=tatenda.headers)).json()
    await post(
        client,
        tatenda,
        "/costs",
        {
            "date": TODAY,
            "category": "running",
            "description": "EX 01 hydraulic hose",
            "amount": usd("180.00"),
            "cash_request_id": "cr_ex01_hose",
        },
    )
    after = (await client.get("/api/v1/reports/pnl", params=period, headers=tatenda.headers)).json()
    sale = await post(client, tatenda, "/gold-sales", {"date": TODAY, "grams": 6, "price_per_g": usd("80.00")})

    lines = {line["category"]: line["amount"]["amount"] for line in before["costs"]}
    assert before["gold_sold_g"] == 30
    assert before["income"] == usd("2340.00")  # 30 g × $78
    assert lines["hire"] == "300.00" and lines["fuel"] == "3100.00"
    assert after["total_costs"] == before["total_costs"]  # the $180 moved from cash spend to running
    assert any("counted once" in n for n in after["notes"])
    assert sale.json()["value"] == usd("480.00")


async def test_the_period_report_keeps_everything_separate(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-31: stages (INV-16), fuel columns (INV-18) and cash states (INV-17) stay apart."""
    simba = await demo_sign_in(client, "boss")
    report = (
        await client.get("/api/v1/reports/summary", params={"from": YESTERDAY, "to": TOMORROW}, headers=simba.headers)
    ).json()
    empty = await client.get("/api/v1/reports/summary", params={"from": TODAY, "to": TODAY}, headers=simba.headers)

    assert [s["stage"] for s in report["production"]] == [
        "excavated",
        "loaded_to_tipper",
        "stockpiled",
        "plant_fed",
        "processed",
        "gold_recovered",
    ]
    assert set(report["fuel"]) == {
        "planned_l", "issued_l", "field_recorded_l", "estimated_l", "beyond_plan_l", "rows_needing_review",
    }  # fmt: skip
    assert report["cash"]["released"]["currency"] == "USD"
    assert report["equipment"]
    assert empty.status_code == 422
