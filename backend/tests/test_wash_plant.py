"""additions.md Phase 4 (CQ-74): the same cases as packages/mocks/src/wash-plant.test.ts.

Pinned day 2026-11-28 (moved to 19:00 Harare where the evening matters). Seeded: plant figures 50 t/h and
85 % (loading capacity and stoppages not configured), the day shift 06:00–18:00 with a target, wash plant
runs 470 t / 8.5 h / 31 g yesterday and 520 t / 9.5 h / 36 g today from HG-1 (0.08 g/t high grade).
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock
from tests.conftest import SignedIn, demo_sign_in, idem, late_clock

DAY = "2026-11-28"
SHIFT = "shf_2026_11_28"


def at(hhmm: str) -> str:
    hour, minute = (int(x) for x in hhmm.split(":"))
    return f"{DAY}T{hour - 2:02d}:{minute:02d}:00Z"


async def call(
    client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None, key: str | None = None
) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem(key)})
    return response.status_code, response.json()


async def limits(client: AsyncClient, who: SignedIn) -> dict[str, Any]:
    status, body = await call(client, who, "GET", f"/wash-plant/limits?shift_id={SHIFT}&pile_id=pile_hg1")
    assert status == 200, body
    return dict(body)


def factor(body: dict[str, Any], name: str) -> dict[str, Any]:
    found: dict[str, Any] = next(x for x in body["limits"] if x["factor"] == name)
    return found


async def test_limits_name_the_limiting_factor_beside_observed_figures(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    body = await limits(client, manager)

    assert (body["shift_h"], body["planned_stoppage_h"], body["operating_h"]) == (12, None, 12)
    assert (body["throughput_tph"], body["loading_capacity_tph"], body["recovery_pct"]) == (50, None, 85)
    assert body["pile_grade_g_per_t"] == 0.08
    # Median of 470/8.5 and 520/9.5; 67 g from 990 t × 0.08 g/t.
    assert (body["observed_tph"]["value"], body["observed_tph"]["runs"]) == (55, 2)
    assert (body["observed_recovery_pct"]["value"], body["observed_recovery_pct"]["runs"]) == (84.6, 2)
    assert (factor(body, "throughput")["max_t"], factor(body, "throughput")["configured"]) == (600, True)
    assert (factor(body, "loading_capacity")["max_t"], factor(body, "loading_capacity")["configured"]) == (None, False)
    known = sorted((x for x in body["limits"] if x["max_t"] is not None), key=lambda x: x["max_t"])
    assert body["limiting_factor"] == known[0]["factor"]


async def test_settings_feed_the_limits_and_a_stale_version_is_refused(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    body = {"throughput_tph": 50, "loading_capacity_tph": 40, "planned_stoppage_h": 2, "recovery_pct": 85, "version": 1}

    status, saved = await call(client, manager, "PUT", "/wash-plant/settings", body)
    stale, problem = await call(client, manager, "PUT", "/wash-plant/settings", body)
    after = await limits(client, manager)

    assert status == 200, saved
    assert (saved["version"], saved["updated_by_name"]) == (2, "Tatenda Moyo")
    assert (stale, problem["code"]) == (409, "VERSION_CONFLICT")
    assert after["operating_h"] == 10
    assert factor(after, "loading_capacity")["max_t"] == 400


async def test_a_shift_target_above_the_limit_needs_a_note_and_the_day_sums_its_shifts(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    manager = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss", app="executive")
    current = await limits(client, manager)
    over = (current["max_processable_t"] or 0) + 10

    _, no_note = await call(
        client, manager, "PUT", f"/wash-plant/targets/{SHIFT}",
        {"pile_id": "pile_hg1", "planned_feed_t": over, "planned_processed_t": over},
    )  # fmt: skip
    _, more = await call(
        client, manager, "PUT", f"/wash-plant/targets/{SHIFT}",
        {"pile_id": "pile_hg1", "planned_feed_t": 100, "planned_processed_t": 120, "note": "x"},
    )  # fmt: skip
    status, target = await call(
        client, manager, "PUT", f"/wash-plant/targets/{SHIFT}",
        {"pile_id": "pile_hg1", "planned_feed_t": max(over, 450), "planned_processed_t": 400,
         "note": "Pile surveyed this morning"},
    )  # fmt: skip
    by_boss, _ = await call(
        client, boss, "PUT", f"/wash-plant/targets/{SHIFT}",
        {"pile_id": "pile_hg1", "planned_feed_t": 1, "planned_processed_t": 1},
    )  # fmt: skip
    _, day = await call(client, manager, "GET", f"/wash-plant/day?date={DAY}")

    assert no_note["errors"][0]["field"] == "note"
    assert more["errors"][0]["field"] == "planned_processed_t"
    assert status == 200, target
    assert (target["planned_processed_t"], target["set_by_name"]) == (400, "Tatenda Moyo")
    assert target["limiting_factor"] == current["limiting_factor"]
    # 400 t × 0.08 g/t × 85 %: an estimate, never measured gold (INV-11).
    assert (target["expected_gold_g"]["kind"], target["expected_gold_g"]["value"]) == ("expected", 27.2)
    assert by_boss == 403
    assert day["target_processed_t"] == 400
    assert (day["actual_fed_t"]["kind"], day["actual_fed_t"]["value"]) == ("measured", 520)
    assert day["actual_processed_t"]["value"] == 500
    assert day["measured_gold_g"]["value"] == 36


async def test_clean_production_lists_expected_gold_as_an_estimate_and_concentrate_apart(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    boss = await demo_sign_in(client, "boss", app="executive")

    status, page = await call(client, boss, "GET", "/clean-production")

    assert status == 200, page
    done = next(c for c in page["items"] if c["id"] == "cp_y")
    assert (done["status"], done["differences"]) == ("handed_over", [])
    assert (done["expected_gold_g"]["kind"], done["expected_gold_g"]["value"]) == ("expected", 31.96)
    concentrate = next(w for w in done["weighings"] if w["kind"] == "concentrate")
    assert (concentrate["quantity"], concentrate["unit"]) == (3.8, "kg")


async def test_clean_production_runs_from_start_to_handover_with_two_people(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "19:00")
    manager = await demo_sign_in(client, "manager")
    farai = await demo_sign_in(client, "farai")
    base = "/clean-production/cp_today"

    _, early = await call(
        client, manager, "POST", f"{base}/weighings", {"kind": "gold_recovered", "quantity": 30, "method": "Scale"}
    )
    await call(client, manager, "POST", f"{base}/start", {"occurred_at": at("18:30")})
    _, backwards = await call(client, manager, "POST", f"{base}/finish", {"occurred_at": at("18:00")})
    await call(
        client, manager, "POST", f"{base}/finish", {"occurred_at": at("18:55"), "interruptions": "Power cut 10 min"}
    )
    _, no_place = await call(
        client, manager, "POST", f"{base}/weighings", {"kind": "concentrate", "quantity": 4, "method": "Platform scale"}
    )
    # 31 g against 35.36 g expected is within 15 %; 25 g cleaned is a 19.4 % loss.
    await call(
        client, manager, "POST", f"{base}/weighings", {"kind": "gold_recovered", "quantity": 31, "method": "Scale"}
    )
    _, record = await call(
        client, farai, "POST", f"{base}/weighings", {"kind": "cleaned_gold", "quantity": 25, "method": "Scale"}
    )
    gold = next(w["id"] for w in record["weighings"] if w["kind"] == "gold_recovered")
    cleaned = next(w["id"] for w in record["weighings"] if w["kind"] == "cleaned_gold")
    own, _ = await call(client, manager, "POST", f"{base}/weighings/{gold}/verify")
    await call(client, farai, "POST", f"{base}/weighings/{gold}/verify")
    await call(client, manager, "POST", f"{base}/weighings/{cleaned}/verify")
    handover = {"received_by_id": "usr_farai", "destination": "Gold room safe", "occurred_at": at("18:58")}
    _, unexplained = await call(client, manager, "POST", f"{base}/handover", handover)
    await call(
        client, manager, "POST", f"{base}/explanation",
        {"explanation": "Fine gold lost in the panning; retained tailings for re-run"},
    )  # fmt: skip
    _, to_self = await call(client, manager, "POST", f"{base}/handover", {**handover, "received_by_id": "usr_tatenda"})
    status, done = await call(client, manager, "POST", f"{base}/handover", handover)

    assert early["code"] == "SEQUENCE_VIOLATION"
    assert backwards["code"] == "SEQUENCE_VIOLATION"
    assert no_place["errors"] == [{"field": "place", "message": "Say where the concentrate was weighed"}]
    assert own == 403
    assert unexplained["code"] == "SEQUENCE_VIOLATION"
    assert to_self["errors"][0]["field"] == "received_by_id"
    assert status == 200, done
    assert (done["status"], done["interruptions"]) == ("handed_over", "Power cut 10 min")
    assert (done["handover"]["released_by_name"], done["handover"]["received_by"]["name"]) == (
        "Tatenda Moyo", "Farai Ncube",
    )  # fmt: skip
    assert [d["kind"] for d in done["differences"]] == ["cleaned_vs_recovered"]


async def test_clean_production_is_planned_from_runs_and_people(client: AsyncClient, riverbed: AsyncSession) -> None:
    manager = await demo_sign_in(client, "manager")
    employee = await demo_sign_in(client, "employee", app="employee")
    body = {
        "planned_date": DAY,
        "planned_start_at": at("19:30"),
        "run_ids": ["wr_today"],
        "people_ids": ["usr_tatenda"],
    }

    _, bad = await call(client, manager, "POST", "/clean-production", {**body, "run_ids": ["wr_today", "nope"]})
    status, good = await call(client, manager, "POST", "/clean-production", body)
    by_employee, _ = await call(client, employee, "POST", "/clean-production", body)

    assert bad["errors"] == [{"field": "run_ids[1]", "message": "No such run"}]
    assert status == 201, good
    assert (good["status"], good["planned_by_name"]) == ("planned", "Tatenda Moyo")
    assert [(r["id"], r["tonnes_fed"], r["gold_g"]) for r in good["runs"]] == [("wr_today", 520, 36)]
    assert by_employee == 403
