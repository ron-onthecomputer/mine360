"""Field work (mock: handlers/misc.ts and handlers/operations.ts)."""

from __future__ import annotations

import datetime as dt
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date, local_day_bounds, local_hhmm
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.money import Money, money
from app.core.pagination import PageParams, paginate, paginate_list
from app.core.scope import assert_section
from app.core.storage import LocalStorage, decode_photo
from app.modules.cameras.models import Camera
from app.modules.cash import service as cash
from app.modules.deployments.models import ACTIVE_STATUSES, Deployment, OutputMeasurement
from app.modules.deployments.schemas import EquipmentRef
from app.modules.deployments.service import can_see_deployment, estimates_for
from app.modules.equipment.models import Equipment
from app.modules.field.models import (
    AssignmentConfirmation,
    Checklist,
    DelayNote,
    Inspection,
    ProblemReport,
    ShiftClosure,
    ShiftRequest,
)
from app.modules.field.schemas import (
    END_OF_SHIFT_ITEMS,
    PRESTART_ITEMS,
    START_OF_SHIFT_ITEMS,
    AcceptHandoverRequest,
    AssignmentConfirmationOut,
    ChecklistItem,
    ChecklistOut,
    CloseShiftRequest,
    CreateChecklistRequest,
    CreateDelayNoteRequest,
    CreateInspectionRequest,
    CreateProblemReportRequest,
    CreateShiftRequestRequest,
    DayChecklists,
    DelayNoteOut,
    EscalateShiftRequestRequest,
    FieldReportReceipt,
    InspectionItemOut,
    InspectionOut,
    MyDay,
    ProblemLoss,
    ProblemReportOut,
    Progress,
    RecordProblemLossRequest,
    RequestChanges,
    RequestContent,
    ResolveProblemReportRequest,
    ShiftCloseCheck,
    ShiftCloseItem,
    ShiftClosureOut,
    ShiftRequestDecisionRequest,
    ShiftRequestOut,
    Task,
)
from app.modules.fuel.models import FuelRequest
from app.modules.identity.models import Section, User, UserSection
from app.modules.notifications.models import Notification
from app.modules.notifications.schemas import NotificationOut
from app.modules.notifications.service import notify
from app.modules.notifications.service import view as notification_view
from app.modules.planning.service import task_plan_for
from app.modules.platform.flags import EMPLOYEE_SELF_CLOCK, flag_enabled
from app.modules.shifts.models import AttendanceRecord, ClockEvent, Shift, ShiftSectionHours
from app.modules.shifts.schemas import PersonRef
from app.modules.shifts.service import current_shift
from app.modules.site.models import Geofence

# ADD-39: the budget category of a crew request's money.
REQUEST_BUDGET_CATEGORY = {
    "food": "food", "ppe": "ppe", "tools": "parts", "equipment": "parts", "assistance": "other", "other": "other",
}  # fmt: skip

# INV-24: a report that reaches the server this much later than it happened is flagged as late.
LATE_AFTER = timedelta(minutes=15)
UrlFor = Callable[[str], str]


@dataclass(frozen=True)
class Created[T]:
    """A command result and whether it created something (201) or found an earlier copy (200)."""

    value: T
    created: bool


async def _first_section(session: AsyncSession, user_id: str) -> str | None:
    return await session.scalar(
        select(UserSection.section_id).where(UserSection.user_id == user_id).order_by(UserSection.section_id).limit(1)
    )


async def _active_deployment_of(session: AsyncSession, user: AuthUser) -> Deployment | None:
    return (
        await session.execute(
            select(Deployment)
            .where(
                Deployment.site_id == user.site_id,
                Deployment.operator_id == user.id,
                Deployment.status.in_(ACTIVE_STATUSES),
            )
            .order_by(Deployment.planned_start_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


# --- problem reports (INV-22, SCP-13) -------------------------------------------------------------

# ADD-03: kinds about the machine the reporter is operating, unless they name another.
OWN_MACHINE_KINDS = ("safety_stop", "breakdown")
PROBLEM_TITLES = {
    "safety_stop": "SAFETY STOP by {name}{code}",
    "breakdown": "Breakdown reported by {name}{code}",
    "unsafe_condition": "Unsafe condition reported by {name}",
    "problem": "Problem reported by {name}",
}


async def report_problem(
    session: AsyncSession,
    user: AuthUser,
    body: CreateProblemReportRequest,
    storage: LocalStorage,
    *,
    now: datetime,
    app: str | None,
) -> Created[FieldReportReceipt]:
    # client_id makes a resend safe even if the outbox lost its idempotency key.
    existing = (
        await session.execute(
            select(ProblemReport).where(
                ProblemReport.reported_by_id == user.id, ProblemReport.client_id == body.client_id
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return Created(
            FieldReportReceipt(id=existing.id, client_id=existing.client_id, received_at=existing.received_at), False
        )

    kind = body.kind or "problem"
    machine: Equipment | None = None
    if body.equipment_id:
        machine = await session.get(Equipment, body.equipment_id)
        if machine is None or machine.site_id != user.site_id:
            raise Problem(
                "VALIDATION_ERROR", "Choose one of the site's machines.", [("equipment_id", "Unknown machine")]
            )
    photo_key = None
    if body.photo:
        data, extension = decode_photo(body.photo)
        photo_key = storage.save(data, extension)
    # The reporter's machine today, when they did not name one (a Safety stop or breakdown from the cab).
    own = await _active_deployment_of(session, user)
    equipment_id = machine.id if machine else (own.primary_equipment_id if own and kind in OWN_MACHINE_KINDS else None)
    code = machine.code if machine else (own.primary_equipment_code if own and kind in OWN_MACHINE_KINDS else None)
    section_id = (machine.section_id if machine else None) or (own.section_id if own else None)
    section_id = section_id or await _first_section(session, user.id)

    report = ProblemReport(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, client_id=body.client_id, kind=kind,
        reported_by_id=user.id, reported_by_name=user.name, equipment_id=equipment_id, section_id=section_id,
        description=body.description, occurred_at=body.occurred_at, received_at=now,
        late=now - body.occurred_at > LATE_AFTER, lat=body.lat, lon=body.lon, photo_key=photo_key, status="open",
    )  # fmt: skip
    session.add(report)
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id,
        kind="problem_report" if kind == "problem" else kind,
        title=PROBLEM_TITLES[kind].format(name=user.name, code=f" ({code})" if code else ""),
        body=body.description[:140],
        # SCP-13: a Safety stop is always critical, for the section supervisor and management.
        severity="critical" if kind == "safety_stop" else "warning",
        link="/shift/problem-reports", section_id=section_id, now=now,
    )  # fmt: skip
    record_audit(
        session, at=now, action=f"problem_report.{kind}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="problem_report", target_id=report.id,
    )  # fmt: skip
    await session.flush()
    return Created(FieldReportReceipt(id=report.id, client_id=report.client_id, received_at=now), True)


async def add_delay_note(
    session: AsyncSession, user: AuthUser, body: CreateDelayNoteRequest, *, now: datetime, app: str | None
) -> Created[FieldReportReceipt]:
    deployment = await session.get(Deployment, body.deployment_id)
    if deployment is None or deployment.site_id != user.site_id or not can_see_deployment(user, deployment):
        raise Problem(
            "VALIDATION_ERROR", "Choose one of your deployments.", [("deployment_id", "Not one of your deployments")]
        )
    existing = (
        await session.execute(
            select(DelayNote).where(DelayNote.reported_by_id == user.id, DelayNote.client_id == body.client_id)
        )
    ).scalar_one_or_none()
    if existing is not None:
        return Created(
            FieldReportReceipt(id=existing.id, client_id=existing.client_id, received_at=existing.received_at), False
        )
    note = DelayNote(
        id=new_id(), tenant_id=user.tenant_id, client_id=body.client_id, deployment_id=deployment.id,
        reason=body.reason, reported_by_id=user.id, reported_by_name=user.name, occurred_at=body.occurred_at,
        received_at=now, late=now - body.occurred_at > LATE_AFTER,
    )  # fmt: skip
    session.add(note)
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="delay_note", severity="info",
        title=f"Delay note for {deployment.primary_equipment_code} by {user.name}", body=body.reason[:140],
        link=f"/deployments/{deployment.id}", section_id=deployment.section_id, now=now,
    )  # fmt: skip
    record_audit(
        session, at=now, action="delay_note.create", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="deployment", target_id=deployment.id,
    )  # fmt: skip
    await session.flush()
    return Created(FieldReportReceipt(id=note.id, client_id=note.client_id, received_at=now), True)


async def list_delay_notes(
    session: AsyncSession, user: AuthUser, params: PageParams, *, deployment_id: str | None, section_id: str | None
) -> tuple[list[DelayNoteOut], str | None]:
    """ADD-04: what held each machine up; supervisors see their sections, employees their own notes."""
    statement = (
        select(DelayNote)
        .join(Deployment, Deployment.id == DelayNote.deployment_id)
        .where(Deployment.site_id == user.site_id)
    )
    if user.role == "employee":
        statement = statement.where(DelayNote.reported_by_id == user.id)
    elif not user.site_wide:
        statement = statement.where(Deployment.section_id.in_(user.section_ids))
    if deployment_id is not None:
        statement = statement.where(DelayNote.deployment_id == deployment_id)
    if section_id is not None:
        statement = statement.where(Deployment.section_id == section_id)
    rows, cursor = await paginate(session, statement, sort=DelayNote.occurred_at, id_column=DelayNote.id, params=params)
    ids = {r.deployment_id for r in rows}
    deployments = {d.id: d for d in (await session.execute(select(Deployment).where(Deployment.id.in_(ids)))).scalars()}
    items = [
        DelayNoteOut(
            id=r.id, deployment_id=r.deployment_id,
            equipment_code=deployments[r.deployment_id].primary_equipment_code,
            section_id=deployments[r.deployment_id].section_id, reason=r.reason,
            reported_by_name=r.reported_by_name, occurred_at=r.occurred_at, received_at=r.received_at, late=r.late,
        )
        for r in rows
    ]  # fmt: skip
    return items, cursor


async def _equipment_codes(session: AsyncSession, ids: Sequence[str | None]) -> dict[str, str]:
    wanted = [i for i in ids if i]
    if not wanted:
        return {}
    return {
        eid: code
        for eid, code in await session.execute(select(Equipment.id, Equipment.code).where(Equipment.id.in_(wanted)))
    }


def problem_view(row: ProblemReport, codes: dict[str, str], url_for: UrlFor) -> ProblemReportOut:
    return ProblemReportOut(
        id=row.id, client_id=row.client_id, kind=row.kind, description=row.description,
        reported_by_name=row.reported_by_name, section_id=row.section_id,
        equipment_code=codes.get(row.equipment_id) if row.equipment_id else None, occurred_at=row.occurred_at,
        received_at=row.received_at, lat=row.lat, lon=row.lon, has_photo=row.photo_key is not None,
        photo_url=url_for(row.photo_key) if row.photo_key else None, status=row.status,
        acknowledged_by_name=row.acknowledged_by_name, acknowledged_at=row.acknowledged_at,
        resolved_by_name=row.resolved_by_name, resolved_at=row.resolved_at,
        resolution_note=row.resolution_note, loss=ProblemLoss.model_validate(row.loss) if row.loss else None,
        duration_min=_duration_min(row),
    )  # fmt: skip


def _duration_min(row: ProblemReport) -> int | None:
    """ADD-77: whole minutes from when it happened to when it was resolved; null while open."""
    if row.resolved_at is None:
        return None
    return max(0, int((row.resolved_at - row.occurred_at).total_seconds() // 60))


async def list_problem_reports(
    session: AsyncSession,
    user: AuthUser,
    params: PageParams,
    url_for: UrlFor,
    *,
    section_id: str | None,
    status: str | None,
) -> tuple[list[ProblemReportOut], str | None]:
    statement = select(ProblemReport).where(ProblemReport.site_id == user.site_id)
    if user.role == "employee":
        statement = statement.where(ProblemReport.reported_by_id == user.id)
    elif not user.site_wide:
        statement = statement.where(ProblemReport.section_id.in_(user.section_ids))
    if section_id is not None:
        statement = statement.where(ProblemReport.section_id == section_id)
    if status is not None:
        statement = statement.where(ProblemReport.status == status)
    rows, cursor = await paginate(
        session, statement, sort=ProblemReport.occurred_at, id_column=ProblemReport.id, params=params
    )
    codes = await _equipment_codes(session, [r.equipment_id for r in rows])
    return [problem_view(r, codes, url_for) for r in rows], cursor


async def acknowledge_problem_report(
    session: AsyncSession, user: AuthUser, report_id: str, url_for: UrlFor, *, now: datetime, app: str | None
) -> ProblemReportOut:
    """ADD-14: "Seen — on my way". Once; the reporter is told who saw it."""
    row = (
        await session.execute(
            select(ProblemReport)
            .where(ProblemReport.id == report_id, ProblemReport.site_id == user.site_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        raise not_found("Problem report")
    if row.section_id:
        assert_section(user, row.section_id)
    if row.acknowledged_at is None:
        row.acknowledged_by_name = user.name
        row.acknowledged_at = now
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="problem_seen", severity="info",
            title=f"{user.name} saw your report", body=row.description[:140], link="/report-problem",
            recipient_user_id=row.reported_by_id, now=now,
        )  # fmt: skip
        record_audit(
            session, at=now, action="problem_report.acknowledge", tenant_id=user.tenant_id, actor_id=user.id,
            actor_name=user.name, app=app, target_type="problem_report", target_id=row.id,
        )  # fmt: skip
        await session.flush()
    return problem_view(row, await _equipment_codes(session, [row.equipment_id]), url_for)


async def record_problem_loss(
    session: AsyncSession, user: AuthUser, report_id: str, body: RecordProblemLossRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> ProblemReportOut:  # fmt: skip
    """ADD-77: the recorded cause, what it affected, who owns the fix and by when. Recording again
    replaces it; the server fills in nothing (causes and owners are never guessed)."""
    row = (
        await session.execute(
            select(ProblemReport)
            .where(ProblemReport.id == report_id, ProblemReport.site_id == user.site_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        raise not_found("Problem report")
    if row.section_id:
        assert_section(user, row.section_id)
    owner = await session.get(User, body.owner_id)
    if owner is None or owner.site_id != user.site_id or owner.deleted_at is not None:
        raise Problem("VALIDATION_ERROR", "No such person.", [("owner_id", "No such person")])
    if body.expected_resolution_at < row.occurred_at:
        raise Problem(
            "VALIDATION_ERROR",
            "Cannot be resolved before it happened.",
            [("expected_resolution_at", "Cannot be before the problem")],
        )
    before = row.loss
    row.loss = {
        "cause": body.cause, "affected": body.affected, "owner": {"id": owner.id, "name": owner.name},
        "corrective_action": body.corrective_action,
        "expected_resolution_at": body.expected_resolution_at.isoformat(), "recorded_by_name": user.name,
        "recorded_at": now.isoformat(),
    }  # fmt: skip
    record_audit(
        session, at=now, action="problem_report.loss", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="problem_report", target_id=row.id, before=before, after=row.loss,
    )  # fmt: skip
    await session.flush()
    return problem_view(row, await _equipment_codes(session, [row.equipment_id]), url_for)


async def resolve_problem_report(
    session: AsyncSession, user: AuthUser, report_id: str, body: ResolveProblemReportRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> ProblemReportOut:  # fmt: skip
    row = (
        await session.execute(
            select(ProblemReport)
            .where(ProblemReport.id == report_id, ProblemReport.site_id == user.site_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        raise not_found("Problem report")
    if row.section_id:
        assert_section(user, row.section_id)
    if row.status == "resolved":
        raise Problem("SEQUENCE_VIOLATION", f"Already resolved by {row.resolved_by_name or 'someone'}.")
    row.status = "resolved"
    row.acknowledged_by_name = row.acknowledged_by_name or user.name
    row.acknowledged_at = row.acknowledged_at or now
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="problem_resolved", severity="info",
        title=f"{user.name} resolved your report", body=body.note[:140], link="/report-problem",
        recipient_user_id=row.reported_by_id, now=now,
    )  # fmt: skip
    row.resolved_by_name = user.name
    row.resolved_at = now
    row.resolution_note = body.note
    record_audit(
        session, at=now, action="problem_report.resolve", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="problem_report", target_id=row.id, after={"note": body.note},
    )  # fmt: skip
    await session.flush()
    return problem_view(row, await _equipment_codes(session, [row.equipment_id]), url_for)


# --- shift requests (SCP-09) ---------------------------------------------------------------------


def _value(row: ShiftRequest) -> Money | None:
    if row.estimated_amount is None or row.estimated_currency is None:
        return None
    return money(row.estimated_amount, row.estimated_currency)


def request_view(row: ShiftRequest, user: AuthUser, url_for: UrlFor) -> ShiftRequestOut:
    return ShiftRequestOut(
        id=row.id, section_id=row.section_id, shift_id=row.shift_id, kind=row.kind,
        for_employee=PersonRef(id=row.for_employee_id, name=row.for_employee_name or "")
        if row.for_employee_id
        else None,
        note=row.note, has_photo=row.photo_key is not None,
        photo_url=url_for(row.photo_key) if row.photo_key else None, state=row.state, estimated_value=_value(row),
        original=RequestContent.model_validate(row.original) if row.original else None,
        adjusted_by_name=row.adjusted_by_name, adjusted_at=row.adjusted_at,
        adjustment_reason=row.adjustment_reason, escalated_by_name=row.escalated_by_name,
        escalated_at=row.escalated_at, rejected_stage=row.rejected_stage, cash_request_id=row.cash_request_id,
        requested_by_name=row.requested_by_name, requested_at=row.requested_at, mine=row.requested_by_id == user.id,
        decided_by_name=row.decided_by_name, decided_at=row.decided_at, decision_note=row.decision_note,
    )  # fmt: skip


async def list_shift_requests(
    session: AsyncSession,
    user: AuthUser,
    params: PageParams,
    url_for: UrlFor,
    *,
    section_id: str | None,
    state: str | None,
) -> tuple[list[ShiftRequestOut], str | None]:
    statement = select(ShiftRequest).where(ShiftRequest.site_id == user.site_id)
    if user.role == "employee":
        statement = statement.where(
            or_(ShiftRequest.requested_by_id == user.id, ShiftRequest.for_employee_id == user.id)
        )
    elif not user.site_wide:
        statement = statement.where(ShiftRequest.section_id.in_(user.section_ids))
    if section_id is not None:
        statement = statement.where(ShiftRequest.section_id == section_id)
    if state is not None:
        statement = statement.where(ShiftRequest.state == state)
    rows, cursor = await paginate(
        session, statement, sort=ShiftRequest.requested_at, id_column=ShiftRequest.id, params=params
    )
    return [request_view(r, user, url_for) for r in rows], cursor


async def create_shift_request(
    session: AsyncSession,
    user: AuthUser,
    body: CreateShiftRequestRequest,
    storage: LocalStorage,
    url_for: UrlFor,
    *,
    now: datetime,
    app: str | None,
) -> ShiftRequestOut:
    assert_section(user, body.section_id)
    for_id: str | None = None
    for_name: str | None = None
    if user.role == "employee":
        # Employees request for themselves (the server ignores for_employee_id from them).
        for_id, for_name = user.id, user.name
    elif body.for_employee_id:
        worker = await session.get(User, body.for_employee_id)
        in_section = await session.scalar(
            select(UserSection.user_id).where(
                UserSection.user_id == body.for_employee_id, UserSection.section_id == body.section_id
            )
        )
        if worker is None or worker.role != "employee" or in_section is None:
            raise Problem(
                "VALIDATION_ERROR",
                "Choose someone from this section's crew.",
                [("for_employee_id", "Not in this section's crew")],
            )
        for_id, for_name = worker.id, worker.name
    _check_value(body.estimated_value, "estimated_value.amount")
    photo_key = None
    if body.photo:
        data, extension = decode_photo(body.photo)
        photo_key = storage.save(data, extension)
    current = await current_shift(session, user.site_id, now)
    shift_id = current.id if current else None
    row = ShiftRequest(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, section_id=body.section_id, shift_id=shift_id,
        kind=body.kind, for_employee_id=for_id, for_employee_name=for_name, note=body.note, photo_key=photo_key,
        # ADD-37: an employee's request waits for the Site manager ("open"); a manager's own request is
        # already with management ("escalated") and another manager decides it (as INV-21).
        state="open" if user.role == "employee" else "escalated",
        requested_by_id=user.id, requested_by_name=user.name, requested_at=now,
        estimated_amount=body.estimated_value.value if body.estimated_value else None,
        estimated_currency=body.estimated_value.currency if body.estimated_value else None,
        escalated_by_name=None if user.role == "employee" else user.name,
        escalated_at=None if user.role == "employee" else now,
    )  # fmt: skip
    session.add(row)
    what = "PPE" if body.kind == "ppe" else body.kind
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="shift_request", severity="info",
        title=f"{user.name} requests {what}", body=body.note[:140], link="/shift/requests",
        section_id=body.section_id, now=now,
    )  # fmt: skip
    record_audit(
        session, at=now, action="shift_request.create", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="shift_request", target_id=row.id,
    )  # fmt: skip
    await session.flush()
    return request_view(row, user, url_for)


def _check_value(value: Money | None, field: str) -> None:
    if value is not None and value.value <= 0:
        raise Problem("VALIDATION_ERROR", "The value must be more than zero.", [(field, "Must be more than zero")])


async def _locked_request(session: AsyncSession, user: AuthUser, request_id: str) -> ShiftRequest:
    row = (
        await session.execute(
            select(ShiftRequest)
            .where(ShiftRequest.id == request_id, ShiftRequest.site_id == user.site_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        raise not_found("Request")
    assert_section(user, row.section_id)
    return row


def _apply_changes(row: ShiftRequest, user: AuthUser, changes: RequestChanges, reason: str, now: datetime) -> None:
    """The first version is kept beside the adjusted one, so the PM sees both (ADD-11)."""
    if row.original is None:
        first = RequestContent.model_validate({"kind": row.kind, "note": row.note, "estimated_value": _value(row)})
        row.original = first.model_dump(mode="json")
    row.kind = changes.kind
    row.note = changes.note
    row.estimated_amount = changes.estimated_value.value if changes.estimated_value else None
    row.estimated_currency = changes.estimated_value.currency if changes.estimated_value else None
    row.adjusted_by_name = user.name
    row.adjusted_at = now
    row.adjustment_reason = reason


async def escalate_shift_request(
    session: AsyncSession, user: AuthUser, request_id: str, body: EscalateShiftRequestRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> ShiftRequestOut:  # fmt: skip
    row = await _locked_request(session, user, request_id)
    if row.state != "open":
        raise Problem("SEQUENCE_VIOLATION", f"This request is already {row.state}.")
    if body.changes is not None:
        _check_value(body.changes.estimated_value, "changes.estimated_value.amount")
        reason = (body.reason or "").strip()
        if not reason:
            raise Problem("VALIDATION_ERROR", "Say why you changed it.", [("reason", "A reason is required")])
        _apply_changes(row, user, body.changes, reason, now)
    row.state = "escalated"
    row.escalated_by_name = user.name
    row.escalated_at = now
    adjusted = " (adjusted)" if row.original else ""
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="shift_request_escalated", severity="info",
        title=f"{user.name} escalated a request{adjusted}", body=row.note[:140],
        link="/shift/requests", recipient_role="site_manager", now=now,
    )  # fmt: skip
    record_audit(
        session, at=now, action="shift_request.escalate", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="shift_request", target_id=row.id,
        after={"adjusted": row.original is not None},
    )  # fmt: skip
    await session.flush()
    return request_view(row, user, url_for)


def _assert_may_decide(user: AuthUser, row: ShiftRequest, decision: str) -> bool:
    """True for a management decision. ADD-37: whoever holds request.decide (the Site manager) decides
    directly. A role a site still gives request.escalate only rejects before escalating, or hands over
    what was approved (ADD-11)."""
    # As INV-21: nobody decides their own request.
    if row.requested_by_id == user.id:
        raise Problem("FORBIDDEN", "You cannot decide your own request. Another manager decides it.")
    manager = "request.decide" in user.permissions
    if not manager and decision == "approved":
        raise Problem("FORBIDDEN", "Escalate the request: a manager approves it.")
    if row.state in ("rejected", "fulfilled"):
        raise Problem("SEQUENCE_VIOLATION", f"This request is already {row.state}.")
    if decision == "fulfilled":
        if row.state != "approved":
            raise Problem("SEQUENCE_VIOLATION", "Only an approved request can be marked delivered.")
    elif row.state == "approved":
        raise Problem("SEQUENCE_VIOLATION", "This request is already approved.")
    elif not manager and row.state != "open":
        raise Problem("SEQUENCE_VIOLATION", "This request is with the Site manager.")
    return manager


async def decide_shift_request(
    session: AsyncSession, user: AuthUser, request_id: str, body: ShiftRequestDecisionRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> ShiftRequestOut:  # fmt: skip
    row = await _locked_request(session, user, request_id)
    manager = _assert_may_decide(user, row, body.decision)
    note = (body.note or "").strip() or None
    if body.decision == "rejected" and note is None:
        raise Problem("VALIDATION_ERROR", "Say why the request is rejected.", [("note", "A reason is required")])
    row.state = body.decision
    row.decided_by_name = user.name
    row.decided_at = now
    row.decision_note = note
    if body.decision == "rejected":
        row.rejected_stage = "management" if manager else "supervisor"
    value = _value(row)
    if body.decision == "approved" and value is not None:
        # ADD-39: the money goes through the budget like any cash request: approved at once within the
        # weekly budget, otherwise it waits for the Boss. The cashier still releases it (INV-17).
        cash_row = await cash.open_request(
            session, user, section_id=row.section_id, requested_by_id=row.requested_by_id,
            requested_by_name=row.requested_by_name, requested_at=row.requested_at,
            purpose=f"Crew request: {row.note}", value=value, category=REQUEST_BUDGET_CATEGORY.get(row.kind, "other"),
            now=now, app=app,
        )  # fmt: skip
        row.cash_request_id = cash_row.id
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="shift_request_decided", severity="info",
        title=f"Your request was {'delivered' if body.decision == 'fulfilled' else body.decision}",
        body=note or row.note[:140], link="/shift/requests", recipient_user_id=row.requested_by_id, now=now,
    )  # fmt: skip
    record_audit(
        session, at=now, action=f"shift_request.{body.decision}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="shift_request", target_id=row.id, after={"note": note},
    )  # fmt: skip
    await session.flush()
    return request_view(row, user, url_for)


# --- inspections (CQ-34) -------------------------------------------------------------------------


def inspection_view(row: Inspection) -> InspectionOut:
    return InspectionOut(
        id=row.id, equipment=EquipmentRef(id=row.equipment_id, code=row.equipment_code), section_id=row.section_id,
        inspected_by_name=row.inspected_by_name, inspected_at=row.inspected_at,
        items=[InspectionItemOut.model_validate(i) for i in row.items], result=row.result,
        defects_note=row.defects_note,
    )  # fmt: skip


async def list_inspections(
    session: AsyncSession, user: AuthUser, params: PageParams, *, section_id: str | None,
    inspected_from: datetime | None, inspected_to: datetime | None,
) -> tuple[list[InspectionOut], str | None]:  # fmt: skip
    statement = select(Inspection).where(Inspection.site_id == user.site_id)
    if not user.site_wide:
        statement = statement.where(Inspection.section_id.in_(user.section_ids))
    if section_id is not None:
        statement = statement.where(Inspection.section_id == section_id)
    if inspected_from is not None:
        statement = statement.where(Inspection.inspected_at >= inspected_from)
    if inspected_to is not None:
        statement = statement.where(Inspection.inspected_at < inspected_to)
    rows, cursor = await paginate(
        session, statement, sort=Inspection.inspected_at, id_column=Inspection.id, params=params
    )
    return [inspection_view(r) for r in rows], cursor


async def create_inspection(
    session: AsyncSession, user: AuthUser, body: CreateInspectionRequest, *, now: datetime, app: str | None
) -> InspectionOut:
    assert_section(user, body.section_id)
    machine = await session.get(Equipment, body.equipment_id)
    if machine is None or machine.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "Choose a machine.", [("equipment_id", "Unknown machine")])
    answered = {i.key for i in body.items}
    missing = [key for key in PRESTART_ITEMS if key not in answered]
    if missing:
        raise Problem(
            "VALIDATION_ERROR",
            "Answer every checklist item.",
            [(f"items.{key}", "Answer OK or defect") for key in missing],
        )
    defects = any(not i.ok for i in body.items)
    defects_note = (body.defects_note or "").strip() or None
    if defects and defects_note is None:
        raise Problem("VALIDATION_ERROR", "Describe the defects.", [("defects_note", "Describe the defects")])
    row = Inspection(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, equipment_id=machine.id,
        equipment_code=machine.code, section_id=body.section_id, inspected_by_name=user.name,
        inspected_at=body.inspected_at, items=[{"key": i.key, "ok": i.ok, "note": i.note} for i in body.items],
        result="defects" if defects else "pass", defects_note=defects_note,
    )  # fmt: skip
    session.add(row)
    if defects:
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="inspection_defects", severity="warning",
            title=f"{machine.code} failed its pre-start check", body=defects_note or "", link="/shift/inspections",
            section_id=body.section_id, now=now,
        )  # fmt: skip
    record_audit(
        session, at=now, action="inspection.record", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="equipment", target_id=machine.id, after={"result": row.result},
    )  # fmt: skip
    await session.flush()
    return inspection_view(row)


# --- employee checklists, assignment confirmation, my day (CQ-35, SCP-12) ---------------------------


def checklist_view(row: Checklist) -> ChecklistOut:
    return ChecklistOut(
        id=row.id, kind=row.kind, shift_id=row.shift_id, deployment_id=row.deployment_id,
        completed_at=row.completed_at, items=[ChecklistItem.model_validate(i) for i in row.items],
        ppe_ok=row.ppe_ok, ppe_missing=row.ppe_missing, handover_to_name=row.handover_to_name, note=row.note,
    )  # fmt: skip


async def _checklist(session: AsyncSession, user_id: str, shift_id: str, kind: str) -> Checklist | None:
    return (
        await session.execute(
            select(Checklist).where(
                Checklist.employee_id == user_id, Checklist.shift_id == shift_id, Checklist.kind == kind
            )
        )
    ).scalar_one_or_none()


async def complete_checklist(
    session: AsyncSession, user: AuthUser, body: CreateChecklistRequest, *, now: datetime, app: str | None
) -> ChecklistOut:
    shift = await session.get(Shift, body.shift_id)
    if shift is None or shift.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "There is no such shift.", [("shift_id", "Unknown shift")])
    keys = START_OF_SHIFT_ITEMS if body.kind == "start_of_shift" else END_OF_SHIFT_ITEMS
    answered = {i.key for i in body.items}
    missing = [key for key in keys if key not in answered]
    if missing:
        raise Problem(
            "VALIDATION_ERROR", "Answer every item.", [(f"items.{key}", "Answer yes or no") for key in missing]
        )
    if body.kind == "start_of_shift" and body.ppe_ok is None:
        raise Problem("VALIDATION_ERROR", "Say if your PPE is available.", [("ppe_ok", "Required")])
    handover = (body.handover_to_name or "").strip() or None
    if body.kind == "end_of_shift" and handover is None:
        raise Problem("VALIDATION_ERROR", "Name who you handed over to.", [("handover_to_name", "Required")])
    if await _checklist(session, user.id, shift.id, body.kind) is not None:
        raise Problem("SEQUENCE_VIOLATION", "You already completed this checklist for today.")
    if body.kind == "end_of_shift" and await _checklist(session, user.id, shift.id, "start_of_shift") is None:
        raise Problem("SEQUENCE_VIOLATION", "Complete the start-of-shift checklist first.")
    ppe_missing = (body.ppe_missing or "").strip() or None
    row = Checklist(
        id=new_id(), kind=body.kind, shift_id=shift.id, deployment_id=body.deployment_id, employee_id=user.id,
        completed_at=now, items=[i.model_dump() for i in body.items], ppe_ok=body.ppe_ok, ppe_missing=ppe_missing,
        handover_to_name=handover, note=(body.note or "").strip() or None,
    )  # fmt: skip
    session.add(row)
    failed = sum(1 for i in body.items if not i.ok)
    if body.ppe_ok is False or failed > 0:
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="checklist_concern", severity="warning",
            title=f"{user.name}: {'PPE missing' if body.ppe_ok is False else f'{failed} safety item(s) answered No'}",
            body=ppe_missing or "See the checklist.", link="/shift/attendance",
            section_id=await _first_section(session, user.id), now=now,
        )  # fmt: skip
    record_audit(
        session, at=now, action=f"checklist.{body.kind}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="checklist", target_id=row.id,
    )  # fmt: skip
    await session.flush()
    return checklist_view(row)


async def confirm_assignment(
    session: AsyncSession, user: AuthUser, deployment_id: str, *, now: datetime, app: str | None
) -> AssignmentConfirmationOut:
    deployment = await session.get(Deployment, deployment_id)
    if deployment is None or deployment.site_id != user.site_id or not can_see_deployment(user, deployment):
        raise not_found("Deployment")
    if deployment.operator_id != user.id:
        raise Problem("FORBIDDEN", "Only the assigned operator confirms this assignment.")
    if deployment.status == "cancelled":
        raise Problem("SEQUENCE_VIOLATION", "This assignment was cancelled.")
    confirmation = await session.get(AssignmentConfirmation, deployment.id)
    if confirmation is None:
        confirmation = AssignmentConfirmation(
            deployment_id=deployment.id, confirmed_at=now, confirmed_by_name=user.name
        )
        session.add(confirmation)
        record_audit(
            session, at=now, action="assignment.confirm", tenant_id=user.tenant_id, actor_id=user.id,
            actor_name=user.name, app=app, target_type="deployment", target_id=deployment.id,
        )  # fmt: skip
        await session.flush()
    return AssignmentConfirmationOut(
        deployment_id=deployment.id,
        confirmed_at=confirmation.confirmed_at,
        confirmed_by_name=confirmation.confirmed_by_name,
    )


async def my_day(session: AsyncSession, user: AuthUser, now: datetime) -> MyDay:
    """The employee Today screen (docs/role-scope.md §3.1). Never finances or other people's records."""
    day = local_date(now)
    start, end = local_day_bounds(day)
    shift = await current_shift(session, user.site_id, now)
    mine = (
        (
            await session.execute(
                select(Deployment)
                .where(
                    Deployment.site_id == user.site_id,
                    Deployment.operator_id == user.id,
                    Deployment.planned_start_at >= start,
                    Deployment.planned_start_at < end,
                )
                .order_by(Deployment.planned_start_at)
            )
        )
        .scalars()
        .all()
    )
    deployment = next((d for d in mine if d.status in ACTIVE_STATUSES), None) or next(
        (d for d in mine if d.status != "cancelled"), None
    )
    clocks = (
        (
            await session.execute(
                select(ClockEvent)
                .where(ClockEvent.employee_id == user.id, ClockEvent.occurred_at >= start, ClockEvent.occurred_at < end)
                .order_by(ClockEvent.occurred_at)
            )
        )
        .scalars()
        .all()
    )
    last = clocks[-1] if clocks else None
    if shift is None:
        status = "no_shift"
    elif last is None:
        status = "not_clocked_in"
    else:
        status = "on_shift" if last.kind == "in" else "clocked_out"

    section_id = deployment.section_id if deployment else await _first_section(session, user.id)
    section = await session.get(Section, section_id) if section_id else None
    supervisor = await session.get(User, section.supervisor_id) if section and section.supervisor_id else None
    # CQ-39: the work area chosen at release; else the section's work-area geofence.
    work_area = deployment.work_area_name if deployment and deployment.work_area_name else None
    if work_area is None and section is not None:
        geofence_name = await session.scalar(
            select(Geofence.name).where(
                Geofence.site_id == user.site_id, Geofence.kind == "work_area", Geofence.name.startswith(section.name)
            )
        )
        work_area = geofence_name or section.name

    # #24: a worker without a release gets their machine or job from the crew list; #41: supervisor tasks.
    from app.modules.crew import service as crew  # local: crew builds on this module

    crew_assignment = await crew.my_assignment(session, shift.id, user.id) if shift and not deployment else None
    crew_tasks = await crew.tasks_for_worker(session, shift.id, user.id) if shift else []
    hours = await session.get(ShiftSectionHours, (shift.id, section_id)) if shift and section_id else None

    start_list = await _checklist(session, user.id, shift.id, "start_of_shift") if shift else None
    end_list = await _checklist(session, user.id, shift.id, "end_of_shift") if shift else None
    confirmation = await session.get(AssignmentConfirmation, deployment.id) if deployment else None

    # ADD-40: unless self clock-in is switched on, the Site manager clocks the worker in and out.
    self_clock = await flag_enabled(session, EMPLOYEE_SELF_CLOCK, user.tenant_id)
    tasks = [
        Task(
            key="clock_in", label="Clock in for the shift" if self_clock else "Get clocked in by your manager",
            done=any(c.kind == "in" for c in clocks),
        )
    ]  # fmt: skip
    if deployment:
        tasks.append(
            Task(
                key="confirm_assignment",
                label=f"Confirm your assignment: {deployment.primary_equipment_code}",
                done=confirmation is not None,
            )
        )
    elif crew_assignment is not None:
        what = " · ".join(
            x
            for x in (crew_assignment.equipment.code if crew_assignment.equipment else None, crew_assignment.task)
            if x
        )
        tasks.append(
            Task(
                key="confirm_assignment", label=f"Confirm your assignment: {what}",
                done=crew_assignment.confirmed_at is not None,
            )
        )  # fmt: skip
    tasks.append(
        Task(
            key="start_checklist",
            label="Complete the safety checklist and confirm your PPE",
            done=start_list is not None,
        )
    )
    if deployment:
        tasks.append(
            Task(
                key="operate",
                label=f"Operate {deployment.primary_equipment_code} in {work_area or 'your work area'}",
                done=deployment.status in ("finished", "returned"),
            )
        )
    tasks += [
        Task(
            key=f"task_{t.id}", label=crew.task_label(t), done=t.done_at is not None, id=t.id,
            assigned_by_name=t.created_by_name, done_at=t.done_at, done_by_name=t.done_by_name,
        )
        for t in crew_tasks
    ]  # fmt: skip
    tasks.append(Task(key="end_checklist", label="End-of-shift checklist and handover", done=end_list is not None))
    tasks.append(
        Task(
            key="clock_out", label="Clock out" if self_clock else "Get clocked out by your manager",
            done=last is not None and last.kind == "out",
        )
    )  # fmt: skip

    progress = None
    if deployment is not None:
        has_camera = await session.scalar(
            select(Camera.id).where(
                Camera.site_id == user.site_id,
                Camera.purpose == "scoop_count",
                Camera.assigned_equipment_code == deployment.primary_equipment_code,
            )
        )
        if has_camera:
            e = await estimates_for(session, deployment, now)
            progress = Progress(
                equipment_code=deployment.primary_equipment_code, cycles_accepted=e.scoops.accepted,
                cycles_expected=e.scoops.expected, camera_estimate_t=e.output.camera_estimate_t,
                expected_t=e.output.expected_t, measured_t=e.output.measured_t,
            )  # fmt: skip

    # What was addressed to me (my report was seen or resolved, my request decided) comes first.
    alerts: list[NotificationOut] = []
    personal = [
        notification_view(n)
        for n in (
            await session.execute(
                select(Notification)
                .where(
                    Notification.recipient_user_id == user.id,
                    Notification.created_at >= start,
                    Notification.created_at < end,
                )
                .order_by(Notification.created_at.desc())
                .limit(5)
            )
        ).scalars()
    ]
    if deployment is not None:
        code = deployment.primary_equipment_code
        # Only alerts about my machine or my deployment; never finances or attendance.
        rows = (
            await session.execute(
                select(Notification)
                .where(
                    Notification.site_id == user.site_id,
                    Notification.created_at >= start,
                    Notification.created_at < end,
                    ~Notification.kind.contains("cash"),
                    ~Notification.kind.contains("attendance"),
                    or_(
                        Notification.title.contains(code),
                        Notification.body.contains(code),
                        Notification.link.contains(deployment.id),
                    ),
                )
                .order_by(Notification.created_at.desc())
                .limit(5)
            )
        ).scalars()
        alerts = [notification_view(n) for n in rows]
    alerts = [*personal, *(a for a in alerts if a.id not in {p.id for p in personal})]

    # ADD-13: open Safety stops and unsafe conditions in my section reach the whole section's crew.
    if section_id is not None:
        hazards = (
            await session.execute(
                select(ProblemReport)
                .where(
                    ProblemReport.site_id == user.site_id,
                    ProblemReport.section_id == section_id,
                    ProblemReport.kind.in_(("safety_stop", "unsafe_condition")),
                    ProblemReport.status == "open",
                    ProblemReport.received_at >= start,
                    ProblemReport.received_at < end,
                )
                .order_by(ProblemReport.received_at.desc())
                .limit(5)
            )
        ).scalars()
        section_alerts = [
            NotificationOut(
                id=f"hazard_{p.id}", kind=p.kind,
                title=f"{'SAFETY STOP' if p.kind == 'safety_stop' else 'Unsafe condition'} in your section",
                body=p.description[:140], severity="critical" if p.kind == "safety_stop" else "warning",
                link=None, created_at=p.received_at, acked_at=None,
            )
            for p in hazards
        ]  # fmt: skip
        alerts = [*section_alerts, *[a for a in alerts if a.kind not in ("safety_stop", "unsafe_condition")]]

    return MyDay(
        date=day, shift_id=shift.id if shift else None, shift_status=status,
        shift_start_at=deployment.planned_start_at if deployment else shift.starts_at if shift else None,
        shift_finish_at=deployment.planned_finish_at if deployment else shift.ends_at if shift else None,
        deployment_id=deployment.id if deployment else None,
        supervisor_name=supervisor.name if supervisor else None, work_area_name=work_area,
        assignment_confirmed_at=confirmation.confirmed_at if confirmation else None, tasks=tasks,
        checklists=DayChecklists(
            start_of_shift=checklist_view(start_list) if start_list else None,
            end_of_shift=checklist_view(end_list) if end_list else None,
        ),
        progress=progress, alerts=alerts, crew_assignment=crew_assignment,
        shift_started_at=hours.started_at if hours else None, self_clock=self_clock,
        task_plan=await task_plan_for(session, deployment.id) if deployment else None,
    )  # fmt: skip


# --- closing a section's shift (CQ-37, SCP-11) ---------------------------------------------------


async def close_check(session: AsyncSession, user: AuthUser, shift_id: str, section_id: str) -> ShiftCloseCheck:
    assert_section(user, section_id)
    return await _close_state(session, user, shift_id, section_id)


async def _close_state(session: AsyncSession, user: AuthUser, shift_id: str, section_id: str) -> ShiftCloseCheck:
    shift = await session.get(Shift, shift_id)
    if shift is None or shift.site_id != user.site_id:
        raise not_found("Shift")
    blockers: list[ShiftCloseItem] = []
    warnings: list[ShiftCloseItem] = []
    deployments = (
        (
            await session.execute(
                select(Deployment)
                .where(Deployment.shift_id == shift_id, Deployment.section_id == section_id)
                .order_by(Deployment.planned_start_at)
            )
        )
        .scalars()
        .all()
    )
    for d in deployments:
        if d.status in ACTIVE_STATUSES:
            blockers.append(
                ShiftCloseItem(
                    kind="machine_not_returned",
                    message=f"{d.primary_equipment_code} is not back at base ({d.status})",
                    link=f"/deployments/{d.id}",
                )
            )
        elif d.status == "returned":
            measurement = await session.get(OutputMeasurement, d.id)
            if measurement is not None and measurement.status == "not_yet_available":
                warnings.append(
                    ShiftCloseItem(
                        kind="measurement_pending",
                        message=f"{d.primary_equipment_code}: measurement still to come",
                        link=f"/deployments/{d.id}",
                    )
                )
    unmarked = (
        (
            await session.execute(
                select(User.name)
                .where(
                    User.role == "employee",
                    User.deleted_at.is_(None),
                    exists().where(and_(UserSection.user_id == User.id, UserSection.section_id == section_id)),
                    ~exists().where(
                        and_(AttendanceRecord.shift_id == shift_id, AttendanceRecord.employee_id == User.id)
                    ),
                )
                .order_by(User.name)
            )
        )
        .scalars()
        .all()
    )
    if unmarked:
        people = "person" if len(unmarked) == 1 else "people"
        blockers.append(
            ShiftCloseItem(
                kind="attendance_unmarked",
                message=f"Attendance not marked for {len(unmarked)} {people}: {', '.join(unmarked)}",
                link="/shift/attendance",
            )
        )

    async def count(model: type[ShiftRequest] | type[FuelRequest] | type[ProblemReport], *conditions: object) -> int:
        return int(await session.scalar(select(func.count()).select_from(model).where(*conditions)) or 0)  # type: ignore[arg-type]

    open_requests = await count(
        ShiftRequest, ShiftRequest.section_id == section_id, ShiftRequest.state.in_(("open", "escalated"))
    )
    if open_requests:
        warnings.append(
            ShiftCloseItem(
                kind="requests_open", message=f"{open_requests} crew request(s) still open", link="/shift/requests"
            )
        )
    open_fuel = await count(
        FuelRequest, FuelRequest.section_id == section_id, FuelRequest.state.in_(("requested", "approved"))
    )
    if open_fuel:
        warnings.append(
            ShiftCloseItem(
                kind="fuel_requests_open",
                message=f"{open_fuel} fuel request(s) not yet received",
                link="/fuel/requests",
            )
        )
    open_problems = await count(ProblemReport, ProblemReport.section_id == section_id, ProblemReport.status == "open")
    if open_problems:
        warnings.append(
            ShiftCloseItem(
                kind="problems_open",
                message=f"{open_problems} problem report(s) still open",
                link="/shift/problem-reports",
            )
        )
    closure = await session.get(ShiftClosure, (shift_id, section_id))
    hours = await session.get(ShiftSectionHours, (shift_id, section_id))
    return ShiftCloseCheck(
        shift_id=shift_id, section_id=section_id, blockers=blockers, warnings=warnings,
        closed_at=closure.closed_at if closure else None, closed_by_name=closure.closed_by_name if closure else None,
        handover_note=closure.handover_note if closure else None,
        handover_to_name=closure.handover_to_name if closure else None,
        started_at=hours.started_at if hours else None, ended_at=hours.ended_at if hours else None,
        handover_to_id=closure.handover_to_id if closure else None,
        handover_accepted_at=closure.accepted_at if closure else None,
        handover_accepted_by_name=closure.accepted_by_name if closure else None,
    )  # fmt: skip


async def close_shift(
    session: AsyncSession, user: AuthUser, shift_id: str, body: CloseShiftRequest, *, now: datetime, app: str | None
) -> ShiftCloseCheck:
    check = await close_check(session, user, shift_id, body.section_id)
    if check.closed_at is not None:
        raise Problem("SEQUENCE_VIOLATION", f"This shift was already closed by {check.closed_by_name}.")
    if check.blockers:
        raise Problem("SEQUENCE_VIOLATION", f"Not ready to close: {'; '.join(b.message for b in check.blockers)}.")
    handover_to = (body.handover_to_name or "").strip() or None
    # ADD-20: a named person takes over (a Site manager or a boss of this site, ADD-37) and accepts.
    taker: User | None = None
    if body.handover_to_id:
        taker = await session.get(User, body.handover_to_id)
        if (
            taker is None or taker.site_id != user.site_id or taker.deleted_at is not None or not taker.active
            or taker.role not in HANDOVER_ROLES
        ):  # fmt: skip
            raise Problem("VALIDATION_ERROR", "Choose who takes over.", [("handover_to_id", "Choose a manager")])
        if taker.id == user.id:
            raise Problem("VALIDATION_ERROR", "Hand over to someone else.", [("handover_to_id", "Not yourself")])
        handover_to = taker.name
    # #40: when the section's shift actually ended (default now).
    ended_at = body.ended_at or now
    if ended_at > now + timedelta(minutes=5):
        raise Problem("VALIDATION_ERROR", "That time is in the future.", [("ended_at", "Cannot be in the future")])
    hours = await session.get(ShiftSectionHours, (shift_id, body.section_id), with_for_update=True)
    if hours is not None and hours.started_at is not None and ended_at < hours.started_at:
        raise Problem(
            "SEQUENCE_VIOLATION",
            f"The shift started at {local_hhmm(hours.started_at)}; it cannot end before that.",
            [("ended_at", f"Not before the {local_hhmm(hours.started_at)} start")],
        )
    if hours is None:
        hours = ShiftSectionHours(shift_id=shift_id, section_id=body.section_id)
        session.add(hours)
    hours.ended_at = ended_at
    hours.ended_by_name = user.name
    session.add(
        ShiftClosure(
            shift_id=shift_id, section_id=body.section_id, closed_at=now, closed_by_name=user.name,
            handover_note=body.handover_note, handover_to_name=handover_to,
            handover_to_id=taker.id if taker else None,
        )
    )  # fmt: skip
    section = await session.get(Section, body.section_id)
    if taker is not None:
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="handover_waiting", severity="warning",
            title=f"{user.name} handed over {section.name if section else body.section_id} to you",
            body=body.handover_note[:140], link="/", recipient_user_id=taker.id, now=now,
        )  # fmt: skip
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="shift_closed", severity="info",
        title=f"{section.name if section else body.section_id} shift closed by {user.name}",
        body=body.handover_note[:140], link="/project-control", section_id=body.section_id, now=now,
    )  # fmt: skip
    record_audit(
        session, at=now, action="shift.close", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="shift", target_id=shift_id, after={"section_id": body.section_id},
    )  # fmt: skip
    await session.flush()
    return await close_check(session, user, shift_id, body.section_id)


HANDOVER_ROLES = ("site_manager", "boss")


async def accept_handover(
    session: AsyncSession, user: AuthUser, shift_id: str, body: AcceptHandoverRequest, *, now: datetime,
    app: str | None,
) -> ShiftCloseCheck:  # fmt: skip
    """ADD-20: the named person accepts the handover; without a name, any Site manager does (ADD-37).
    The person who closed the shift never accepts their own handover."""
    shift = await session.get(Shift, shift_id)
    if shift is None or shift.site_id != user.site_id:
        raise not_found("Shift")
    closure = await session.get(ShiftClosure, (shift_id, body.section_id), with_for_update=True)
    if closure is None:
        raise Problem("SEQUENCE_VIOLATION", "This shift has not been closed yet.")
    if closure.accepted_at is not None:
        raise Problem("SEQUENCE_VIOLATION", f"{closure.accepted_by_name} already accepted this handover.")
    if closure.handover_to_id is not None:
        if closure.handover_to_id != user.id:
            raise Problem("FORBIDDEN", f"Only {closure.handover_to_name} accepts this handover.")
    else:
        if user.role != "site_manager":
            raise Problem("FORBIDDEN", "A Site manager accepts this handover.")
        assert_section(user, body.section_id)
        if closure.closed_by_name == user.name:
            raise Problem("FORBIDDEN", "Someone else accepts your handover.")
    closure.accepted_at = now
    closure.accepted_by_name = user.name
    section = await session.get(Section, body.section_id)
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="handover_accepted", severity="info",
        title=f"{user.name} accepted the {section.name if section else body.section_id} handover",
        body=closure.handover_note[:140], link="/project-control#closures", section_id=body.section_id, now=now,
    )  # fmt: skip
    record_audit(
        session, at=now, action="shift.handover.accept", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="shift", target_id=shift_id,
        after={"section_id": body.section_id},
    )  # fmt: skip
    await session.flush()
    # The person taking over may come from another section: no section check on the answer.
    return await _close_state(session, user, shift_id, body.section_id)


async def list_closures(
    session: AsyncSession, user: AuthUser, params: PageParams, *, date_from: dt.date | None,
    date_to: dt.date | None, for_me: bool, pending: bool,
) -> tuple[list[ShiftClosureOut], str | None]:  # fmt: skip
    """ADD-20: closed section shifts with their hours and handover, newest first."""
    statement = (
        select(ShiftClosure, Shift, ShiftSectionHours)
        .join(Shift, Shift.id == ShiftClosure.shift_id)
        .outerjoin(
            ShiftSectionHours,
            and_(
                ShiftSectionHours.shift_id == ShiftClosure.shift_id,
                ShiftSectionHours.section_id == ShiftClosure.section_id,
            ),
        )
        .where(Shift.site_id == user.site_id)
    )
    if not user.site_wide:
        statement = statement.where(
            or_(ShiftClosure.section_id.in_(user.section_ids), ShiftClosure.handover_to_id == user.id)
        )
    if for_me:
        statement = statement.where(ShiftClosure.handover_to_id == user.id)
    if pending:
        statement = statement.where(ShiftClosure.accepted_at.is_(None))
    if date_from is not None:
        statement = statement.where(Shift.date >= date_from)
    if date_to is not None:
        statement = statement.where(Shift.date < date_to)
    rows = (await session.execute(statement.order_by(ShiftClosure.closed_at.desc()))).all()
    items = [
        ShiftClosureOut(
            shift_id=c.shift_id, shift_date=s.date, shift_kind=s.kind, section_id=c.section_id,
            started_at=h.started_at if h else None, ended_at=h.ended_at if h else None, closed_at=c.closed_at,
            closed_by_name=c.closed_by_name, handover_note=c.handover_note, handover_to_id=c.handover_to_id,
            handover_to_name=c.handover_to_name, handover_accepted_at=c.accepted_at,
            handover_accepted_by_name=c.accepted_by_name, for_me=c.handover_to_id == user.id,
        )
        for c, s, h in rows
    ]  # fmt: skip
    return paginate_list(items, params)
