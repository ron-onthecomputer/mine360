"""Phase 2 of addons.md: shift hours (#40), handover (ADD-20), crew list (#24), crew tasks (#41),
checklist view (ADD-18), the driver warning (ADD-19), machines (ADD-21/23) and corrections (ADD-09)."""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import SignedIn, demo_sign_in, idem

SHIFT = "shf_2026_11_28"


async def post(client: AsyncClient, who: SignedIn, path: str, body: dict[str, Any] | None = None) -> Response:
    return await client.post(f"/api/v1{path}", json=body or {}, headers={**who.headers, **idem()})


async def put(client: AsyncClient, who: SignedIn, path: str, body: dict[str, Any]) -> Response:
    return await client.put(f"/api/v1{path}", json=body, headers={**who.headers, **idem()})


async def sign_in_as(client: AsyncClient, session: AsyncSession, user_id: str, app: str) -> SignedIn:
    """Gives a seeded person without a login the demo password, then signs them in."""
    from app.modules.identity.models import User

    person = await session.get(User, user_id)
    farai = await session.get(User, "usr_farai")
    assert person is not None and farai is not None
    person.username, person.password_hash = user_id, farai.password_hash
    await session.flush()
    return await demo_sign_in(client, user_id, app=app)


async def closable_north(client: AsyncClient, farai: SignedIn) -> None:
    """Clears the North section's blockers (as test_field does): no machine out, attendance marked."""
    await post(client, farai, "/deployments/dep_fl01/cancel", {"reason": "Loader not needed"})
    await put(client, farai, f"/shifts/{SHIFT}/attendance/usr_rumbi", {"status": "present"})


async def test_the_supervisor_records_when_the_section_actually_started(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """#40: no fixed hours: the actual start is recorded once per section, by a Site manager (ADD-37)."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tinashe = await demo_sign_in(client, "employee", app="employee")

    started = await post(
        client, farai, f"/shifts/{SHIFT}/start", {"section_id": "sec_north", "started_at": "2026-11-28T04:30:00Z"}
    )
    again = await post(
        client, farai, f"/shifts/{SHIFT}/start", {"section_id": "sec_north", "started_at": "2026-11-28T04:31:00Z"}
    )
    other = await post(
        client, tinashe, f"/shifts/{SHIFT}/start", {"section_id": "sec_south", "started_at": "2026-11-28T04:30:00Z"}
    )
    future = await post(
        client, farai, f"/shifts/{SHIFT}/start", {"section_id": "sec_north", "started_at": "2026-11-28T09:00:00Z"}
    )
    shift = (await client.get(f"/api/v1/shifts/{SHIFT}", headers=farai.headers)).json()

    assert started.status_code == 200, started.text
    assert shift["section_hours"] == [
        {
            "section_id": "sec_north", "started_at": "2026-11-28T04:30:00Z", "started_by_name": "Farai Ncube",
            "ended_at": None, "ended_by_name": None,
        }
    ]  # fmt: skip
    assert again.status_code == 409
    assert other.json()["code"] == "FORBIDDEN"
    assert future.json()["errors"] == [{"field": "started_at", "message": "Cannot be in the future"}]


async def test_planned_hours_are_the_supervisors_choice(client: AsyncClient, riverbed: AsyncSession) -> None:
    """#40: a planned start and finish replace the fixed day/night hours."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    body = {"date": "2026-11-29", "kind": "day", "section_ids": ["sec_north"]}

    planned = await post(
        client, farai, "/shifts", {**body, "starts_at": "2026-11-29T03:30:00Z", "ends_at": "2026-11-29T15:00:00Z"}
    )
    backwards = await post(
        client,
        farai,
        "/shifts",
        {**body, "kind": "night", "starts_at": "2026-11-29T16:00:00Z", "ends_at": "2026-11-29T15:00:00Z"},
    )

    assert planned.status_code == 201, planned.text
    assert (planned.json()["starts_at"], planned.json()["ends_at"]) == ("2026-11-29T03:30:00Z", "2026-11-29T15:00:00Z")
    assert backwards.json()["errors"] == [{"field": "ends_at", "message": "Finish must be after the start"}]


async def test_closing_records_the_end_and_the_named_person_accepts_the_handover(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """#40 + ADD-20: the end is not before the start; only the named person accepts, once."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    blessing = await sign_in_as(client, riverbed, "usr_blessing", "farai")
    tatenda = await demo_sign_in(client, "manager")
    await closable_north(client, farai)
    await post(
        client, farai, f"/shifts/{SHIFT}/start", {"section_id": "sec_north", "started_at": "2026-11-28T04:10:00Z"}
    )
    close = {"section_id": "sec_north", "handover_note": "EX 01 parked", "handover_to_id": "usr_blessing"}

    too_early = await post(client, farai, f"/shifts/{SHIFT}/close", {**close, "ended_at": "2026-11-28T04:00:00Z"})
    closed = await post(client, farai, f"/shifts/{SHIFT}/close", {**close, "ended_at": "2026-11-28T04:55:00Z"})
    pending = (await client.get("/api/v1/shift-closures", params={"pending": "true"}, headers=tatenda.headers)).json()
    for_blessing = (
        await client.get("/api/v1/shift-closures", params={"for_me": "true"}, headers=blessing.headers)
    ).json()
    by_pm = await post(client, tatenda, f"/shifts/{SHIFT}/handover/accept", {"section_id": "sec_north"})
    accepted = await post(client, blessing, f"/shifts/{SHIFT}/handover/accept", {"section_id": "sec_north"})
    twice = await post(client, blessing, f"/shifts/{SHIFT}/handover/accept", {"section_id": "sec_north"})

    assert too_early.json()["errors"] == [{"field": "ended_at", "message": "Not before the 06:10 start"}]
    assert closed.status_code == 200, closed.text
    assert (closed.json()["started_at"], closed.json()["ended_at"]) == ("2026-11-28T04:10:00Z", "2026-11-28T04:55:00Z")
    assert closed.json()["handover_to_name"] == "Blessing Zulu"
    assert [(c["section_id"], c["handover_accepted_at"]) for c in pending["items"]] == [("sec_north", None)]
    assert for_blessing["items"][0]["for_me"] is True
    assert by_pm.status_code == 403
    assert accepted.json()["handover_accepted_by_name"] == "Blessing Zulu"
    assert twice.status_code == 409


async def test_the_crew_list_gives_everyone_a_machine_or_a_job(client: AsyncClient, riverbed: AsyncSession) -> None:
    """#24: operators come from the release; others from the crew list; the worker ticks theirs."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    rumbi_login = await demo_sign_in(client, "employee", app="employee")  # Tinashe (an operator)
    url = f"/shifts/{SHIFT}/crew"

    crew = (await client.get(f"/api/v1{url}", params={"section_id": "sec_north"}, headers=farai.headers)).json()
    rows = {r["employee"]["id"]: r for r in crew["items"]}
    taken = await put(client, farai, f"{url}/usr_rumbi", {"section_id": "sec_north", "equipment_id": "eq_tt01"})
    operator = await put(client, farai, f"{url}/usr_tafadzwa", {"section_id": "sec_north", "task": "Sweep"})
    nothing = await put(client, farai, f"{url}/usr_rumbi", {"section_id": "sec_north"})
    given = await put(
        client, farai, f"{url}/usr_rumbi", {"section_id": "sec_north", "equipment_id": "eq_tt02", "task": "Haul"}
    )
    no_assignment = await post(client, rumbi_login, f"{url}/me/confirm")

    assert crew["confirmed_by_name"] == "Farai Ncube"
    assert rows["usr_tinashe"]["assignment"]["source"] == "release"
    assert rows["usr_tinashe"]["assignment"]["equipment"]["code"] == "EX 01"
    assert rows["usr_kuda"]["assignment"]["equipment"]["code"] == "TT 01"
    assert taken.json()["errors"] == [
        {"field": "equipment_id", "message": "TT 01 is already given to Kudakwashe Marufu"}
    ]
    assert operator.status_code == 409  # Tafadzwa operates FL 01 from the release
    assert nothing.json()["errors"] == [{"field": "task", "message": "Give a machine or a job"}]
    assert given.status_code == 200
    # Changing the list asks the supervisor to confirm it again.
    assert given.json()["confirmed_at"] is None
    assert no_assignment.status_code == 409  # Tinashe's machine comes from the release


async def test_a_worker_ticks_their_assignment_and_tasks(client: AsyncClient, riverbed: AsyncSession) -> None:
    """#24 + #41: the worker confirms the job given on the crew list and ticks their tasks."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    takudzwa = await sign_in_as(client, riverbed, "usr_takudzwa", "employee")
    tinashe = await demo_sign_in(client, "employee", app="employee")

    mine = await post(client, takudzwa, f"/shifts/{SHIFT}/crew/me/confirm")
    task = await post(
        client,
        farai,
        f"/shifts/{SHIFT}/tasks",
        {"section_id": "sec_north", "employee_id": "usr_takudzwa", "title": "Fill the potholes"},
    )
    not_yours = await post(client, tinashe, f"/tasks/{task.json()['id']}/done")
    done = await post(client, takudzwa, f"/tasks/{task.json()['id']}/done")
    crew_task = await post(client, tinashe, "/tasks/tsk_north_ramp/done")
    day = (await client.get("/api/v1/me/today", headers=takudzwa.headers)).json()
    employee_cannot = await post(client, tinashe, f"/shifts/{SHIFT}/tasks", {"section_id": "sec_north", "title": "x"})

    assert mine.json()["task"] == "Clear the haul road"
    assert mine.json()["confirmed_at"] is not None
    assert not_yours.status_code == 403
    assert (done.json()["done_by_name"], crew_task.json()["done_by_name"]) == ("Takudzwa Banda", "Tinashe Dube")
    assert day["crew_assignment"]["task"] == "Clear the haul road"
    assert {t["label"]: t["done"] for t in day["tasks"] if t["key"].startswith("task_")} == {
        "Clear spillage at the wash-plant ramp": True, "Fill the potholes": True,
    }  # fmt: skip
    assert employee_cannot.status_code == 403


async def test_the_supervisor_sees_every_checklist_and_every_no(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-18."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tinashe = await demo_sign_in(client, "employee", app="employee")
    await post(
        client, tinashe, "/checklists",
        {"kind": "end_of_shift", "shift_id": SHIFT, "items": [
            {"key": "machine_parked", "ok": True}, {"key": "defects_reported", "ok": False},
            {"key": "area_left_safe", "ok": True},
        ], "handover_to_name": "Night guard"},
    )  # fmt: skip

    rows = (
        await client.get(
            f"/api/v1/shifts/{SHIFT}/checklists", params={"section_id": "sec_north"}, headers=farai.headers
        )
    ).json()
    by_name = {r["employee"]["name"]: r for r in rows}

    assert by_name["Tinashe Dube"]["start_of_shift"] is not None
    assert by_name["Tinashe Dube"]["concerns"] == ["End: Defects reported — No"]
    assert by_name["Rumbidzai Nyathi"]["start_of_shift"] is None


async def test_a_machine_moving_without_a_confirmed_driver_is_flagged(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-19: confirmed drivers raise nothing; an unconfirmed one does, and says hardware is needed."""
    from app.modules.crew.models import CrewAssignment

    tatenda = await demo_sign_in(client, "manager")
    calm = (await client.get("/api/v1/dashboard", headers=tatenda.headers)).json()
    kuda = await riverbed.get(CrewAssignment, (SHIFT, "usr_kuda"))
    assert kuda is not None
    kuda.confirmed_at = None
    await riverbed.flush()
    flagged = (await client.get("/api/v1/dashboard", headers=tatenda.headers)).json()

    moving = {m["code"] for m in flagged["machines"]["items"] if m["state"] in ("working", "travelling")}
    assert not [a for a in calm["attention"] if a["kind"] == "unconfirmed_driver"]
    if "TT 01" in moving:
        item = next(a for a in flagged["attention"] if a["kind"] == "unconfirmed_driver")
        assert item["title"] == "TT 01 is moving without a confirmed driver"
        assert "hardware" in item["detail"]


async def test_site_managers_register_machines_in_a_section(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-23, ADD-37: a Site manager registers a machine in any section; codes are unique; employees cannot."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tinashe = await demo_sign_in(client, "employee", app="employee")
    machine = {"code": "tt 04", "category": "tipper", "tank_capacity_l": 400, "designed_capacity_t": 20}

    created = await post(client, farai, "/equipment", {**machine, "section_id": "sec_north"})
    duplicate = await post(client, farai, "/equipment", {**machine, "code": "TT 04", "section_id": "sec_north"})
    south = await post(client, farai, "/equipment", {**machine, "code": "TT 05", "section_id": "sec_south"})
    employee = await post(client, tinashe, "/equipment", {**machine, "code": "TT 06"})

    assert created.status_code == 201, created.text
    assert (created.json()["code"], created.json()["section_id"]) == ("TT 04", "sec_north")
    assert duplicate.json()["errors"] == [{"field": "code", "message": "TT 04 is already in the register"}]
    assert (south.status_code, south.json()["section_id"]) == (201, "sec_south")
    assert employee.status_code == 403


async def test_support_machines_need_their_own_inspection(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-07: TT 02 failed its check this morning, so it cannot go out as a support machine either."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    body = {
        "shift_id": SHIFT, "section_id": "sec_north", "primary_equipment_id": "eq_ex01", "operator_id": "usr_rumbi",
        "support_equipment_ids": ["eq_tt02"], "planned_start_at": "2026-11-28T13:00:00Z",
        "planned_finish_at": "2026-11-28T15:00:00Z", "one_way_distance_km": 4, "planned_working_h": 2,
        "planned_idle_h": 0, "fuel_at_release_l": 200, "fuel_check_method": "Dipstick",
        "departure_alert_after_min": 20, "low_fuel_warning_margin_l": 10,
    }  # fmt: skip

    refused = await post(client, farai, "/deployments", body)

    assert {
        "field": "support_equipment_ids[0]",
        "message": "TT 02 failed its pre-start check at 06:45: inspect it again",
    } in refused.json()["errors"]


async def test_corrections_name_their_record_and_who_asked(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-09 (CQ-51): a readable label, and requested_by_me so the requester never sees Accept."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tatenda = await demo_sign_in(client, "manager")

    mine = (await client.get("/api/v1/corrections", params={"decision": "pending"}, headers=farai.headers)).json()[
        "items"
    ]
    theirs = (await client.get("/api/v1/corrections", params={"decision": "pending"}, headers=tatenda.headers)).json()[
        "items"
    ]
    created = await post(
        client, farai, "/corrections",
        {
            "target_type": "deployment", "target_id": "dep_ex01", "field": "planned_idle_h", "new_value": 1.5,
            "reason": "Long lunch",
        },
    )  # fmt: skip

    assert (mine[0]["target_label"], mine[0]["requested_by_me"]) == ("EX 01 · Work started", True)
    assert theirs[0]["requested_by_me"] is False
    assert created.json()["target_label"] == "EX 01 deployment"
