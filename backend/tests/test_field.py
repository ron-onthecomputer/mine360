"""Phase 9: problem reports and delay notes (INV-22/24), Safety stop (SCP-13), crew requests (SCP-09),
inspections, checklists and the employee's day (SCP-12), and closing the shift (SCP-11)."""

from __future__ import annotations

import base64
from typing import Any

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.field.models import ProblemReport
from app.modules.field.schemas import PRESTART_ITEMS, START_OF_SHIFT_ITEMS
from app.modules.notifications.models import Notification
from tests.conftest import demo_sign_in, idem

SHIFT = "shf_2026_11_28"
JPEG = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 32).decode()


def problem(**overrides: Any) -> dict[str, Any]:
    return {
        "client_id": "0190f111-0000-7000-8000-000000000001",
        "description": "Hydraulic leak on the boom",
        "occurred_at": "2026-11-28T04:50:00Z",
        **overrides,
    }


# --- problem reports and the offline outbox -------------------------------------------------------


async def test_a_resent_problem_report_is_answered_without_a_second_report(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """INV-22: the outbox may resend with a new key; client_id still makes it one report."""
    tinashe = await demo_sign_in(client, "employee", app="employee")

    first = await client.post(
        "/api/v1/problem-reports", json=problem(photo=JPEG), headers={**tinashe.headers, **idem()}
    )
    resend = await client.post(
        "/api/v1/problem-reports", json=problem(photo=JPEG), headers={**tinashe.headers, **idem()}
    )

    assert first.status_code == 201
    assert resend.status_code == 200
    assert resend.json() == first.json()
    count = await riverbed.scalar(
        select(func.count()).select_from(ProblemReport).where(ProblemReport.reported_by_id == "usr_tinashe")
    )
    assert count == 1


async def test_a_safety_stop_raises_a_critical_alert_for_the_section(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """SCP-13."""
    tinashe = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "farai", app="supervisor")

    sent = await client.post(
        "/api/v1/problem-reports",
        json=problem(kind="safety_stop", description="Person in the swing area", lat=-17.1, lon=31.05),
        headers={**tinashe.headers, **idem()},
    )
    alert = (await riverbed.execute(select(Notification).where(Notification.kind == "safety_stop"))).scalar_one()
    farai_sees = (await client.get("/api/v1/notifications", headers=farai.headers)).json()["items"]
    tinashe_sees = (await client.get("/api/v1/notifications", headers=tinashe.headers)).json()["items"]

    assert sent.status_code == 201
    assert alert.severity == "critical"
    assert alert.title == "SAFETY STOP by Tinashe Dube"
    assert alert.section_id == "sec_north"
    assert alert.id in {n["id"] for n in farai_sees}
    assert tinashe_sees == []  # employees never see management alerts


async def test_late_reports_are_flagged(client: AsyncClient, riverbed: AsyncSession) -> None:
    """INV-24: queued offline for an hour."""
    tinashe = await demo_sign_in(client, "employee", app="employee")

    await client.post(
        "/api/v1/problem-reports",
        json=problem(occurred_at="2026-11-28T03:55:00Z"),
        headers={**tinashe.headers, **idem()},
    )

    report = (
        await riverbed.execute(select(ProblemReport).where(ProblemReport.reported_by_id == "usr_tinashe"))
    ).scalar_one()
    assert report.late is True


async def test_problem_report_validation(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")

    bad_photo = await client.post(
        "/api/v1/problem-reports",
        json=problem(photo="data:image/jpeg;base64,aGVsbG8="),
        headers={**tinashe.headers, **idem()},
    )
    bad_machine = await client.post(
        "/api/v1/problem-reports", json=problem(equipment_id="eq_nope"), headers={**tinashe.headers, **idem()}
    )

    assert bad_photo.json()["errors"] == [{"field": "photo", "message": "JPEG, PNG or WebP only"}]
    assert bad_machine.json()["errors"] == [{"field": "equipment_id", "message": "Unknown machine"}]


async def test_delay_notes_only_for_your_deployments(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    note = {
        "client_id": "0190f111-0000-7000-8000-0000000000d1",
        "reason": "Waiting for trucks",
        "occurred_at": "2026-11-28T04:59:00Z",
    }

    own = await client.post(
        "/api/v1/delay-notes", json={**note, "deployment_id": "dep_ex01"}, headers={**tinashe.headers, **idem()}
    )
    resend = await client.post(
        "/api/v1/delay-notes", json={**note, "deployment_id": "dep_ex01"}, headers={**tinashe.headers, **idem()}
    )
    other = await client.post(
        "/api/v1/delay-notes",
        json={**note, "client_id": "x2", "deployment_id": "dep_ex02"},
        headers={**tinashe.headers, **idem()},
    )

    assert own.status_code == 201
    assert resend.status_code == 200
    assert resend.json()["id"] == own.json()["id"]
    assert other.json()["errors"] == [{"field": "deployment_id", "message": "Not one of your deployments"}]


async def test_problem_report_lists_and_resolution(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tinashe = await demo_sign_in(client, "employee", app="employee")

    listed = (await client.get("/api/v1/problem-reports", headers=farai.headers)).json()["items"]
    own = (await client.get("/api/v1/problem-reports", headers=tinashe.headers)).json()["items"]
    resolved = await client.post(
        "/api/v1/problem-reports/prb_tt02_tyre/resolve",
        json={"note": "Tyre changed"},
        headers={**farai.headers, **idem()},
    )
    again = await client.post(
        "/api/v1/problem-reports/prb_tt02_tyre/resolve", json={"note": "Again"}, headers={**farai.headers, **idem()}
    )

    assert [p["id"] for p in listed] == ["prb_tt02_tyre"]
    assert listed[0]["equipment_code"] == "TT 02"
    assert listed[0]["kind"] == "breakdown"
    assert own == []
    assert resolved.json()["status"] == "resolved"
    assert resolved.json()["resolved_by_name"] == "Farai Ncube"
    assert again.status_code == 409


# --- crew requests (SCP-09) -------------------------------------------------------------------------


async def test_crew_requests_and_decisions(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "farai", app="supervisor")

    created = await client.post(
        "/api/v1/shift-requests",
        json={"section_id": "sec_north", "kind": "ppe", "for_employee_id": "usr_kuda", "note": "Hard hat cracked"},
        headers={**tinashe.headers, **idem()},
    )
    manager_approval = await client.post(
        f"/api/v1/shift-requests/{created.json()['id']}/decision",
        json={"decision": "approved"},
        headers={**farai.headers, **idem()},
    )
    own = await client.post(
        "/api/v1/shift-requests/srq_takudzwa_shovel/decision",
        json={"decision": "approved"},
        headers={**farai.headers, **idem()},
    )
    tinashe_list = (await client.get("/api/v1/shift-requests", headers=tinashe.headers)).json()["items"]

    assert created.status_code == 201
    # Employees request for themselves: for_employee_id from them is ignored.
    assert created.json()["for_employee"] == {"id": "usr_tinashe", "name": "Tinashe Dube"}
    assert created.json()["mine"] is True
    # ADD-37: the Site manager decides an employee's request directly, with no escalation step.
    assert manager_approval.status_code == 200, manager_approval.text
    assert manager_approval.json()["state"] == "approved"
    assert manager_approval.json()["decided_by_name"] == "Farai Ncube"
    assert own.status_code == 403  # as INV-21: never your own request
    assert {r["id"] for r in tinashe_list} == {created.json()["id"], "srq_tinashe_gloves"}


async def test_rejecting_a_request_needs_a_note(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    response = await client.post(
        "/api/v1/shift-requests/srq_tinashe_gloves/decision",
        json={"decision": "rejected"},
        headers={**farai.headers, **idem()},
    )

    assert response.json()["errors"] == [{"field": "note", "message": "A reason is required"}]


async def test_the_managers_approval_of_a_valued_request_creates_the_cash_request(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-11, ADD-37: one approval covers the request and its cash; the cashier still releases it (INV-17).
    Nobody escalates any more: request.escalate is no Site manager permission."""
    tinashe = await demo_sign_in(client, "employee", app="employee")
    tatenda = await demo_sign_in(client, "manager")
    value = {"amount": "40.00", "currency": "USD"}
    created = await client.post(
        "/api/v1/shift-requests",
        json={"section_id": "sec_north", "kind": "other", "note": "Torch", "estimated_value": value, "photo": JPEG},
        headers={**tinashe.headers, **idem()},
    )
    url = f"/api/v1/shift-requests/{created.json()['id']}"

    escalate = await client.post(f"{url}/escalate", json={}, headers={**tatenda.headers, **idem()})
    approved = await client.post(
        f"{url}/decision", json={"decision": "approved"}, headers={**tatenda.headers, **idem()}
    )
    cash = (await client.get("/api/v1/cash-requests?limit=200", headers=tatenda.headers)).json()["items"]

    assert created.json()["state"] == "open"
    assert "/api/v1/files/" in created.json()["photo_url"]  # ADD-05
    assert escalate.status_code == 403
    assert approved.status_code == 200, approved.text
    linked = next(c for c in cash if c["id"] == approved.json()["cash_request_id"])
    # ADD-39: the money goes through the budget: no "Other" line this week, so it waits for the Boss.
    assert linked["state"] == "requested"
    assert linked["category"] == "other"
    assert linked["budget_check"]["within"] is False
    assert linked["amount"] == value
    assert linked["released"]["amount"] == "0.00"
    assert [e["kind"] for e in linked["events"]] == ["requested"]

    food = await client.post(
        "/api/v1/shift-requests",
        json={"section_id": "sec_north", "kind": "food", "note": "Bread", "estimated_value": value, "photo": JPEG},
        headers={**tinashe.headers, **idem()},
    )
    fed = await client.post(
        f"/api/v1/shift-requests/{food.json()['id']}/decision", json={"decision": "approved"},
        headers={**tatenda.headers, **idem()},
    )  # fmt: skip
    cash = (await client.get("/api/v1/cash-requests?limit=200", headers=tatenda.headers)).json()["items"]
    food_cash = next(c for c in cash if c["id"] == fed.json()["cash_request_id"])
    assert food_cash["state"] == "approved"
    events = [(e["kind"], e["actor_name"]) for e in food_cash["events"]]
    assert events == [("requested", "Tinashe Dube"), ("approved", "System")]


async def test_a_rejection_names_its_stage(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-11: the employee sees who rejected it, and why (ADD-37: always a management decision)."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    tatenda = await demo_sign_in(client, "manager")
    tinashe = await demo_sign_in(client, "employee", app="employee")

    by_supervisor = await client.post(
        "/api/v1/shift-requests/srq_tinashe_gloves/decision",
        json={"decision": "rejected", "note": "New pair issued on Monday"},
        headers={**farai.headers, **idem()},
    )
    by_pm = await client.post(
        "/api/v1/shift-requests/srq_takudzwa_shovel/decision",
        json={"decision": "rejected", "note": "In the store already"},
        headers={**tatenda.headers, **idem()},
    )
    seen = (await client.get("/api/v1/shift-requests", headers=tinashe.headers)).json()["items"]

    assert by_supervisor.json()["rejected_stage"] == "management"
    assert by_pm.json()["rejected_stage"] == "management"
    assert next(r for r in seen if r["id"] == "srq_tinashe_gloves")["decision_note"] == "New pair issued on Monday"


async def test_delay_notes_can_be_read(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-04."""
    tinashe = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "farai", app="supervisor")
    note = {
        "client_id": "0190f111-0000-7000-8000-0000000000d9", "deployment_id": "dep_ex01",
        "reason": "Waiting for trucks", "occurred_at": "2026-11-28T04:59:00Z",
    }  # fmt: skip
    await client.post("/api/v1/delay-notes", json=note, headers={**tinashe.headers, **idem()})

    listed = (await client.get("/api/v1/delay-notes?deployment_id=dep_ex01", headers=farai.headers)).json()["items"]
    other_section = (await client.get("/api/v1/delay-notes?section_id=sec_south", headers=farai.headers)).json()

    assert listed[0]["reason"] == "Waiting for trucks"
    assert listed[0]["equipment_code"] == "EX 01"
    assert listed[0]["reported_by_name"] == "Tinashe Dube"
    assert other_section["items"] == []


# --- inspections ------------------------------------------------------------------------------------


async def test_inspections_need_every_item_and_a_note_for_defects(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")
    items = [{"key": key, "ok": key != "coolant"} for key in PRESTART_ITEMS]
    body = {"equipment_id": "eq_fl01", "section_id": "sec_north", "inspected_at": "2026-11-28T04:55:00Z"}

    missing = await client.post(
        "/api/v1/inspections", json={**body, "items": items[:-1]}, headers={**farai.headers, **idem()}
    )
    no_note = await client.post(
        "/api/v1/inspections", json={**body, "items": items}, headers={**farai.headers, **idem()}
    )
    recorded = await client.post(
        "/api/v1/inspections",
        json={**body, "items": items, "defects_note": "Coolant low"},
        headers={**farai.headers, **idem()},
    )

    assert missing.json()["errors"] == [{"field": "items.seat_belt", "message": "Answer OK or defect"}]
    assert no_note.json()["errors"] == [{"field": "defects_note", "message": "Describe the defects"}]
    assert recorded.status_code == 201
    assert recorded.json()["result"] == "defects"
    alert = (await riverbed.execute(select(Notification).where(Notification.kind == "inspection_defects"))).scalar_one()
    assert alert.title == "FL 01 failed its pre-start check"


# --- the employee's day (SCP-12) ---------------------------------------------------------------------


async def test_my_day_for_the_operator(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")

    day = (await client.get("/api/v1/me/today", headers=tinashe.headers)).json()

    assert day["date"] == "2026-11-28"
    assert day["shift_id"] == SHIFT
    assert day["shift_status"] == "on_shift"
    assert day["deployment_id"] == "dep_ex01"
    assert day["supervisor_name"] == "Farai Ncube"
    assert day["work_area_name"] == "North pit (block B)"
    assert day["assignment_confirmed_at"] == "2026-11-28T04:41:00Z"
    assert {t["key"]: t["done"] for t in day["tasks"]} == {
        "clock_in": True, "confirm_assignment": True, "start_checklist": True, "operate": True,
        "end_checklist": False, "clock_out": False,
        # #41: the supervisor's crew task and personal task (seed), not yet ticked.
        "task_tsk_north_ramp": False, "task_tsk_tinashe_grease": False,
    }  # fmt: skip
    assert day["progress"]["cycles_accepted"] == 230
    assert day["progress"]["camera_estimate_t"]["value"] == 552
    assert day["progress"]["measured_t"]["value"] == 520
    kinds = {a["kind"] for a in day["alerts"]}
    assert kinds and not any("cash" in k or "attendance" in k for k in kinds)
    assert all("EX 01" in a["title"] + a["body"] or "dep_ex01" in (a["link"] or "") for a in day["alerts"])


async def test_checklists_in_order_with_handover(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    end_items = [{"key": k, "ok": True} for k in ("machine_parked", "defects_reported", "area_left_safe")]

    no_handover = await client.post(
        "/api/v1/checklists", json={"kind": "end_of_shift", "shift_id": SHIFT, "items": end_items},
        headers={**tinashe.headers, **idem()},
    )  # fmt: skip
    done = await client.post(
        "/api/v1/checklists",
        json={"kind": "end_of_shift", "shift_id": SHIFT, "items": end_items, "handover_to_name": "Tafadzwa Chirwa"},
        headers={**tinashe.headers, **idem()},
    )
    start_again = await client.post(
        "/api/v1/checklists",
        json={
            "kind": "start_of_shift",
            "shift_id": SHIFT,
            "items": [{"key": k, "ok": True} for k in START_OF_SHIFT_ITEMS],
            "ppe_ok": True,
        },
        headers={**tinashe.headers, **idem()},
    )

    assert no_handover.json()["errors"] == [{"field": "handover_to_name", "message": "Required"}]
    assert done.status_code == 201
    assert done.json()["handover_to_name"] == "Tafadzwa Chirwa"
    assert start_again.status_code == 409


async def test_only_the_operator_confirms_the_assignment(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "farai", app="supervisor")

    own = await client.post(
        "/api/v1/deployments/dep_ex01/assignment-confirmation", headers={**tinashe.headers, **idem()}
    )
    other = await client.post(
        "/api/v1/deployments/dep_ex01/assignment-confirmation", headers={**farai.headers, **idem()}
    )

    assert own.json() == {
        "deployment_id": "dep_ex01", "confirmed_at": "2026-11-28T04:41:00Z", "confirmed_by_name": "Tinashe Dube",
    }  # fmt: skip
    assert other.status_code == 403


# --- closing the shift (SCP-11) ------------------------------------------------------------------------


async def test_close_check_lists_blockers_and_closing_needs_them_cleared(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")
    url = f"/api/v1/shifts/{SHIFT}/close-check"

    check = (await client.get(url, params={"section_id": "sec_north"}, headers=farai.headers)).json()
    refused = await client.post(
        f"/api/v1/shifts/{SHIFT}/close", json={"section_id": "sec_north", "handover_note": "All well"},
        headers={**farai.headers, **idem()},
    )  # fmt: skip
    await client.post(
        "/api/v1/deployments/dep_fl01/cancel", json={"reason": "Loader not needed"}, headers={**farai.headers, **idem()}
    )
    await client.put(
        f"/api/v1/shifts/{SHIFT}/attendance/usr_rumbi", json={"status": "present"}, headers={**farai.headers, **idem()}
    )
    closed = await client.post(
        f"/api/v1/shifts/{SHIFT}/close",
        json={"section_id": "sec_north", "handover_note": "EX 01 parked at base", "handover_to_name": "Night guard"},
        headers={**farai.headers, **idem()},
    )
    twice = await client.post(
        f"/api/v1/shifts/{SHIFT}/close", json={"section_id": "sec_north", "handover_note": "Again"},
        headers={**farai.headers, **idem()},
    )  # fmt: skip
    south = await client.get(url, params={"section_id": "sec_south"}, headers=farai.headers)

    assert {b["kind"] for b in check["blockers"]} == {"machine_not_returned", "attendance_unmarked"}
    assert "Rumbidzai Nyathi" in next(b for b in check["blockers"] if b["kind"] == "attendance_unmarked")["message"]
    assert {w["kind"] for w in check["warnings"]} == {"requests_open", "fuel_requests_open", "problems_open"}
    assert refused.status_code == 409
    assert "Not ready to close" in refused.json()["detail"]
    assert closed.status_code == 200
    assert closed.json()["closed_by_name"] == "Farai Ncube"
    assert closed.json()["handover_to_name"] == "Night guard"
    assert twice.status_code == 409
    assert south.status_code == 200  # ADD-37: a Site manager checks any section


# --- safety rules, section hazards and report feedback (ADD-12, ADD-13, ADD-14) ---------------------------


async def test_safety_rules_are_versioned_and_acknowledged(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    tatenda = await demo_sign_in(client, "manager")

    first = (await client.get("/api/v1/safety-rules", headers=tinashe.headers)).json()
    acked = await client.post(
        "/api/v1/safety-rules/acknowledge", json={"version": 1}, headers={**tinashe.headers, **idem()}
    )
    by_employee = await client.put(
        "/api/v1/safety-rules", json={"rules": ["Wear a hard hat"], "version": 1}, headers={**tinashe.headers, **idem()}
    )
    stale = await client.put(
        "/api/v1/safety-rules", json={"rules": ["Wear a hard hat"], "version": 0}, headers={**tatenda.headers, **idem()}
    )
    changed = await client.put(
        "/api/v1/safety-rules",
        json={"rules": [*first["rules"], "Report every near miss"], "version": 1},
        headers={**tatenda.headers, **idem()},
    )
    after = (await client.get("/api/v1/safety-rules", headers=tinashe.headers)).json()
    old_version = await client.post(
        "/api/v1/safety-rules/acknowledge", json={"version": 1}, headers={**tinashe.headers, **idem()}
    )

    assert first["version"] == 1
    assert len(first["rules"]) == 6
    assert first["acknowledged_version"] is None
    assert acked.json()["acknowledged_version"] == 1
    assert by_employee.status_code == 403
    assert stale.json()["code"] == "VERSION_CONFLICT"
    assert changed.json()["version"] == 2
    assert after["version"] == 2
    assert after["acknowledged_version"] == 1  # must confirm the new version again
    assert old_version.json()["code"] == "VERSION_CONFLICT"


async def test_a_hazard_reaches_the_section_crew_and_the_reporter_hears_back(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-13: a Safety stop shows on every crew member's Today. ADD-14: the reporter sees who saw it."""
    tinashe = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "farai", app="supervisor")
    sent = await client.post(
        "/api/v1/problem-reports",
        json=problem(kind="unsafe_condition", description="Loose rocks above the haul road"),
        headers={**farai.headers, **idem()},
    )
    report_id = sent.json()["id"]

    day = (await client.get("/api/v1/me/today", headers=tinashe.headers)).json()
    seen = await client.post(f"/api/v1/problem-reports/{report_id}/acknowledge", headers={**farai.headers, **idem()})
    by_employee = await client.post(
        f"/api/v1/problem-reports/{report_id}/acknowledge", headers={**tinashe.headers, **idem()}
    )

    hazard = next(a for a in day["alerts"] if a["id"] == f"hazard_{report_id}")
    assert hazard["title"] == "Unsafe condition in your section"
    assert hazard["severity"] == "warning"
    assert seen.json()["acknowledged_by_name"] == "Farai Ncube"
    assert by_employee.status_code == 403


async def test_the_reporter_is_told_when_their_safety_stop_is_seen_and_resolved(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "farai", app="supervisor")
    sent = await client.post(
        "/api/v1/problem-reports", json=problem(kind="safety_stop"), headers={**tinashe.headers, **idem()}
    )
    report_id = sent.json()["id"]

    await client.post(f"/api/v1/problem-reports/{report_id}/acknowledge", headers={**farai.headers, **idem()})
    await client.post(
        f"/api/v1/problem-reports/{report_id}/resolve",
        json={"note": "Area cleared"},
        headers={**farai.headers, **idem()},
    )
    mine = (await client.get("/api/v1/problem-reports", headers=tinashe.headers)).json()["items"]
    day = (await client.get("/api/v1/me/today", headers=tinashe.headers)).json()

    report = next(r for r in mine if r["id"] == report_id)
    assert report["acknowledged_by_name"] == "Farai Ncube"
    assert report["resolution_note"] == "Area cleared"
    assert {"problem_seen", "problem_resolved"} <= {a["kind"] for a in day["alerts"]}
