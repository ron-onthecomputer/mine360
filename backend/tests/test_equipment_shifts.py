"""Phase 4: equipment register, operating profiles (INV-04/05), shifts, attendance and clock events."""

from __future__ import annotations

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.equipment.models import Equipment, OperatingProfile
from app.modules.notifications.models import Notification
from tests.conftest import demo_sign_in, idem

TODAY = "shf_2026_11_28"

EX01_FIGURES = {
    "valid_from": "2026-11-28T04:00:00Z",
    "tank_capacity_l": 300,
    "bucket_size_m3": 2,
    "typical_fill_pct": 80,
    "travel_fuel_l_per_km": 2,
    "travel_speed_kmh": 5,
    "working_fuel_l_per_h": 21,
    "idle_fuel_l_per_h": 5,
    "normal_cycle_s": 60,
    "min_reserve_l": 40,
    "material_density_t_per_m3": 1.5,
    "figures_source": "Site measurement, 3 shifts",
}


# --- equipment ---------------------------------------------------------------------------------


async def test_register_lists_machines_by_code(client: AsyncClient, riverbed: AsyncSession) -> None:
    supervisor = await demo_sign_in(client, "supervisor", app="supervisor")
    employee = await demo_sign_in(client, "employee", app="employee")

    listed = await client.get("/api/v1/equipment", headers=supervisor.headers)
    one = await client.get("/api/v1/equipment/eq_ex01", headers=supervisor.headers)
    refused = await client.get("/api/v1/equipment", headers=employee.headers)

    assert [m["code"] for m in listed.json()["items"]] == ["EX 01", "EX 02", "FL 01", "TT 01", "TT 02", "TT 03"]
    assert one.json() == {
        "id": "eq_ex01",
        "code": "EX 01",
        "category": "excavator",
        "make_model": "CAT 320",
        "tank_capacity_l": 300.0,
        "status": "available",
        "version": 3,
        "section_id": "sec_north",
        "fuel_type": "diesel",
    }
    assert refused.status_code == 403


async def test_profiles_are_listed_newest_first(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "pm")

    items = (await client.get("/api/v1/equipment/eq_ex01/operating-profiles", headers=pm.headers)).json()["items"]

    assert [p["id"] for p in items] == ["op_ex01_v1", "op_ex01_v0"]
    assert items[0]["working_fuel_l_per_h"] == 20
    assert items[0]["checked_by_name"] == "Tatenda Moyo"


async def test_tank_mismatch_refuses_the_figures_and_leaves_the_register_alone(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """INV-04: the server answers TANK_MISMATCH and the PM must resolve it in the register."""
    farai = await demo_sign_in(client, "supervisor", app="supervisor")
    headers = {**farai.headers, **idem()}

    first = await client.post(
        "/api/v1/equipment/eq_ex01/operating-profiles", json={**EX01_FIGURES, "tank_capacity_l": 280}, headers=headers
    )
    retry = await client.post(
        "/api/v1/equipment/eq_ex01/operating-profiles", json={**EX01_FIGURES, "tank_capacity_l": 280}, headers=headers
    )

    assert first.status_code == retry.status_code == 422
    problem = first.json()
    assert problem["code"] == "TANK_MISMATCH"
    assert problem["errors"] == [{"field": "tank_capacity_l", "message": "Register says 300 L"}]
    assert "Project Manager" in problem["detail"]
    machine = await riverbed.get(Equipment, "eq_ex01")
    assert machine is not None and machine.tank_capacity_l == 300
    profiles = await riverbed.scalar(
        select(func.count()).select_from(OperatingProfile).where(OperatingProfile.equipment_id == "eq_ex01")
    )
    assert profiles == 2
    tasks = (await riverbed.execute(select(Notification).where(Notification.kind == "tank_mismatch"))).scalars().all()
    assert len(tasks) == 1  # the retry did not raise a second task
    assert tasks[0].recipient_role == "project_manager"


async def test_new_figures_are_a_new_version(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "supervisor", app="supervisor")

    created = await client.post(
        "/api/v1/equipment/eq_ex01/operating-profiles", json=EX01_FIGURES, headers={**farai.headers, **idem()}
    )
    history = (await client.get("/api/v1/equipment/eq_ex01/operating-profiles", headers=farai.headers)).json()

    assert created.status_code == 201
    body = created.json()
    assert body["checked_by_name"] == "Farai Ncube"
    assert body["working_fuel_l_per_h"] == 21
    assert body["created_at"] == "2026-11-28T05:00:00Z"
    assert history["items"][0]["id"] == body["id"]
    assert len(history["items"]) == 3


async def test_supervisors_only_change_figures_of_their_sections(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "supervisor", app="supervisor")

    response = await client.post(
        "/api/v1/equipment/eq_ex02/operating-profiles", json=EX01_FIGURES, headers={**farai.headers, **idem()}
    )

    assert response.status_code == 403
    assert response.json()["code"] == "SECTION_FORBIDDEN"


# --- shifts ------------------------------------------------------------------------------------


async def test_shifts_newest_first_with_a_date_filter(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "supervisor", app="supervisor")

    everything = (await client.get("/api/v1/shifts", headers=farai.headers)).json()["items"]
    today_only = (
        await client.get("/api/v1/shifts", params={"from": "2026-11-28", "to": "2026-11-29"}, headers=farai.headers)
    ).json()["items"]

    assert [s["id"] for s in everything] == [TODAY, "shf_2026_11_27"]
    assert today_only == [
        {
            "id": TODAY,
            "date": "2026-11-28",
            "kind": "day",
            "starts_at": "2026-11-28T04:00:00Z",
            "ends_at": "2026-11-28T16:00:00Z",
            "site_id": "site_riverbed",
            "section_ids": ["sec_north", "sec_south"],
            "target_t": 1100.0,
            "section_targets": [
                {"section_id": "sec_north", "target_t": 600.0},
                {"section_id": "sec_south", "target_t": 500.0},
            ],
            "targets_set_by_name": "Tatenda Moyo",
            "targets_set_at": "2026-11-27T14:05:00Z",
            "notes": "North pit block B with EX 01. Wash plant feed from 09:00.",
            "planned_by_name": "Farai Ncube",
            "section_hours": [],
        }
    ]


async def test_supervisors_plan_their_sections_into_day_and_night_shifts(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-10, ADD-15."""
    farai = await demo_sign_in(client, "supervisor", app="supervisor")
    pm = await demo_sign_in(client, "pm")
    night = {"date": "2026-11-28", "kind": "night", "section_ids": ["sec_north"]}

    created = await client.post("/api/v1/shifts", json=night, headers={**farai.headers, **idem()})
    duplicate = await client.post("/api/v1/shifts", json=night, headers={**farai.headers, **idem()})
    other_section = await client.post(
        "/api/v1/shifts", json={**night, "section_ids": ["sec_south"]}, headers={**farai.headers, **idem()}
    )
    ended = await client.post(
        "/api/v1/shifts", json={**night, "date": "2026-11-27"}, headers={**farai.headers, **idem()}
    )
    by_pm = await client.post("/api/v1/shifts", json=night, headers={**pm.headers, **idem()})
    unknown = await client.post(
        "/api/v1/shifts", json={"date": "2026-11-30", "section_ids": ["sec_x"]}, headers={**farai.headers, **idem()}
    )

    assert created.status_code == 201, created.text
    assert created.json()["id"] == "shf_2026_11_28_night"
    assert (created.json()["starts_at"], created.json()["ends_at"]) == ("2026-11-28T16:00:00Z", "2026-11-29T04:00:00Z")
    assert created.json()["target_t"] is None  # the PM sets targets
    assert duplicate.json()["errors"] == [{"field": "date", "message": "Already planned"}]
    assert other_section.json()["code"] == "SECTION_FORBIDDEN"
    assert ended.json()["errors"] == [{"field": "date", "message": "Cannot plan a shift that has ended"}]
    assert by_pm.status_code == 403  # ADD-15: supervisors plan
    assert unknown.json()["errors"] == [{"field": "section_ids[0]", "message": "No such section"}]


async def test_the_pm_sets_targets_per_section(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-17."""
    farai = await demo_sign_in(client, "supervisor", app="supervisor")
    pm = await demo_sign_in(client, "pm")
    url = f"/api/v1/shifts/{TODAY}/targets"
    body = {"target_t": 1200, "section_targets": [{"section_id": "sec_north", "target_t": 700}]}

    by_supervisor = await client.put(url, json=body, headers={**farai.headers, **idem()})
    wrong = await client.put(
        url, json={"section_targets": [{"section_id": "sec_x", "target_t": 1}]}, headers={**pm.headers, **idem()}
    )
    saved = await client.put(url, json=body, headers={**pm.headers, **idem()})
    past = await client.put("/api/v1/shifts/shf_2026_11_27/targets", json=body, headers={**pm.headers, **idem()})

    assert by_supervisor.status_code == 403
    assert wrong.json()["errors"] == [
        {"field": "section_targets[0].section_id", "message": "Not a section of this shift"}
    ]
    assert saved.json()["target_t"] == 1200
    assert saved.json()["section_targets"] == [{"section_id": "sec_north", "target_t": 700.0}]
    assert past.status_code == 409


# --- attendance --------------------------------------------------------------------------------


async def test_attendance_lists_the_whole_visible_crew_marked_or_not(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "supervisor", app="supervisor")
    pm = await demo_sign_in(client, "pm")

    north = (await client.get(f"/api/v1/shifts/{TODAY}/attendance", headers=farai.headers)).json()["items"]
    everyone = (await client.get(f"/api/v1/shifts/{TODAY}/attendance", headers=pm.headers)).json()["items"]

    names = [row["employee"]["name"] for row in north]
    assert names == sorted(names)
    assert len(north) == 7  # North pit crew only
    assert len(everyone) == 9
    rumbi = next(r for r in north if r["employee"]["id"] == "usr_rumbi")
    assert rumbi["status"] is None
    assert rumbi["marked_by_name"] is None
    assert rumbi["clock_in"]["id"] == "clk_rumbi"
    precious = next(r for r in north if r["employee"]["id"] == "usr_precious")
    assert precious["status"] == "late"
    assert precious["reason"] == "Kombi broke down at the Mazowe bridge"
    nomsa = next(r for r in everyone if r["employee"]["id"] == "usr_nomsa")
    assert nomsa["mismatch"] == "Clock-in was outside the site boundary"
    assert nomsa["clock_in"]["inside_site"] is False


async def test_marking_attendance_needs_a_reason_unless_present(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "supervisor", app="supervisor")
    url = f"/api/v1/shifts/{TODAY}/attendance/usr_rumbi"

    no_reason = await client.put(url, json={"status": "absent"}, headers={**farai.headers, **idem()})
    absent = await client.put(
        url, json={"status": "absent", "reason": "Not on site"}, headers={**farai.headers, **idem()}
    )

    assert no_reason.status_code == 422
    assert no_reason.json()["errors"] == [{"field": "reason", "message": "A reason is required"}]
    assert absent.status_code == 200
    body = absent.json()
    assert body["status"] == "absent"
    assert body["marked_by_name"] == "Farai Ncube"
    assert body["marked_at"] == "2026-11-28T05:00:00Z"
    assert body["mismatch"] == "Marked absent but clocked in"


async def test_supervisors_mark_only_their_own_crew(client: AsyncClient, riverbed: AsyncSession) -> None:
    """The guide's example: Farai cannot edit another supervisor's attendance."""
    farai = await demo_sign_in(client, "supervisor", app="supervisor")

    response = await client.put(
        f"/api/v1/shifts/{TODAY}/attendance/usr_nomsa", json={"status": "present"}, headers={**farai.headers, **idem()}
    )

    assert response.status_code == 403
    assert response.json()["code"] == "SECTION_FORBIDDEN"


# --- clock events ------------------------------------------------------------------------------


async def test_clock_in_twice_is_a_sequence_violation_and_out_follows_in(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    here = {"lat": -17.1002, "lon": 31.0503, "accuracy_m": 8}

    again = await client.post(
        "/api/v1/clock-events", json={"kind": "in", **here}, headers={**tinashe.headers, **idem()}
    )
    out = await client.post("/api/v1/clock-events", json={"kind": "out", **here}, headers={**tinashe.headers, **idem()})
    out_again = await client.post(
        "/api/v1/clock-events", json={"kind": "out", **here}, headers={**tinashe.headers, **idem()}
    )

    assert again.status_code == 409
    assert again.json()["code"] == "SEQUENCE_VIOLATION"
    assert "06:40" in again.json()["detail"]
    assert out.status_code == 201
    assert out.json()["inside_site"] is True
    assert out.json()["method"] == "app"
    assert out_again.status_code == 409


async def test_a_clock_in_outside_the_site_is_still_recorded(client: AsyncClient, riverbed: AsyncSession) -> None:
    supervisor = await demo_sign_in(client, "supervisor", app="supervisor")

    response = await client.post(
        "/api/v1/clock-events",
        json={"kind": "in", "lat": -17.3, "lon": 30.8, "accuracy_m": 20},
        headers={**supervisor.headers, **idem()},
    )

    assert response.status_code == 201
    assert response.json()["inside_site"] is False


async def test_employees_see_only_their_own_clock_events(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "supervisor", app="supervisor")

    own = (await client.get("/api/v1/clock-events", headers=tinashe.headers)).json()["items"]
    someone_else = await client.get("/api/v1/clock-events", params={"employee_id": "usr_kuda"}, headers=tinashe.headers)
    other_section = await client.get("/api/v1/clock-events", params={"employee_id": "usr_nomsa"}, headers=farai.headers)
    crew = (await client.get("/api/v1/clock-events", headers=farai.headers)).json()["items"]

    assert {e["employee_id"] for e in own} == {"usr_tinashe"}
    assert [e["id"] for e in own] == ["clk_tinashe", "clk_tinashe_y_out", "clk_tinashe_y"]
    assert someone_else.status_code == 403
    assert other_section.json()["code"] == "SECTION_FORBIDDEN"
    assert "usr_nomsa" not in {e["employee_id"] for e in crew}


async def test_a_late_clock_in_records_lateness_and_on_duty_shows_who_is_working(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-16: the day shift starts 06:00; clocking in at 07:00 is 60 min late. A supervisor's mark wins."""
    from sqlalchemy import delete

    from app.modules.shifts.models import AttendanceRecord

    await riverbed.execute(delete(AttendanceRecord).where(AttendanceRecord.employee_id == "usr_tinashe"))
    tinashe = await demo_sign_in(client, "employee", app="employee")
    pm = await demo_sign_in(client, "pm")
    here = {"lat": -17.1002, "lon": 31.0503, "accuracy_m": 8}
    await client.post("/api/v1/clock-events", json={"kind": "out", **here}, headers={**tinashe.headers, **idem()})
    await client.post("/api/v1/clock-events", json={"kind": "in", **here}, headers={**tinashe.headers, **idem()})

    record = await riverbed.get(AttendanceRecord, (TODAY, "usr_tinashe"))
    duty = (await client.get(f"/api/v1/shifts/{TODAY}/on-duty", headers=pm.headers)).json()
    tinashe_row = next(r for r in duty if r["employee"]["id"] == "usr_tinashe")

    assert record is not None
    assert (record.status, record.marked_by_name) == ("late", "System (clock-in)")
    assert record.reason == "Clocked in 60 min after the 06:00 start"
    assert tinashe_row["clock_in_at"] == "2026-11-28T04:40:00Z"  # the first clock-in of the shift
    assert tinashe_row["late_by_min"] == 40
    assert tinashe_row["status"] == "working"
    # At 07:00 anyone of the crew not clocked in yet (and not marked absent or on leave) is late.
    others = {r["status"] for r in duty if r["employee"]["id"] != "usr_tinashe" and r["clock_in_at"] is None}
    assert others <= {"late", "absent", "leave"}
