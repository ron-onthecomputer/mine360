"""Rented machines (additions.md Phase 6, CONTRACT-PROPOSAL CQ-76)."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.hire import service
from app.modules.hire.schemas import (
    CreateHireAgreementRequest,
    CreateHireOvertimeTermsRequest,
    CreateHireTimeEntryRequest,
    EndHireAgreementRequest,
    HireAgreementDetail,
    HireAgreementSummary,
    RecordHireMoneyRequest,
)

router = APIRouter(tags=["hire"])

Reader = Annotated[AuthUser, Depends(require_permission("equipment.view"))]
Editor = Annotated[AuthUser, Depends(require_permission("equipment.register.edit"))]
CostRecorder = Annotated[AuthUser, Depends(require_permission("cost.record"))]


@router.get("/hire-agreements", response_model=Page[HireAgreementSummary], summary="Hire agreements (ADD-78)")
async def list_agreements(
    user: Reader, session: SessionDep, params: PageParamsDep, equipment_id: str | None = None
) -> Page[HireAgreementSummary]:
    items, cursor = await service.list_agreements(session, user, params, equipment_id=equipment_id)
    return Page[HireAgreementSummary](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/hire-agreements/{agreement_id}", response_model=HireAgreementDetail, summary="One hire agreement")
async def get_agreement(agreement_id: str, user: Reader, session: SessionDep) -> HireAgreementDetail:
    return await service.get_agreement(session, user, agreement_id)


@router.post(
    "/hire-agreements", response_model=HireAgreementDetail, status_code=status.HTTP_201_CREATED, summary="Record one"
)
async def create_agreement(
    body: CreateHireAgreementRequest, request: Request, user: Editor, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> HireAgreementDetail:  # fmt: skip
    result = await service.create_agreement(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.post(
    "/hire-agreements/{agreement_id}/time-entries",
    response_model=HireAgreementDetail,
    status_code=status.HTTP_201_CREATED,
    summary="A day's time on the machine",
)
async def record_time(
    agreement_id: str, body: CreateHireTimeEntryRequest, request: Request, user: Editor, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> HireAgreementDetail:  # fmt: skip
    result = await service.record_time(session, user, agreement_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.post(
    "/hire-agreements/{agreement_id}/time-entries/{entry_id}/verify",
    response_model=HireAgreementDetail,
    summary="Verify a day's time (a different person)",
)
async def verify_time(
    agreement_id: str, entry_id: str, request: Request, user: Editor, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> HireAgreementDetail:  # fmt: skip
    result = await service.verify_time(session, user, agreement_id, entry_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


async def _money(
    kind: Literal["invoice", "payment"], agreement_id: str, body: RecordHireMoneyRequest, request: Request,
    user: AuthUser, session: SessionDep, clock: ClockDep, idem: IdempotencyDep,
) -> HireAgreementDetail:  # fmt: skip
    result = await service.record_money(
        session, user, agreement_id, kind, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.post(
    "/hire-agreements/{agreement_id}/invoices",
    response_model=HireAgreementDetail,
    status_code=status.HTTP_201_CREATED,
    summary="A supplier invoice",
)
async def record_invoice(
    agreement_id: str, body: RecordHireMoneyRequest, request: Request, user: CostRecorder, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> HireAgreementDetail:  # fmt: skip
    return await _money("invoice", agreement_id, body, request, user, session, clock, idem)


@router.post(
    "/hire-agreements/{agreement_id}/payments",
    response_model=HireAgreementDetail,
    status_code=status.HTTP_201_CREATED,
    summary="A payment to the supplier",
)
async def record_payment(
    agreement_id: str, body: RecordHireMoneyRequest, request: Request, user: CostRecorder, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> HireAgreementDetail:  # fmt: skip
    return await _money("payment", agreement_id, body, request, user, session, clock, idem)


@router.post("/hire-agreements/{agreement_id}/end", response_model=HireAgreementDetail, summary="End the hire")
async def end_agreement(
    agreement_id: str, body: EndHireAgreementRequest, request: Request, user: Editor, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> HireAgreementDetail:  # fmt: skip
    result = await service.end_agreement(session, user, agreement_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/hire-agreements/{agreement_id}/overtime-terms", response_model=HireAgreementDetail,
    status_code=status.HTTP_201_CREATED, summary="Structured overtime terms from a date (additions.md §L)",
)  # fmt: skip
async def add_overtime_terms(
    agreement_id: str, body: CreateHireOvertimeTermsRequest, request: Request, user: Editor, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> HireAgreementDetail:  # fmt: skip
    result = await service.add_overtime_terms(
        session, user, agreement_id, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)
