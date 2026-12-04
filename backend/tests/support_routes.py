"""Test-only routes that exercise the core (idempotency, permissions, scope, validation, paging)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.core.audit import AuditLog, record_audit
from app.core.auth import AuthUser, CurrentUser, require_permission
from app.core.deps import ClockDep, SessionDep
from app.core.errors import Problem
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep, paginate
from app.core.scope import assert_section
from app.core.types import UtcDateTime

router = APIRouter(prefix="/api/v1/_test", tags=["test-only"])


class NoteIn(BaseModel):
    text: str
    fail: bool = False


class NoteOut(BaseModel):
    id: int
    text: str


@router.post("/notes", status_code=status.HTTP_201_CREATED, response_model=NoteOut)
async def create_note(
    body: NoteIn, user: CurrentUser, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> NoteOut:
    if body.fail:
        raise Problem("VALIDATION_ERROR", "Rejected on purpose.", [("text", "Not acceptable")])
    entry = record_audit(
        session,
        at=clock.now(),
        action="test.note",
        tenant_id=user.tenant_id,
        actor_id=user.id,
        after={"text": body.text},
    )
    await session.flush()
    return await idem.commit(session, NoteOut(id=entry.id, text=body.text))


class Measurement(BaseModel):
    quantity: float = Field(gt=0)


class NestedIn(BaseModel):
    measurement: Measurement
    support_equipment_ids: list[Annotated[str, Field(min_length=1)]]


@router.post("/nested", status_code=status.HTTP_200_OK)
async def nested(body: NestedIn, session: SessionDep, idem: IdempotencyDep) -> dict[str, bool]:
    return await idem.commit(session, {"ok": True})


@router.get("/close-shift")
async def close_shift(user: Annotated[AuthUser, Depends(require_permission("shift.close"))]) -> dict[str, str]:
    return {"by": user.name}


@router.get("/sections/{section_id}")
async def section(section_id: str, user: CurrentUser) -> dict[str, str]:
    assert_section(user, section_id)
    return {"section_id": section_id}


@router.get("/boom")
async def boom() -> None:
    raise RuntimeError("secret internal detail")


class AuditRow(BaseModel):
    id: int
    action: str
    at: UtcDateTime


@router.get("/audit", response_model=Page[AuditRow])
async def audit(
    session: SessionDep, params: PageParamsDep, user: CurrentUser, action: str | None = None
) -> Page[AuditRow]:
    statement = select(AuditLog).where(AuditLog.tenant_id == user.tenant_id)
    if action:
        statement = statement.where(AuditLog.action == action)
    rows, cursor = await paginate(session, statement, sort=AuditLog.at, id_column=AuditLog.id, params=params)
    return Page[AuditRow](
        items=[AuditRow(id=r.id, action=r.action, at=r.at) for r in rows],
        next_cursor=cursor,
        limit_applied=params.limit,
    )
