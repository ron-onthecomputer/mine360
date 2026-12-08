"""Phase 5 of addons-4.md: the same cases as packages/mocks/src/stockpiles.test.ts.

Pinned day 2026-11-28, 07:00 in Harare. Seeded: piles HG-1 (high) and LG-1 (low); the gate guard's taps
(26 on HG-1 after one undone, 10 on LG-1); TT 01 and TT 02 carry 20 t, TT 03 15 t; the wash plant's day.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.production.models import MaterialRecord
from tests.conftest import SignedIn, demo_sign_in, idem

DAY = "2026-11-28"


async def call(
    client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None, key: str | None = None
) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem(key)})
    return response.status_code, response.json()


def pile(summary: dict[str, Any], pile_id: str) -> dict[str, Any]:
    found: dict[str, Any] = next(p for p in summary["piles"] if p["pile"]["id"] == pile_id)
    return found


async def test_a_pile_is_estimated_from_trips_and_the_days_tipper_loads(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss")

    status, day = await call(client, boss, "GET", f"/stockpiles/summary?date={DAY}")

    assert status == 200, day
    assert day["carry_capacity"]["avg_t"] == 18.33
    assert [(t["code"], t["designed_capacity_t"]) for t in day["carry_capacity"]["tippers"]] == [
        ("TT 01", 20.0), ("TT 02", 20.0), ("TT 03", 15.0),
    ]  # fmt: skip
    hg1 = pile(day, "pile_hg1")
    assert (hg1["trips"], hg1["fed_t"]) == (26, 520.0)
    assert (hg1["estimated_t"]["kind"], hg1["estimated_t"]["value"]) == ("count_estimate", 476.58)
    assert hg1["estimated_t"]["assumptions"][0] == "26 trips counted by the gate guard"
    # INV-11: the survey stands beside the estimate, never merged.
    assert (hg1["measured_t"]["kind"], hg1["measured_t"]["value"]) == ("measured", 520.0)
    assert pile(day, "pile_lg1")["trips"] == 10
    assert day["totals"]["trips"] == 36


async def test_piles_are_opened_and_archived_by_a_site_manager(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    guard = await demo_sign_in(client, "guard", app="employee")

    status, created = await call(
        client, manager, "POST", "/stockpiles", {"name": "HG-2 North rich seam", "grade": "high"}
    )
    _, twice = await call(client, manager, "POST", "/stockpiles", {"name": "hg-2 north rich seam", "grade": "low"})
    by_guard, _ = await call(client, guard, "POST", "/stockpiles", {"name": "X", "grade": "low"})
    await call(client, manager, "POST", f"/stockpiles/{created['id']}/archive")
    _, tap = await call(
        client, guard, "POST", "/trip-counts",
        {"client_id": "c-1", "pile_id": created["id"], "kind": "trip", "tapped_at": "2026-11-28T04:50:00Z"},
    )  # fmt: skip

    assert status == 201
    assert twice["errors"] == [{"field": "name", "message": "HG-2 North rich seam is already an active pile"}]
    assert by_guard == 403
    assert tap["code"] == "SEQUENCE_VIOLATION"


async def test_a_tippers_load_is_set_only_for_tippers(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")

    _, tipper = await call(client, manager, "POST", "/equipment/eq_tt03/carry-capacity", {"designed_capacity_t": 16})
    _, loader = await call(client, manager, "POST", "/equipment/eq_fl01/carry-capacity", {"designed_capacity_t": 5})
    _, unregistered = await call(
        client, manager, "POST", "/equipment", {"code": "TT 09", "category": "tipper", "tank_capacity_l": 300,
                                                "section_id": "sec_north"},
    )  # fmt: skip

    assert tipper["designed_capacity_t"] == 16.0
    assert loader["errors"] == [{"field": "designed_capacity_t", "message": "Only for tippers"}]
    assert unregistered["errors"] == [
        {"field": "designed_capacity_t", "message": "Enter how many tonnes a full load carries"}
    ]


async def test_a_tap_is_counted_once_and_undo_reverses_it(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-49, INV-22: a resend of the same tap (its client_id) is answered, never counted twice."""
    guard = await demo_sign_in(client, "guard", app="employee")
    tap = {"client_id": "tap-1", "pile_id": "pile_lg1", "kind": "trip", "tapped_at": "2026-11-28T04:40:00Z"}

    status, first = await call(client, guard, "POST", "/trip-counts", tap)
    _, resend = await call(client, guard, "POST", "/trip-counts", tap)
    undo = {"client_id": "tap-2", "pile_id": "pile_lg1", "kind": "undo", "reverses_client_id": "tap-1",
            "tapped_at": "2026-11-28T04:41:00Z"}  # fmt: skip
    _, undone = await call(client, guard, "POST", "/trip-counts", undo)
    _, twice = await call(client, guard, "POST", "/trip-counts", {**undo, "client_id": "tap-3"})
    _, mine = await call(client, guard, "GET", f"/trip-counts?date={DAY}&pile_id=pile_lg1")
    _, day = await call(client, guard, "GET", f"/stockpiles/summary?date={DAY}")

    assert status == 201, first
    assert (first["tapped_at"], first["counted_by_name"]) == ("2026-11-28T04:40:00Z", "Kudzai Nhamo")
    assert resend["id"] == first["id"]
    assert (undone["kind"], undone["reverses_id"]) == ("undo", first["id"])
    assert twice["errors"] == [{"field": "reverses_client_id", "message": "Already undone"}]
    assert next(t for t in mine["items"] if t["client_id"] == "tap-1")["undone"] is True
    assert pile(day, "pile_lg1")["trips"] == 10  # +1 −1


async def test_a_guard_only_counts_trips(client: AsyncClient, riverbed: AsyncSession) -> None:
    guard = await demo_sign_in(client, "guard", app="employee")

    _, someone_else = await call(
        client, guard, "POST", "/trip-counts",
        {"client_id": "u-1", "pile_id": "pile_hg1", "kind": "undo", "reverses_client_id": "nobody",
         "tapped_at": "2026-11-28T04:40:00Z"},
    )  # fmt: skip
    plans, _ = await call(client, guard, "GET", f"/production-plans?from={DAY}&to={DAY}")
    cash, _ = await call(client, guard, "GET", "/cash-requests")

    assert someone_else["errors"] == [{"field": "reverses_client_id", "message": "No such trip"}]
    assert plans == cash == 403


async def test_a_wash_plant_entry_keeps_fed_and_gold_as_stage_records(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-47, INV-10, INV-16."""
    manager = await demo_sign_in(client, "manager")
    body = {"date": DAY, "source_pile_id": "pile_lg1", "tonnes_fed": 80, "hours_run": 2}

    _, no_reason = await call(client, manager, "POST", "/wash-plant-runs", body)
    status, run = await call(client, manager, "POST", "/wash-plant-runs", {**body, "missing_reason": "Smelt tomorrow"})
    records = (
        (await riverbed.execute(select(MaterialRecord).where(MaterialRecord.wash_run_id == run["id"]))).scalars().all()
    )

    assert no_reason["code"] == "MEASUREMENT_REQUIRED_OR_REASON"
    assert no_reason["errors"] == [{"field": "missing_reason", "message": "Say why a value was not measured"}]
    assert status == 201, run
    assert (run["tonnes_fed"], run["gold_g"], run["missing_reason"]) == (80.0, None, "Smelt tomorrow")
    assert run["source_pile"] == {"id": "pile_lg1", "name": "LG-1 South low grade", "grade": "low"}
    assert [(r.stage, r.quantity, r.pile_id) for r in records] == [("plant_fed", 80.0, "pile_lg1")]


async def test_a_stockpiled_record_names_its_pile(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    base = {"quantity": 100, "unit": "t", "method": "Survey", "occurred_at": "2026-11-28T04:30:00Z",
            "reporting_period": DAY, "stage": "stockpiled"}  # fmt: skip

    _, no_pile = await call(client, manager, "POST", "/material-records", base)
    status, record = await call(client, manager, "POST", "/material-records", {**base, "pile_id": "pile_lg1"})

    assert no_pile["errors"] == [{"field": "pile_id", "message": "Choose the pile it went to"}]
    assert status == 201, record
    assert record["pile"] == {"id": "pile_lg1", "name": "LG-1 South low grade"}


async def test_the_day_plan_shows_actual_tonnes_per_litre(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-53: the stockpile estimate ÷ the fuel issued that day."""
    boss = await demo_sign_in(client, "boss")

    _, period = await call(client, boss, "GET", f"/production-plans?from={DAY}&to={DAY}")
    actual = period["days"][0]["actual"]

    assert (actual["stockpile_t"]["kind"], actual["stockpile_t"]["value"]) == ("count_estimate", 659.88)
    assert actual["fuel_issued_l"] > 0
    assert actual["actual_t_per_l"] == round(659.88 / actual["fuel_issued_l"], 2)
    assert len(actual["top_fuel"]) > 0
