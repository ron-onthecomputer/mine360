"""Field work endpoints."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, Response, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep, StorageDep, UrlForDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.core.types import UtcDateTime
from app.modules.field import service
from app.modules.field.schemas import (
    AcceptHandoverRequest,
    AssignmentConfirmationOut,
    ChecklistOut,
    CloseShiftRequest,
    CreateChecklistRequest,
    CreateDelayNoteRequest,
    CreateInspectionRequest,
    CreateProblemReportRequest,
    CreateShiftRequestRequest,
    DelayNoteOut,
    EscalateShiftRequestRequest,
    FieldReportReceipt,
    InspectionOut,
    MyDay,
    ProblemReportOut,
    RecordProblemLossRequest,
    ResolveProblemReportRequest,
    ShiftCloseCheck,
    ShiftClosureOut,
    ShiftRequestDecisionRequest,
    ShiftRequestOut,
    ShiftRequestState,
)

router = APIRouter(tags=["field"])

Reporter = Annotated[AuthUser, Depends(require_permission("field_report.create"))]
ReportReader = Annotated[AuthUser, Depends(require_permission("field_report.create", "overview.view"))]
Resolver = Annotated[AuthUser, Depends(require_permission("problem.resolve"))]
RequestReader = Annotated[AuthUser, Depends(require_permission("request.create", "request.escalate", "request.decide"))]
RequestCreator = Annotated[AuthUser, Depends(require_permission("request.create"))]
RequestEscalator = Annotated[AuthUser, Depends(require_permission("request.escalate"))]
RequestDecider = Annotated[AuthUser, Depends(require_permission("request.escalate", "request.decide"))]
DeploymentViewer = Annotated[AuthUser, Depends(require_permission("deployment.view"))]
Inspector = Annotated[AuthUser, Depends(require_permission("inspection.record"))]
DayReader = Annotated[AuthUser, Depends(require_permission("checklist.self", "clock.self"))]
SelfChecklist = Annotated[AuthUser, Depends(require_permission("checklist.self"))]
ShiftViewer = Annotated[AuthUser, Depends(require_permission("shift.view"))]
ShiftCloser = Annotated[AuthUser, Depends(require_permission("shift.close"))]
Created = status.HTTP_201_CREATED


# --- offline-capable reports (INV-22) --------------------------------------------------------------


@router.post(
    "/problem-reports",
    response_model=FieldReportReceipt,
    status_code=Created,
    summary="Report a problem (offline outbox; a resend with the same client_id answers 200)",
)
async def report_problem(
    body: CreateProblemReportRequest, request: Request, response: Response, user: Reporter, session: SessionDep,
    clock: ClockDep, storage: StorageDep, idem: IdempotencyDep,
) -> FieldReportReceipt:  # fmt: skip
    result = await service.report_problem(session, user, body, storage, now=clock.now(), app=client_app(request))
    if not result.created:
        response.status_code = status.HTTP_200_OK
    return await idem.commit(session, result.value, status_code=response.status_code or Created)


@router.post(
    "/delay-notes",
    response_model=FieldReportReceipt,
    status_code=Created,
    summary="Explain a delay (offline outbox; a resend with the same client_id answers 200)",
)
async def add_delay_note(
    body: CreateDelayNoteRequest, request: Request, response: Response, user: Reporter, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> FieldReportReceipt:  # fmt: skip
    result = await service.add_delay_note(session, user, body, now=clock.now(), app=client_app(request))
    if not result.created:
        response.status_code = status.HTTP_200_OK
    return await idem.commit(session, result.value, status_code=response.status_code or Created)


@router.get("/delay-notes", response_model=Page[DelayNoteOut], summary="Delay notes, newest first")
async def list_delay_notes(
    user: ReportReader,
    session: SessionDep,
    params: PageParamsDep,
    deployment_id: str | None = None,
    section_id: str | None = None,
) -> Page[DelayNoteOut]:
    items, cursor = await service.list_delay_notes(
        session, user, params, deployment_id=deployment_id, section_id=section_id
    )
    return Page[DelayNoteOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/problem-reports", response_model=Page[ProblemReportOut], summary="Problem reports, newest first")
async def list_problem_reports(
    user: ReportReader,
    session: SessionDep,
    params: PageParamsDep,
    url_for: UrlForDep,
    section_id: str | None = None,
    status: Literal["open", "resolved"] | None = None,
) -> Page[ProblemReportOut]:
    items, cursor = await service.list_problem_reports(
        session, user, params, url_for, section_id=section_id, status=status
    )
    return Page[ProblemReportOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post("/problem-reports/{report_id}/acknowledge", response_model=ProblemReportOut, summary="Seen (ADD-14)")
async def acknowledge_problem_report(
    report_id: str, request: Request, user: Resolver, session: SessionDep, clock: ClockDep, url_for: UrlForDep,
    idem: IdempotencyDep,
) -> ProblemReportOut:  # fmt: skip
    result = await service.acknowledge_problem_report(
        session, user, report_id, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post("/problem-reports/{report_id}/loss", response_model=ProblemReportOut, summary="Cause, owner and fix")
async def record_problem_loss(
    report_id: str, body: RecordProblemLossRequest, request: Request, user: Resolver, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> ProblemReportOut:  # fmt: skip
    result = await service.record_problem_loss(
        session, user, report_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post("/problem-reports/{report_id}/resolve", response_model=ProblemReportOut, summary="Resolve a report")
async def resolve_problem_report(
    report_id: str, body: ResolveProblemReportRequest, request: Request, user: Resolver, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> ProblemReportOut:  # fmt: skip
    result = await service.resolve_problem_report(
        session, user, report_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


# --- shift requests (SCP-09) -----------------------------------------------------------------------


@router.get("/shift-requests", response_model=Page[ShiftRequestOut], summary="Crew requests, newest first")
async def list_shift_requests(
    user: RequestReader,
    session: SessionDep,
    params: PageParamsDep,
    url_for: UrlForDep,
    section_id: str | None = None,
    state: ShiftRequestState | None = None,
) -> Page[ShiftRequestOut]:
    items, cursor = await service.list_shift_requests(
        session, user, params, url_for, section_id=section_id, state=state
    )
    return Page[ShiftRequestOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/shift-requests", response_model=ShiftRequestOut, status_code=Created, summary="Request food, PPE, tools…"
)
async def create_shift_request(
    body: CreateShiftRequestRequest, request: Request, user: RequestCreator, session: SessionDep, clock: ClockDep,
    storage: StorageDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> ShiftRequestOut:  # fmt: skip
    result = await service.create_shift_request(
        session, user, body, storage, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post(
    "/shift-requests/{request_id}/escalate", response_model=ShiftRequestOut, summary="Pass to the PM (may adjust)"
)
async def escalate_shift_request(
    request_id: str, body: EscalateShiftRequestRequest, request: Request, user: RequestEscalator,
    session: SessionDep, clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> ShiftRequestOut:  # fmt: skip
    result = await service.escalate_shift_request(
        session, user, request_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post("/shift-requests/{request_id}/decision", response_model=ShiftRequestOut, summary="Decide (not your own)")
async def decide_shift_request(
    request_id: str, body: ShiftRequestDecisionRequest, request: Request, user: RequestDecider, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> ShiftRequestOut:  # fmt: skip
    result = await service.decide_shift_request(
        session, user, request_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


# --- inspections -----------------------------------------------------------------------------------


@router.get("/inspections", response_model=Page[InspectionOut], summary="Pre-start inspections, newest first")
async def list_inspections(
    user: DeploymentViewer,
    session: SessionDep,
    params: PageParamsDep,
    section_id: str | None = None,
    inspected_from: Annotated[UtcDateTime | None, Query(alias="from")] = None,
    inspected_to: Annotated[UtcDateTime | None, Query(alias="to")] = None,
) -> Page[InspectionOut]:
    items, cursor = await service.list_inspections(
        session, user, params, section_id=section_id, inspected_from=inspected_from, inspected_to=inspected_to
    )
    return Page[InspectionOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post("/inspections", response_model=InspectionOut, status_code=Created, summary="Record a pre-start check")
async def create_inspection(
    body: CreateInspectionRequest, request: Request, user: Inspector, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> InspectionOut:  # fmt: skip
    result = await service.create_inspection(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


# --- employee: my day, checklists, assignment ------------------------------------------------------


@router.get("/me/today", response_model=MyDay, summary="My shift today (employee Today screen)")
async def my_day(user: DayReader, session: SessionDep, clock: ClockDep) -> MyDay:
    return await service.my_day(session, user, clock.now())


@router.post("/checklists", response_model=ChecklistOut, status_code=Created, summary="Complete a checklist")
async def complete_checklist(
    body: CreateChecklistRequest, request: Request, user: SelfChecklist, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> ChecklistOut:  # fmt: skip
    result = await service.complete_checklist(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/deployments/{deployment_id}/assignment-confirmation",
    response_model=AssignmentConfirmationOut,
    summary="Confirm my assignment",
)
async def confirm_assignment(
    deployment_id: str, request: Request, user: SelfChecklist, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> AssignmentConfirmationOut:  # fmt: skip
    result = await service.confirm_assignment(session, user, deployment_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


# --- shift close (SCP-11) --------------------------------------------------------------------------


@router.get("/shifts/{shift_id}/close-check", response_model=ShiftCloseCheck, summary="What blocks closing the shift")
async def close_check(
    shift_id: str, section_id: Annotated[str, Query(min_length=1)], user: ShiftViewer, session: SessionDep
) -> ShiftCloseCheck:
    return await service.close_check(session, user, shift_id, section_id)


@router.post("/shifts/{shift_id}/close", response_model=ShiftCloseCheck, summary="Close a section's shift")
async def close_shift(
    shift_id: str, body: CloseShiftRequest, request: Request, user: ShiftCloser, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> ShiftCloseCheck:  # fmt: skip
    result = await service.close_shift(session, user, shift_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/shifts/{shift_id}/handover/accept", response_model=ShiftCloseCheck, summary="Accept a handover (ADD-20)")
async def accept_handover(
    shift_id: str, body: AcceptHandoverRequest, request: Request, user: ShiftViewer, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> ShiftCloseCheck:  # fmt: skip
    result = await service.accept_handover(session, user, shift_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/shift-closures", response_model=Page[ShiftClosureOut], summary="Closed shifts and handovers (ADD-20)")
async def list_closures(
    user: ShiftViewer,
    session: SessionDep,
    params: PageParamsDep,
    date_from: Annotated[dt.date | None, Query(alias="from")] = None,
    date_to: Annotated[dt.date | None, Query(alias="to", description="Exclusive")] = None,
    for_me: bool = False,
    pending: bool = False,
) -> Page[ShiftClosureOut]:
    items, cursor = await service.list_closures(
        session, user, params, date_from=date_from, date_to=date_to, for_me=for_me, pending=pending
    )
    return Page[ShiftClosureOut](items=items, next_cursor=cursor, limit_applied=params.limit)
