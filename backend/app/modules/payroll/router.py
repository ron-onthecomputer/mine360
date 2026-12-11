"""Pay terms, pay runs and My pay (additions.md Phase 8, CONTRACT-PROPOSAL CQ-78)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request, status

from app.core.auth import AuthUser, CurrentUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.payroll import service
from app.modules.payroll.schemas import (
    CreatePayAdjustmentRequest,
    CreatePayPaymentRequest,
    CreatePayRunRequest,
    CreatePayTermsRequest,
    MyPayLine,
    PayRunOut,
    PayTermsOut,
)

router = APIRouter(tags=["payroll"])

Reader = Annotated[AuthUser, Depends(require_permission("pay.manage", "pay.approve", "pay.pay"))]
Payer = Annotated[AuthUser, Depends(require_permission("pay.manage", "pay.pay"))]
# Pay terms stay restricted to whoever prepares or approves pay (the cashier sees runs, not terms).
TermsReader = Annotated[AuthUser, Depends(require_permission("pay.manage", "pay.approve"))]
Manager = Annotated[AuthUser, Depends(require_permission("pay.manage"))]
Approver = Annotated[AuthUser, Depends(require_permission("pay.approve"))]


@router.get("/pay-terms", response_model=Page[PayTermsOut], summary="Pay terms (ADD-73), restricted")
async def list_terms(
    user: TermsReader, session: SessionDep, params: PageParamsDep, employee_id: str | None = None
) -> Page[PayTermsOut]:
    items, cursor = await service.list_terms(session, user, params, employee_id=employee_id)
    return Page[PayTermsOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post("/pay-terms", response_model=PayTermsOut, status_code=status.HTTP_201_CREATED, summary="New pay terms")
async def create_terms(
    body: CreatePayTermsRequest, request: Request, user: Manager, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> PayTermsOut:  # fmt: skip
    result = await service.create_terms(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/pay-runs", response_model=Page[PayRunOut], summary="Pay runs (ADD-74)")
async def list_runs(user: Reader, session: SessionDep, params: PageParamsDep) -> Page[PayRunOut]:
    items, cursor = await service.list_runs(session, user, params)
    return Page[PayRunOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/pay-runs/{run_id}", response_model=PayRunOut, summary="One pay run")
async def get_run(run_id: str, user: Reader, session: SessionDep) -> PayRunOut:
    return await service.get_run(session, user, run_id)


@router.post("/pay-runs", response_model=PayRunOut, status_code=status.HTTP_201_CREATED, summary="Prepare a pay run")
async def create_run(
    body: CreatePayRunRequest, request: Request, user: Manager, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> PayRunOut:  # fmt: skip
    result = await service.create_run(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/pay-runs/{run_id}/recalculate", response_model=PayRunOut, summary="Recalculate before approval")
async def recalculate(
    run_id: str, request: Request, user: Manager, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> PayRunOut:
    result = await service.recalculate(session, user, run_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/pay-runs/{run_id}/adjustments",
    response_model=PayRunOut,
    status_code=status.HTTP_201_CREATED,
    summary="Overtime, allowance, advance or deduction",
)
async def add_adjustment(
    run_id: str, body: CreatePayAdjustmentRequest, request: Request, user: Manager, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> PayRunOut:  # fmt: skip
    result = await service.add_adjustment(session, user, run_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/pay-runs/{run_id}/approve", response_model=PayRunOut, summary="Approve (not the preparer)")
async def approve(
    run_id: str, request: Request, user: Approver, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> PayRunOut:
    result = await service.approve(session, user, run_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/pay-runs/{run_id}/payments", response_model=PayRunOut, status_code=status.HTTP_201_CREATED, summary="Record pay"
)
async def record_payment(
    run_id: str, body: CreatePayPaymentRequest, request: Request, user: Payer, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> PayRunOut:  # fmt: skip
    result = await service.record_payment(session, user, run_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/me/pay", response_model=list[MyPayLine], summary="My pay, from approved pay runs (ADD-74)")
async def my_pay(user: CurrentUser, session: SessionDep) -> list[MyPayLine]:
    return await service.my_pay(session, user)
