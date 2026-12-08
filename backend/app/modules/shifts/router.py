"""Shifts, attendance and clock events."""

from __future__ import annotations

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.core.types import UtcDateTime
from app.modules.shifts import service
from app.modules.shifts.schemas import (
    AttendanceOut,
    ClockEventBatchOut,
    ClockEventOut,
    CreateClockEventBatchRequest,
    CreateClockEventRequest,
    CreateShiftRequest,
    OnDutyRow,
    SetShiftTargetsRequest,
    ShiftOut,
    StartShiftRequest,
    UpdateAttendanceRequest,
)

router = APIRouter(tags=["shifts"])

ShiftReader = Annotated[AuthUser, Depends(require_permission("shift.view", "attendance.mark"))]
ShiftPlanner = Annotated[AuthUser, Depends(require_permission("shift.plan"))]
TargetSetter = Annotated[AuthUser, Depends(require_permission("shift.target"))]
ShiftRunner = Annotated[AuthUser, Depends(require_permission("shift.close"))]
AttendanceReader = Annotated[AuthUser, Depends(require_permission("attendance.view"))]
AttendanceMarker = Annotated[AuthUser, Depends(require_permission("attendance.mark"))]
# ADD-40: a worker's own clock-in (flag employee_self_clock) or a Site manager clocking a worker in.
Clocker = Annotated[AuthUser, Depends(require_permission("clock.self", "attendance.mark"))]
ClockReader = Annotated[AuthUser, Depends(require_permission("clock.self", "attendance.view"))]


@router.get("/shifts", response_model=Page[ShiftOut], summary="Shifts, newest first")
async def list_shifts(
    user: ShiftReader,
    session: SessionDep,
    params: PageParamsDep,
    date_from: Annotated[dt.date | None, Query(alias="from")] = None,
    date_to: Annotated[dt.date | None, Query(alias="to", description="Exclusive")] = None,
) -> Page[ShiftOut]:
    items, cursor = await service.list_shifts(session, user, params, date_from=date_from, date_to=date_to)
    return Page[ShiftOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post("/shifts", response_model=ShiftOut, status_code=status.HTTP_201_CREATED, summary="Plan a shift")
async def create_shift(
    body: CreateShiftRequest,
    request: Request,
    user: ShiftPlanner,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> ShiftOut:
    result = await service.create_shift(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/shifts/{shift_id}", response_model=ShiftOut, summary="One shift")
async def get_shift(shift_id: str, user: ShiftReader, session: SessionDep) -> ShiftOut:
    return await service.shift_out(session, await service.find_shift(session, user, shift_id))


@router.put("/shifts/{shift_id}/targets", response_model=ShiftOut, summary="Set the shift's targets (PM)")
async def set_targets(
    shift_id: str,
    body: SetShiftTargetsRequest,
    request: Request,
    user: TargetSetter,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> ShiftOut:
    result = await service.set_targets(session, user, shift_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/shifts/{shift_id}/start", response_model=ShiftOut, summary="Record the section's actual start (#40)")
async def start_shift(
    shift_id: str, body: StartShiftRequest, request: Request, user: ShiftRunner, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> ShiftOut:  # fmt: skip
    result = await service.start_section(session, user, shift_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/shifts/{shift_id}/on-duty", response_model=list[OnDutyRow], summary="Who is on duty (ADD-16)")
async def on_duty(shift_id: str, user: AttendanceReader, session: SessionDep, clock: ClockDep) -> list[OnDutyRow]:
    return await service.on_duty(session, user, shift_id, now=clock.now())


@router.get("/shifts/{shift_id}/attendance", response_model=Page[AttendanceOut], summary="Crew attendance")
async def list_attendance(
    shift_id: str, user: AttendanceReader, session: SessionDep, params: PageParamsDep
) -> Page[AttendanceOut]:
    items, cursor = await service.list_attendance(session, user, shift_id, params)
    return Page[AttendanceOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.put("/shifts/{shift_id}/attendance/{employee_id}", response_model=AttendanceOut, summary="Mark attendance")
async def mark_attendance(
    shift_id: str,
    employee_id: str,
    body: UpdateAttendanceRequest,
    request: Request,
    user: AttendanceMarker,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> AttendanceOut:
    result = await service.mark_attendance(
        session, user, shift_id, employee_id, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post(
    "/clock-events", response_model=ClockEventOut, status_code=status.HTTP_201_CREATED, summary="Clock in or out"
)
async def create_clock_event(
    body: CreateClockEventRequest,
    request: Request,
    user: Clocker,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> ClockEventOut:
    result = await service.create_clock_event(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/clock-events/batch",
    response_model=ClockEventBatchOut,
    status_code=status.HTTP_201_CREATED,
    summary="Clock several workers in or out (Mark all present, ADD-41)",
)
async def create_clock_events(
    body: CreateClockEventBatchRequest,
    request: Request,
    user: AttendanceMarker,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> ClockEventBatchOut:
    result = await service.create_clock_events(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/clock-events", response_model=Page[ClockEventOut], summary="Clock events, newest first")
async def list_clock_events(
    user: ClockReader,
    session: SessionDep,
    params: PageParamsDep,
    employee_id: str | None = None,
    occurred_from: Annotated[UtcDateTime | None, Query(alias="from")] = None,
    occurred_to: Annotated[UtcDateTime | None, Query(alias="to")] = None,
) -> Page[ClockEventOut]:
    items, cursor = await service.list_clock_events(
        session, user, params, employee_id=employee_id, occurred_from=occurred_from, occurred_to=occurred_to
    )
    return Page[ClockEventOut](items=items, next_cursor=cursor, limit_applied=params.limit)
