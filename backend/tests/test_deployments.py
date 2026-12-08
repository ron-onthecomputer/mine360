"""Deployments: INV-01/02/05/06/07/08/09/10/12 and section scope (ported from mock rules.test.ts)."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.clock import FixedClock, local_time
from app.core.config import Settings
from app.core.db import Database
from app.main import create_app
from app.modules.deployments.models import Booking, Deployment
from app.modules.equipment.models import Equipment
from app.seed.runner import seed, wipe
from tests.conftest import SignedIn, demo_sign_in, idem

DAY = datetime(2026, 11, 28, tzinfo=UTC).date()
SHIFT = "shf_2026_11_28"
FINISHED = {"status": "measured", "quantity": 120, "unit": "t", "method": "Truck count × 20 t"}


def at(hhmm: str) -> str:
    return local_time(DAY, hhmm).isoformat().replace("+00:00", "Z")


def release_body(**overrides: Any) -> dict[str, Any]:
    """A valid release for EX 01 (free after the example deployment returned)."""
    return {
        "shift_id": SHIFT,
        "section_id": "sec_north",
        "primary_equipment_id": "eq_ex01",
        "operator_id": "usr_tinashe",
        "support_equipment_ids": ["eq_tt02"],
        "planned_start_at": at("19:30"),
        "planned_finish_at": at("23:00"),
        "one_way_distance_km": 4,
        "planned_working_h": 3,
        "planned_idle_h": 0.5,
        "fuel_at_release_l": 200,
        "fuel_check_method": "Dipstick",
        "departure_alert_after_min": 15,
        "low_fuel_warning_margin_l": 10,
        "work_area_id": "gf_north_pit",  # ADD-43: graded this morning
        **overrides,
    }


@pytest.fixture
async def late(riverbed: AsyncSession, clock: FixedClock) -> AsyncSession:
    """The seeded day at 23:30 in Harare, so afternoon times are in the past (as the mock tests).
    TT 02's tyre was changed and it passed a new pre-start check (ADD-07 gates support machines too)."""
    from app.modules.field.models import Inspection
    from app.modules.field.schemas import PRESTART_ITEMS

    clock.set(local_time(DAY, "23:30"))
    riverbed.add(
        Inspection(
            id="ins_tt02_fixed", tenant_id="ten_riverbed", site_id="site_riverbed", equipment_id="eq_tt02",
            equipment_code="TT 02", section_id="sec_north", inspected_by_name="Farai Ncube",
            inspected_at=local_time(DAY, "13:00"), items=[{"key": k, "ok": True, "note": None} for k in PRESTART_ITEMS],
            result="pass",
        )
    )  # fmt: skip
    await riverbed.flush()
    return riverbed


async def post(client: AsyncClient, who: SignedIn, path: str, body: dict[str, Any], key: str | None = None) -> Response:
    return await client.post(f"/api/v1{path}", json=body, headers={**who.headers, **idem(key)})


def fields(response: Response) -> list[str]:
    return [e["field"] for e in response.json().get("errors") or []]


# --- release and booking (INV-05, INV-06) ------------------------------------------------------


async def test_a_machine_in_an_active_deployment_is_refused_on_the_exact_field(
    client: AsyncClient, late: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    # FL 01 and TT 01 are booked by the released afternoon deployment.
    response = await post(
        client, farai, "/deployments",
        release_body(primary_equipment_id="eq_fl01", support_equipment_ids=["eq_tt02", "eq_tt01"]),
    )  # fmt: skip

    assert response.status_code == 409
    assert response.json()["code"] == "BOOKING_CONFLICT"
    assert fields(response) == ["primary_equipment_id", "support_equipment_ids[1]"]
    assert "FL 01" in response.json()["errors"][0]["message"]
    assert "dep_fl01" in response.json()["errors"][0]["message"]


async def test_release_books_once_then_refuses_the_machine_and_the_operator(
    client: AsyncClient, late: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    first = await post(client, farai, "/deployments", release_body())
    second = await post(client, farai, "/deployments", release_body(support_equipment_ids=[]))

    assert first.status_code == 201
    body = first.json()
    assert body["status"] == "released"
    assert body["snapshot"]["id"] == "op_ex01_v1"  # INV-05: frozen copy
    assert body["support_equipment"] == [{"id": "eq_tt02", "code": "TT 02", "role": "truck"}]
    assert body["operator"] == {"id": "usr_tinashe", "name": "Tinashe Dube"}
    assert second.status_code == 409
    assert fields(second) == ["primary_equipment_id", "operator_id"]
    machine = await late.get(Equipment, "eq_ex01")
    assert machine is not None and machine.status == "deployed"


async def test_release_records_a_manual_released_event_with_the_reporter(
    client: AsyncClient, late: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")
    deployment = (await post(client, farai, "/deployments", release_body())).json()

    events = (await client.get(f"/api/v1/deployments/{deployment['id']}/timeline", headers=farai.headers)).json()

    assert [(e["kind"], e["source"], e["reported_by_name"]) for e in events] == [("released", "manual", "Farai Ncube")]
    assert events[0]["occurred_at"] == "2026-11-28T21:30:00Z"


async def test_release_validation_names_each_field(client: AsyncClient, late: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    response = await post(
        client, farai, "/deployments",
        release_body(
            support_equipment_ids=["eq_ex01", "eq_tt02", "eq_tt02", "eq_nope"], work_area_id="gf_wash_plant",
            planned_finish_at=at("19:00"), fuel_at_release_l=350, operator_id="usr_farai",
        ),
    )  # fmt: skip

    assert response.status_code == 422
    assert response.json()["code"] == "VALIDATION_ERROR"
    errors = {e["field"]: e["message"] for e in response.json()["errors"]}
    assert errors == {
        "work_area_id": "Choose one of the site's work areas",
        "support_equipment_ids[0]": "Already the main machine",
        "support_equipment_ids[2]": "Listed twice",
        "support_equipment_ids[3]": "No such machine",
        "operator_id": "No such operator",
        "planned_finish_at": "Finish must be after start",
        "fuel_at_release_l": "More than the 300 L tank",
    }


async def test_release_keeps_the_work_area_and_the_supervisors_expected_output(
    client: AsyncClient, late: AsyncSession
) -> None:
    """CQ-39: the supervisor's figure is a plan, kept apart from the expected estimate (INV-11)."""
    farai = await demo_sign_in(client, "farai", app="supervisor")

    body = (
        await post(client, farai, "/deployments", release_body(work_area_id="gf_north_pit", expected_output_t=400))
    ).json()

    assert body["work_area"] == {"id": "gf_north_pit", "name": "North pit (block B)"}
    assert body["supervisor_expected_t"] == 400


async def test_only_managers_release(client: AsyncClient, late: AsyncSession) -> None:
    """INV-20: an employee or a boss cannot release a machine (ADD-37: Site managers release site-wide)."""
    tinashe = await demo_sign_in(client, "employee", app="employee")
    boss = await demo_sign_in(client, "boss")

    employee = await post(client, tinashe, "/deployments", release_body())
    owner = await post(client, boss, "/deployments", release_body())

    assert (employee.status_code, employee.json()["code"]) == (403, "FORBIDDEN")
    assert (owner.status_code, owner.json()["code"]) == (403, "FORBIDDEN")


async def test_a_retried_release_replays_without_a_second_booking(client: AsyncClient, late: AsyncSession) -> None:
    """INV-09: the same key on a retry of one submission."""
    farai = await demo_sign_in(client, "farai", app="supervisor")

    first = await post(client, farai, "/deployments", release_body(), key="release-ex01")
    retry = await post(client, farai, "/deployments", release_body(), key="release-ex01")

    assert retry.status_code == 201
    assert retry.json()["id"] == first.json()["id"]
    assert retry.headers["idempotent-replayed"] == "true"
    count = await late.scalar(
        select(func.count()).select_from(Deployment).where(Deployment.primary_equipment_id == "eq_ex01")
    )
    assert count == 2  # the seeded example + one release


# --- order of events (INV-07) ------------------------------------------------------------------


async def test_work_cannot_start_before_departure(client: AsyncClient, late: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    early = await post(client, farai, "/deployments/dep_fl01/start", {"occurred_at": at("15:00")})
    departed = await post(client, farai, "/deployments/dep_fl01/depart", {"occurred_at": at("15:00")})
    before_departure = await post(client, farai, "/deployments/dep_fl01/start", {"occurred_at": at("14:50")})

    assert early.status_code == 409
    assert early.json()["code"] == "SEQUENCE_VIOLATION"
    assert departed.status_code == 200
    assert departed.json()["status"] == "departed"
    assert before_departure.status_code == 409
    assert fields(before_departure) == ["occurred_at"]
    assert "15:00" in before_departure.json()["detail"]


async def test_departure_cannot_be_before_release(client: AsyncClient, late: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    response = await post(client, farai, "/deployments/dep_fl01/depart", {"occurred_at": at("14:00")})

    assert response.status_code == 409
    assert fields(response) == ["occurred_at"]


async def test_return_cannot_come_before_finish(client: AsyncClient, late: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")
    await post(client, farai, "/deployments/dep_fl01/depart", {"occurred_at": at("15:00")})
    await post(client, farai, "/deployments/dep_fl01/start", {"occurred_at": at("15:10")})

    not_finished = await post(client, farai, "/deployments/dep_fl01/return", {"occurred_at": at("17:00")})
    finish = await post(
        client, farai, "/deployments/dep_fl01/finish", {"occurred_at": at("17:30"), "measurement": FINISHED}
    )
    before_finish = await post(client, farai, "/deployments/dep_fl01/return", {"occurred_at": at("17:20")})
    returned = await post(client, farai, "/deployments/dep_fl01/return", {"occurred_at": at("18:00")})

    assert not_finished.status_code == 409
    assert finish.status_code == 200
    assert before_finish.status_code == 409
    assert fields(before_finish) == ["occurred_at"]
    assert returned.json()["status"] == "returned"
    # Bookings are closed and the machines are free again (INV-06).
    active = await late.scalar(
        select(func.count()).select_from(Booking).where(Booking.deployment_id == "dep_fl01", Booking.active.is_(True))
    )
    assert active == 0
    loader = await late.get(Equipment, "eq_fl01")
    assert loader is not None and loader.status == "available"


async def test_actions_invalid_for_the_status_are_refused(client: AsyncClient, late: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    attempts: list[tuple[str, dict[str, Any]]] = [
        ("depart", {"occurred_at": at("15:00")}),
        ("start", {"occurred_at": at("15:00")}),
        ("pauses", {"reason": "Tea", "engine_running": False, "started_at": at("15:00")}),
        ("finish", {"occurred_at": at("15:00"), "measurement": FINISHED}),
    ]
    for path, body in attempts:
        response = await post(client, pm, f"/deployments/dep_ex01/{path}", body)  # returned
        assert response.status_code == 409, path
        assert response.json()["code"] == "SEQUENCE_VIOLATION"


async def test_a_pause_must_end_before_finishing(client: AsyncClient, late: AsyncSession) -> None:
    """INV-12 pause with reason and engine state, then finish."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    await post(client, farai, "/deployments/dep_fl01/depart", {"occurred_at": at("15:00")})
    await post(client, farai, "/deployments/dep_fl01/start", {"occurred_at": at("15:10")})

    pause = await post(
        client, farai, "/deployments/dep_fl01/pauses",
        {"reason": "Waiting for trucks", "engine_running": True, "started_at": at("16:00")},
    )  # fmt: skip
    while_paused = await post(
        client, farai, "/deployments/dep_fl01/finish", {"occurred_at": at("16:30"), "measurement": FINISHED}
    )
    resumed = await post(
        client, farai, f"/deployments/dep_fl01/pauses/{pause.json()['id']}/end", {"ended_at": at("16:20")}
    )
    finished = await post(
        client, farai, "/deployments/dep_fl01/finish", {"occurred_at": at("16:40"), "measurement": FINISHED}
    )

    assert pause.status_code == 201
    assert pause.json()["ended_at"] is None
    assert pause.json()["engine_running"] is True
    assert while_paused.json()["code"] == "SEQUENCE_VIOLATION"
    assert resumed.status_code == 200
    assert resumed.json()["ended_at"] == at("16:20")
    assert finished.status_code == 200


async def test_a_pause_needs_a_reason_and_the_engine_state(client: AsyncClient, late: AsyncSession) -> None:
    """INV-12."""
    pm = await demo_sign_in(client, "manager")

    response = await post(client, pm, "/deployments/dep_ex02/pauses", {"reason": "  ", "started_at": at("12:00")})

    assert response.status_code == 422
    assert set(fields(response)) == {"reason", "engine_running"}


async def test_times_in_the_future_are_refused(client: AsyncClient, late: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    response = await post(client, farai, "/deployments/dep_fl01/depart", {"occurred_at": "2026-11-28T21:40:00Z"})

    assert response.status_code == 422
    assert response.json()["errors"] == [{"field": "occurred_at", "message": "Cannot be in the future"}]


# --- measurement (INV-10) ----------------------------------------------------------------------


async def test_finish_needs_a_measurement_or_a_reason(client: AsyncClient, late: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    none = await post(client, pm, "/deployments/dep_ex02/finish", {"occurred_at": at("16:00")})
    no_method = await post(
        client, pm, "/deployments/dep_ex02/finish",
        {"occurred_at": at("16:00"), "measurement": {"status": "measured", "quantity": 300, "unit": "t"}},
    )  # fmt: skip
    no_reason = await post(
        client, pm, "/deployments/dep_ex02/finish",
        {"occurred_at": at("16:00"), "measurement": {"status": "not_measurable"}},
    )  # fmt: skip

    assert none.status_code == 422
    assert none.json()["code"] == "MEASUREMENT_REQUIRED_OR_REASON"
    assert no_method.json()["errors"] == [{"field": "measurement.method", "message": "Say how it was measured"}]
    assert fields(no_reason) == ["measurement.reason_if_missing"]


async def test_a_reason_keeps_the_measured_figure_missing_never_zero(client: AsyncClient, late: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    finished = await post(
        client, pm, "/deployments/dep_ex02/finish",
        {
            "occurred_at": at("16:00"),
            "measurement": {"status": "not_yet_available", "reason_if_missing": "Weighbridge down"},
        },
    )  # fmt: skip
    measured = (await client.get("/api/v1/deployments/dep_ex02/estimates", headers=pm.headers)).json()["output"][
        "measured_t"
    ]

    assert finished.status_code == 200
    assert measured == {
        "kind": "measured",
        "value": None,
        "unit": "t",
        "assumptions": ["Not measured — Weighbridge down"],
        "available": False,
        "simulated": None,
    }


# --- cancel (INV-08) ---------------------------------------------------------------------------


async def test_cancel_needs_a_reason_frees_the_bookings_and_is_refused_after_departure(
    client: AsyncClient, late: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    no_reason = await post(client, farai, "/deployments/dep_fl01/cancel", {"reason": "  "})
    cancelled = await post(client, farai, "/deployments/dep_fl01/cancel", {"reason": "Loader hydraulic leak"})
    rebook = await post(
        client, farai, "/deployments",
        release_body(primary_equipment_id="eq_fl01", operator_id="usr_tafadzwa", support_equipment_ids=["eq_tt01"]),
    )  # fmt: skip
    departed_id = rebook.json()["id"]
    # Released "now" (23:30), so the departure is recorded at 23:30 too.
    departed = await post(client, farai, f"/deployments/{departed_id}/depart", {"occurred_at": at("23:30")})
    too_late = await post(client, farai, f"/deployments/{departed_id}/cancel", {"reason": "Too late"})

    assert no_reason.status_code == 422
    assert fields(no_reason) == ["reason"]
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["cancel_reason"] == "Loader hydraulic leak"
    assert rebook.status_code == 201
    assert departed.status_code == 200
    assert too_late.status_code == 409
    assert too_late.json()["code"] == "SEQUENCE_VIOLATION"


# --- timeline and sources (INV-01/02) ------------------------------------------------------------


async def test_the_timeline_keeps_every_time_and_every_source(client: AsyncClient, late: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    events = (await client.get("/api/v1/deployments/dep_ex01/timeline", headers=pm.headers)).json()

    assert [(e["kind"], e["source"]) for e in events] == [
        ("released", "manual"),
        ("departed", "camera"),
        ("departed", "manual"),
        ("work_started", "manual"),
        ("paused", "manual"),
        ("resumed", "manual"),
        ("finished", "manual"),
        ("returned", "camera"),
    ]
    camera_departure = events[1]
    assert camera_departure["camera_observation_id"] == "obs_ex01_departure"
    assert camera_departure["reported_by_name"] is None
    assert events[2]["reported_by_name"] == "Farai Ncube"
    assert events[2]["payload"] == {"note": "Saw it pass the gate"}
    assert events[6]["payload"]["measurement"]["quantity"] == 520


async def test_a_manual_departure_is_added_beside_a_gps_one_only_once(client: AsyncClient, late: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    farai = await demo_sign_in(client, "farai", app="supervisor")
    await post(client, farai, "/deployments/dep_fl01/depart", {"occurred_at": at("15:00")})

    twice = await post(client, farai, "/deployments/dep_fl01/depart", {"occurred_at": at("15:05")})
    working = await post(client, pm, "/deployments/dep_ex02/depart", {"occurred_at": at("15:05")})

    assert twice.status_code == 409
    assert "already recorded" in twice.json()["detail"]
    assert working.status_code == 409  # EX 02 is working; its GPS departure stays as it is


# --- reading and scope (INV-20) ----------------------------------------------------------------


async def test_list_filters_and_scope(client: AsyncClient, late: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tinashe = await demo_sign_in(client, "employee", app="employee")

    everything = (await client.get("/api/v1/deployments", headers=pm.headers)).json()["items"]
    north = (await client.get("/api/v1/deployments", headers=farai.headers)).json()["items"]
    released = (await client.get("/api/v1/deployments", params={"status": "released"}, headers=pm.headers)).json()
    own = (await client.get("/api/v1/deployments", headers=tinashe.headers)).json()["items"]
    south_filter = await client.get("/api/v1/deployments", params={"section_id": "sec_south"}, headers=farai.headers)
    employee_south = await client.get(
        "/api/v1/deployments", params={"section_id": "sec_south"}, headers=tinashe.headers
    )
    bad_status = await client.get("/api/v1/deployments", params={"status": "flying"}, headers=pm.headers)

    assert [d["id"] for d in everything] == ["dep_ex02", "dep_ex01", "dep_fl01"]  # by planned start
    assert [d["id"] for d in north] == ["dep_ex02", "dep_ex01", "dep_fl01"]  # ADD-37: site-wide
    assert [d["id"] for d in released["items"]] == ["dep_fl01"]
    assert [d["id"] for d in own] == ["dep_ex01"]
    assert [d["id"] for d in south_filter.json()["items"]] == ["dep_ex02"]
    assert employee_south.json()["items"] == []  # employees see only their own deployments
    assert bad_status.status_code == 422


async def test_reading_and_acting_outside_your_scope(client: AsyncClient, late: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tinashe = await demo_sign_in(client, "employee", app="employee")
    boss = await demo_sign_in(client, "boss")

    farai_reads_south = await client.get("/api/v1/deployments/dep_ex02", headers=farai.headers)
    farai_acts_south = await post(client, farai, "/deployments/dep_ex02/fuel-added",
                                  {"litres": 20, "occurred_at": at("12:00"), "note": "Bowser"})  # fmt: skip
    tinashe_reads_other = await client.get("/api/v1/deployments/dep_fl01", headers=tinashe.headers)
    tinashe_reads_own = await client.get("/api/v1/deployments/dep_ex01", headers=tinashe.headers)
    boss_acts = await post(client, boss, "/deployments/dep_fl01/cancel", {"reason": "No"})

    # ADD-37: the Site manager works site-wide.
    assert farai_reads_south.status_code == 200
    assert farai_acts_south.status_code == 200, farai_acts_south.text
    assert tinashe_reads_other.status_code == 403
    assert tinashe_reads_other.json()["code"] == "FORBIDDEN"
    assert tinashe_reads_own.status_code == 200
    assert boss_acts.status_code == 403  # bosses read; they do not run deployments


async def test_fuel_added_is_an_event_on_the_timeline(client: AsyncClient, late: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    added = await post(client, pm, "/deployments/dep_ex02/fuel-added",
                       {"litres": 25, "occurred_at": at("13:00"), "note": "Bowser run 2"})  # fmt: skip
    events = (await client.get("/api/v1/deployments/dep_ex02/timeline", headers=pm.headers)).json()

    assert added.status_code == 200
    fuel = [e for e in events if e["kind"] == "fuel_added"]
    assert [e["payload"] for e in fuel] == [
        {"litres": 40, "note": "From bowser, issue slip pending"},
        {"litres": 25.0, "note": "Bowser run 2"},
    ]


# --- concurrency: the exclusion constraint (committed data) --------------------------------------


@pytest.fixture
async def committed_riverbed(engine: AsyncEngine, clock: FixedClock, settings: Settings) -> AsyncIterator[None]:
    async with AsyncSession(engine, expire_on_commit=False) as session:
        await seed(session, clock, settings, reset=True)
    clock.set(local_time(DAY, "23:30"))
    yield
    async with AsyncSession(engine) as session:
        await wipe(session)
        await session.commit()


async def test_concurrent_releases_of_one_machine_book_it_once(
    settings: Settings, clock: FixedClock, engine: AsyncEngine, committed_riverbed: None
) -> None:
    app = create_app(settings, clock=clock, database=Database(engine=engine))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as http:
        farai = await demo_sign_in(http, "farai", app="supervisor")
        responses = await asyncio.gather(
            *(post(http, farai, "/deployments", release_body(support_equipment_ids=[])) for _ in range(4))
        )

    assert sorted(r.status_code for r in responses) == [201, 409, 409, 409]
    assert {r.json()["code"] for r in responses if r.status_code == 409} == {"BOOKING_CONFLICT"}
    async with AsyncSession(engine) as check:
        active = await check.scalar(
            select(func.count()).select_from(Booking).where(Booking.resource_id == "eq_ex01", Booking.active.is_(True))
        )
    assert active == 1


async def test_output_is_recorded_later_once(client: AsyncClient, late: AsyncSession) -> None:
    """ADD-08: only a "not yet available" output can be filled in; afterwards it is a correction (INV-21)."""
    pm = await demo_sign_in(client, "manager")
    pending = {"status": "not_yet_available", "reason_if_missing": "Weighbridge down"}
    await post(client, pm, "/deployments/dep_ex02/finish", {"occurred_at": at("16:00"), "measurement": pending})
    url = "/deployments/dep_ex02/measurement"

    still_pending = await post(client, pm, url, {"measurement": pending})
    incomplete = await post(client, pm, url, {"measurement": {"status": "measured", "quantity": 300}})
    recorded = await post(client, pm, url, {"measurement": FINISHED})
    again = await post(client, pm, url, {"measurement": FINISHED})
    example = await post(client, pm, "/deployments/dep_ex01/measurement", {"measurement": FINISHED})
    estimates = (await client.get("/api/v1/deployments/dep_ex02/estimates", headers=pm.headers)).json()

    assert still_pending.json()["code"] == "MEASUREMENT_REQUIRED_OR_REASON"
    assert fields(incomplete) == ["measurement.unit", "measurement.method"]
    assert recorded.status_code == 200, recorded.text
    assert again.status_code == 409
    assert example.status_code == 409
    assert estimates["output"]["measured_t"]["available"] is True


async def test_release_needs_a_passed_inspection_today(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-07: none today, or a failed latest one, blocks the release on the machine field."""
    from sqlalchemy import delete

    from app.modules.field.models import Inspection

    farai = await demo_sign_in(client, "farai", app="supervisor")
    await riverbed.execute(delete(Inspection).where(Inspection.equipment_id == "eq_ex01"))

    none = await post(client, farai, "/deployments", release_body(support_equipment_ids=[]))
    failed = await post(
        client, farai, "/deployments", release_body(primary_equipment_id="eq_tt02", support_equipment_ids=[])
    )

    assert none.json()["errors"] == [
        {"field": "primary_equipment_id", "message": "EX 01 has no pre-start inspection today"}
    ]
    assert failed.json()["errors"] == [
        {"field": "primary_equipment_id", "message": "TT 02 failed its pre-start check at 06:45: inspect it again"}
    ]
