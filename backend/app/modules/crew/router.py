"""Crew list (#24), crew tasks (#41) and the checklist view (ADD-18)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.modules.crew import service
from app.modules.crew.schemas import (
    AssignCrewRequest,
    ChecklistRow,
    ConfirmCrewListRequest,
    CreateCrewTaskRequest,
    CrewList,
    CrewTaskOut,
)
from app.modules.field.schemas import CrewAssignmentOut

router = APIRouter(tags=["crew"])

CrewReader = Annotated[AuthUser, Depends(require_permission("attendance.view"))]
CrewManager = Annotated[AuthUser, Depends(require_permission("attendance.mark"))]
Worker = Annotated[AuthUser, Depends(require_permission("checklist.self"))]
TaskReader = Annotated[AuthUser, Depends(require_permission("task.assign", "attendance.view", "checklist.self"))]
TaskGiver = Annotated[AuthUser, Depends(require_permission("task.assign"))]
SectionQuery = Annotated[str, Query(min_length=1)]


@router.get("/shifts/{shift_id}/crew", response_model=CrewList, summary="The section's crew list (#24)")
async def crew_list(shift_id: str, section_id: SectionQuery, user: CrewReader, session: SessionDep) -> CrewList:
    return await service.crew_list(session, user, shift_id, section_id)


@router.put("/shifts/{shift_id}/crew/{employee_id}", response_model=CrewList, summary="Give a worker a machine or job")
async def assign(
    shift_id: str, employee_id: str, body: AssignCrewRequest, request: Request, user: CrewManager,
    session: SessionDep, clock: ClockDep, idem: IdempotencyDep,
) -> CrewList:  # fmt: skip
    result = await service.assign(session, user, shift_id, employee_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/shifts/{shift_id}/crew/confirm", response_model=CrewList, summary="Confirm the crew list")
async def confirm_list(
    shift_id: str, body: ConfirmCrewListRequest, request: Request, user: CrewManager, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> CrewList:  # fmt: skip
    result = await service.confirm_list(session, user, shift_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/shifts/{shift_id}/crew/me/confirm", response_model=CrewAssignmentOut, summary="Confirm my machine or job"
)
async def confirm_mine(
    shift_id: str, request: Request, user: Worker, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> CrewAssignmentOut:
    result = await service.confirm_mine(session, user, shift_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/shifts/{shift_id}/tasks", response_model=list[CrewTaskOut], summary="Crew tasks (#41)")
async def list_tasks(
    shift_id: str, user: TaskReader, session: SessionDep, clock: ClockDep, section_id: str | None = None
) -> list[CrewTaskOut]:
    return await service.list_tasks(session, user, shift_id, section_id, now=clock.now())


@router.post(
    "/shifts/{shift_id}/tasks", response_model=CrewTaskOut, status_code=status.HTTP_201_CREATED, summary="Give a task"
)
async def create_task(
    shift_id: str, body: CreateCrewTaskRequest, request: Request, user: TaskGiver, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> CrewTaskOut:  # fmt: skip
    result = await service.create_task(session, user, shift_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.post("/tasks/{task_id}/done", response_model=CrewTaskOut, summary="Tick a task done")
async def complete_task(
    task_id: str, request: Request, user: Worker, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> CrewTaskOut:
    result = await service.complete_task(session, user, task_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/shifts/{shift_id}/checklists", response_model=list[ChecklistRow], summary="Crew checklists (ADD-18)")
async def checklists(
    shift_id: str, section_id: SectionQuery, user: CrewReader, session: SessionDep
) -> list[ChecklistRow]:
    return await service.checklists(session, user, shift_id, section_id)
