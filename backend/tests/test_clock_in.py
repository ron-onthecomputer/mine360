"""Phase 2 of addons-4.md (ADD-40, ADD-41): the Site manager clocks workers in and out.

The same cases as packages/mocks/src/attendance.test.ts. The pinned clock is 07:00 in Harare on
2026-11-28; the day shift started at 06:00 (late after 06:10).
"""

from __future__ import annotations

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.shifts.models import AttendanceRecord, ClockEvent
from tests.conftest import demo_sign_in, idem
from tests.test_equipment_shifts import enable_self_clock

TODAY = "shf_2026_11_28"
HERE = {"lat": -17.1002, "lon": 31.0503, "accuracy_m": 8}


def at(hhmm: str) -> str:
    """A Harare time on the pinned day, as UTC."""
    hours, minutes = (int(x) for x in hhmm.split(":"))
    return f"2026-11-28T{hours - 2:02d}:{minutes:02d}:00Z"


async def row_of(client: AsyncClient, headers: dict[str, str], employee_id: str) -> dict[str, object]:
    items = (await client.get(f"/api/v1/shifts/{TODAY}/attendance", headers=headers)).json()["items"]
    return next(r for r in items if r["employee"]["id"] == employee_id)


async def test_a_manager_clocks_a_worker_in_without_a_location_and_marks_them_late(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai")

    response = await client.post(
        "/api/v1/clock-events",
        json={"kind": "in", "employee_id": "usr_rumbi", "occurred_at": at("06:25")},
        headers={**farai.headers, **idem()},
    )

    assert response.status_code == 201, response.text
    event = response.json()
    assert event["employee_id"] == "usr_rumbi"
    assert event["occurred_at"] == at("06:25")
    assert event["recorded_at"] == at("07:00")
    assert (event["method"], event["recorded_by_name"]) == ("supervisor", "Farai Ncube")
    assert (event["lat"], event["lon"], event["accuracy_m"], event["inside_site"]) == (None, None, None, None)
    row = await row_of(client, farai.headers, "usr_rumbi")
    assert row["status"] == "late"
    assert row["reason"] == "Clocked in 25 min after the 06:00 start"
    assert row["marked_by_name"] == "Farai Ncube"
    assert row["mismatch"] is None
    assert row["clock_in"]["id"] == event["id"]  # type: ignore[index]


async def test_a_manager_clock_in_marks_present_and_replaces_an_absent_mark(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai")
    await client.put(
        f"/api/v1/shifts/{TODAY}/attendance/usr_rumbi",
        json={"status": "absent", "reason": "Not seen"},
        headers={**farai.headers, **idem()},
    )

    await client.post(
        "/api/v1/clock-events",
        json={"kind": "in", "employee_id": "usr_rumbi", "occurred_at": at("06:05")},
        headers={**farai.headers, **idem()},
    )

    record = await riverbed.get(AttendanceRecord, (TODAY, "usr_rumbi"))
    assert record is not None
    assert (record.status, record.reason, record.marked_by_name) == ("present", None, "Farai Ncube")


async def test_clock_events_keep_their_order(client: AsyncClient, riverbed: AsyncSession) -> None:
    """INV-07: no second clock-in, no clock-out without or before the clock-in, nothing in the future."""
    farai = await demo_sign_in(client, "farai")

    async def post(body: dict[str, str]) -> tuple[int, dict[str, object]]:
        response = await client.post("/api/v1/clock-events", json=body, headers={**farai.headers, **idem()})
        return response.status_code, response.json()

    again = await post({"kind": "in", "employee_id": "usr_tafadzwa"})
    early = await post({"kind": "out", "employee_id": "usr_tafadzwa", "occurred_at": at("06:30")})
    not_in = await post({"kind": "out", "employee_id": "usr_rumbi"})
    future = await post({"kind": "in", "employee_id": "usr_rumbi", "occurred_at": at("09:00")})
    out = await post({"kind": "out", "employee_id": "usr_tafadzwa", "occurred_at": at("06:55")})

    assert again[0] == 409
    assert again[1]["detail"] == "Tafadzwa Chirwa clocked in at 06:45 already."
    assert early[1]["errors"] == [{"field": "occurred_at", "message": "Cannot be before the clock-in at 06:45."}]
    assert not_in[1]["detail"] == "Rumbidzai Nyathi is not clocked in."
    assert future[1]["errors"] == [{"field": "occurred_at", "message": "Cannot be in the future"}]
    assert out[0] == 201
    row = await row_of(client, farai.headers, "usr_tafadzwa")
    assert row["clock_out"]["occurred_at"] == at("06:55")  # type: ignore[index]


async def test_self_clock_in_needs_the_feature_flag(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-40: off by default; the worker's Today says the manager clocks them in."""
    tinashe = await demo_sign_in(client, "employee", app="employee")

    off = await client.post("/api/v1/clock-events", json={"kind": "out", **HERE}, headers={**tinashe.headers, **idem()})
    someone_else = await client.post(
        "/api/v1/clock-events", json={"kind": "in", "employee_id": "usr_rumbi"}, headers={**tinashe.headers, **idem()}
    )
    day = (await client.get("/api/v1/me/today", headers=tinashe.headers)).json()

    assert off.status_code == 403
    assert off.json()["detail"] == "Your manager clocks you in and out."
    assert someone_else.status_code == 403
    assert day["self_clock"] is False
    assert day["tasks"][0] == {
        "key": "clock_in", "label": "Get clocked in by your manager", "done": True,
        "id": None, "assigned_by_name": None, "done_at": None, "done_by_name": None,
    }  # fmt: skip

    await enable_self_clock(riverbed)
    no_location = await client.post("/api/v1/clock-events", json={"kind": "out"}, headers={**tinashe.headers, **idem()})
    on = await client.post("/api/v1/clock-events", json={"kind": "out", **HERE}, headers={**tinashe.headers, **idem()})

    assert no_location.status_code == 422
    assert [e["field"] for e in no_location.json()["errors"]] == ["lat", "lon", "accuracy_m"]
    assert on.status_code == 201
    assert (on.json()["method"], on.json()["inside_site"], on.json()["recorded_by_name"]) == ("app", True, None)


async def test_only_a_site_manager_clocks_other_people_in(client: AsyncClient, riverbed: AsyncSession) -> None:
    """INV-20: a Boss cannot; a manager cannot clock in someone who is not crew."""
    boss = await demo_sign_in(client, "boss")
    farai = await demo_sign_in(client, "farai")

    owner = await client.post(
        "/api/v1/clock-events", json={"kind": "in", "employee_id": "usr_rumbi"}, headers={**boss.headers, **idem()}
    )
    manager = await client.post(
        "/api/v1/clock-events", json={"kind": "in", "employee_id": "usr_tatenda"}, headers={**farai.headers, **idem()}
    )

    assert owner.status_code == 403
    assert manager.status_code == 422
    assert manager.json()["errors"] == [{"field": "employee_id", "message": "Not a crew member"}]


async def test_mark_all_present_clocks_several_workers_in(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai")

    response = await client.post(
        "/api/v1/clock-events/batch",
        json={"kind": "in", "employee_ids": ["usr_rumbi", "usr_munya"], "occurred_at": at("06:08")},
        headers={**farai.headers, **idem()},
    )

    assert response.status_code == 201, response.text
    assert [(e["employee_id"], e["method"]) for e in response.json()["items"]] == [
        ("usr_rumbi", "supervisor"),
        ("usr_munya", "supervisor"),
    ]
    assert (await row_of(client, farai.headers, "usr_rumbi"))["status"] == "present"
    assert (await row_of(client, farai.headers, "usr_munya"))["status"] == "present"  # was absent


async def test_mark_all_present_is_all_or_nothing(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai")
    before = await riverbed.scalar(select(func.count()).select_from(ClockEvent))

    response = await client.post(
        "/api/v1/clock-events/batch",
        json={"kind": "in", "employee_ids": ["usr_rumbi", "usr_kuda"], "occurred_at": at("06:08")},
        headers={**farai.headers, **idem()},
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "Nobody was clocked in. Kudakwashe Marufu clocked in at 06:42 already."
    assert response.json()["errors"] == [
        {"field": "employee_ids[1]", "message": "Kudakwashe Marufu clocked in at 06:42 already."}
    ]
    assert await riverbed.scalar(select(func.count()).select_from(ClockEvent)) == before
