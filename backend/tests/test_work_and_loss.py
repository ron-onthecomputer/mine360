"""additions.md Phase 5 (CQ-75): the same cases as packages/mocks/src/work-and-loss.test.ts.

Pinned day 2026-11-28, moved to 19:00 Harare. Seeded: Tinashe's timed task 12:00–12:30 (North pit, EX 01)
and an untimed crew task; EX 02 working with Tapiwa Mlambo; FL 01 released with Tafadzwa Chirwa; TT 02's
breakdown at 06:45 with its cause, owner and fix.
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock
from tests.conftest import SignedIn, demo_sign_in, idem, late_clock

DAY = "2026-11-28"
SHIFT = "shf_2026_11_28"
NORTH = "sec_north"


def at(hhmm: str) -> str:
    hour, minute = (int(x) for x in hhmm.split(":"))
    return f"{DAY}T{hour - 2:02d}:{minute:02d}:00Z"


async def call(client: AsyncClient, who: SignedIn, method: str, url: str, body: Any = None) -> tuple[int, Any]:
    response = await client.request(method, f"/api/v1{url}", json=body, headers={**who.headers, **idem()})
    return response.status_code, response.json()


async def test_timed_tasks_carry_place_machine_and_timing(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "19:00")
    manager = await demo_sign_in(client, "manager")

    status, tasks = await call(client, manager, "GET", f"/shifts/{SHIFT}/tasks")
    grease = next(t for t in tasks if t["id"] == "tsk_tinashe_grease")
    ramp = next(t for t in tasks if t["id"] == "tsk_north_ramp")
    created_status, created = await call(
        client, manager, "POST", f"/shifts/{SHIFT}/tasks",
        {"section_id": NORTH, "employee_id": "usr_takudzwa", "title": "Dig the drainage trench",
         "location": "Wash plant", "starts_at": at("18:30"), "ends_at": at("20:00")},
    )  # fmt: skip

    assert status == 200, tasks
    # At 19:00 the 12:00–12:30 task nobody ticked is overdue.
    assert (grease["location"], grease["equipment"]["code"], grease["timing"]) == (
        "North pit (block B)",
        "EX 01",
        "overdue",
    )
    assert (ramp["starts_at"], ramp["timing"]) == (None, "untimed")
    assert created_status == 201, created
    assert (created["timing"], created["location"]) == ("in_progress", "Wash plant")


async def test_task_times_are_both_or_neither_ordered_and_never_overlap(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "19:00")
    manager = await demo_sign_in(client, "manager")
    base = {"section_id": NORTH, "employee_id": "usr_tinashe", "title": "Check the bucket teeth"}

    _, half = await call(client, manager, "POST", f"/shifts/{SHIFT}/tasks", {**base, "starts_at": at("12:10")})
    _, backwards = await call(
        client, manager, "POST", f"/shifts/{SHIFT}/tasks", {**base, "starts_at": at("13:00"), "ends_at": at("12:00")}
    )
    overlap_status, overlap = await call(
        client, manager, "POST", f"/shifts/{SHIFT}/tasks", {**base, "starts_at": at("12:15"), "ends_at": at("13:00")}
    )
    after, _ = await call(
        client, manager, "POST", f"/shifts/{SHIFT}/tasks", {**base, "starts_at": at("12:30"), "ends_at": at("13:00")}
    )

    assert half["errors"] == [{"field": "ends_at", "message": "Give both the start and the finish, or neither"}]
    assert backwards["errors"] == [{"field": "ends_at", "message": "Must be after the start"}]
    assert (overlap_status, overlap["code"]) == (409, "BOOKING_CONFLICT")
    assert overlap["errors"] == [
        {"field": "starts_at", "message": 'Tinashe Dube has "Grease the EX 01 bucket pins at lunch" at that time'}
    ]
    assert after == 201


async def test_an_employee_lists_only_their_own_tasks(client: AsyncClient, riverbed: AsyncSession) -> None:
    employee = await demo_sign_in(client, "employee", app="employee")

    _, mine = await call(client, employee, "GET", f"/shifts/{SHIFT}/tasks")

    assert sorted(t["id"] for t in mine) == ["tsk_north_ramp", "tsk_tinashe_grease"]


async def test_an_operator_change_keeps_the_original_and_the_handover_time(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "19:00")
    manager = await demo_sign_in(client, "manager")
    url = "/deployments/dep_ex02"

    status, changed = await call(
        client, manager, "POST", f"{url}/operator-change",
        {"operator_id": "usr_takudzwa", "occurred_at": at("15:00"), "reason": "Tapiwa felt unwell"},
    )  # fmt: skip
    _, periods = await call(client, manager, "GET", f"{url}/operators")
    _, timeline = await call(client, manager, "GET", f"{url}/timeline")

    assert status == 200, changed
    assert changed["operator"] == {"id": "usr_takudzwa", "name": "Takudzwa Banda"}
    assert len(periods) == 2
    assert (periods[0]["operator"]["name"], periods[0]["to"], periods[0]["changed_by_name"]) == (
        "Tapiwa Mlambo", at("15:00"), None,
    )  # fmt: skip
    assert (periods[1]["operator"]["name"], periods[1]["from"], periods[1]["to"]) == (
        "Takudzwa Banda",
        at("15:00"),
        None,
    )
    assert (periods[1]["changed_by_name"], periods[1]["reason"]) == ("Tatenda Moyo", "Tapiwa felt unwell")
    # INV-01/02: the change is its own event with who recorded it.
    event = next(e for e in timeline if e["kind"] == "operator_changed")
    assert (event["source"], event["reported_by_name"], event["payload"]["from"]["name"]) == (
        "manual", "Tatenda Moyo", "Tapiwa Mlambo",
    )  # fmt: skip


async def test_an_operator_change_is_refused_when_busy_same_early_or_finished(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "19:00")
    manager = await demo_sign_in(client, "manager")
    employee = await demo_sign_in(client, "employee", app="employee")

    async def change(deployment: str, body: dict[str, Any], who: SignedIn = manager) -> tuple[int, Any]:
        full = {"occurred_at": at("15:00"), "reason": "Shift swap", **body}
        return await call(client, who, "POST", f"/deployments/{deployment}/operator-change", full)

    _, busy = await change("dep_ex02", {"operator_id": "usr_tafadzwa"})
    _, same = await change("dep_ex02", {"operator_id": "usr_tapiwa"})
    _, early = await change("dep_ex02", {"operator_id": "usr_takudzwa", "occurred_at": at("03:00")})
    _, returned = await change("dep_ex01", {"operator_id": "usr_takudzwa"})
    by_employee, _ = await change("dep_ex02", {"operator_id": "usr_takudzwa"}, employee)

    assert (busy["code"], busy["errors"][0]["field"]) == ("BOOKING_CONFLICT", "operator_id")
    assert same["errors"][0]["field"] == "operator_id"
    assert early["code"] == "SEQUENCE_VIOLATION"
    assert returned["code"] == "SEQUENCE_VIOLATION"
    assert by_employee == 403


async def test_a_loss_records_cause_owner_and_fix_and_the_duration_follows_the_resolution(
    client: AsyncClient, riverbed: AsyncSession, clock: FixedClock
) -> None:
    late_clock(clock, "19:00")
    manager = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss", app="executive")
    url = "/problem-reports/prb_tt02_tyre"
    body = {
        "cause": "Valve stem sheared", "affected": "TT 02", "owner_id": "usr_farai",
        "corrective_action": "Replace the valve stem", "expected_resolution_at": at("11:00"),
    }  # fmt: skip

    status, loss = await call(client, manager, "POST", f"{url}/loss", body)
    _, before = await call(client, manager, "POST", f"{url}/loss", {**body, "expected_resolution_at": at("05:00")})
    _, nobody = await call(client, manager, "POST", f"{url}/loss", {**body, "owner_id": "nobody"})
    by_boss, _ = await call(client, boss, "POST", f"{url}/loss", body)
    await call(client, manager, "POST", f"{url}/resolve", {"note": "Tyre changed"})
    _, page = await call(client, manager, "GET", "/problem-reports")
    tyre = next(p for p in page["items"] if p["id"] == "prb_tt02_tyre")

    assert status == 200, loss
    assert (loss["loss"]["cause"], loss["loss"]["owner"]["name"], loss["loss"]["recorded_by_name"]) == (
        "Valve stem sheared", "Farai Ncube", "Tatenda Moyo",
    )  # fmt: skip
    assert before["errors"][0]["field"] == "expected_resolution_at"
    assert nobody["errors"][0]["field"] == "owner_id"
    assert by_boss == 403
    # 06:45 → 19:00 is 735 minutes.
    assert (tyre["status"], tyre["duration_min"], tyre["loss"]["cause"]) == ("resolved", 735, "Valve stem sheared")
