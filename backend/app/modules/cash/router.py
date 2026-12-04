"""Cash requests and receipts."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep, StorageDep, UrlForDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.cash import service
from app.modules.cash.schemas import (
    CashActionRequest,
    CashRequestOut,
    CashState,
    CreateCashRequestRequest,
    ReceiptDecisionRequest,
    ReceiptOut,
)

router = APIRouter(tags=["cash"])

Viewer = Annotated[AuthUser, Depends(require_permission("cash.view"))]
Requester = Annotated[AuthUser, Depends(require_permission("cash.request"))]
Approver = Annotated[AuthUser, Depends(require_permission("cash.approve"))]
Cashier = Annotated[AuthUser, Depends(require_permission("cash.release"))]
Uploader = Annotated[AuthUser, Depends(require_permission("receipt.upload"))]
Verifier = Annotated[AuthUser, Depends(require_permission("receipt.verify"))]


@router.get("/cash-requests", response_model=Page[CashRequestOut], summary="Cash requests, latest activity first")
async def list_requests(
    user: Viewer,
    session: SessionDep,
    params: PageParamsDep,
    url_for: UrlForDep,
    section_id: str | None = None,
    state: CashState | None = None,
) -> Page[CashRequestOut]:
    items, cursor = await service.list_requests(session, user, params, url_for, section_id=section_id, state=state)
    return Page[CashRequestOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/cash-requests", response_model=CashRequestOut, status_code=status.HTTP_201_CREATED, summary="Request cash"
)
async def create_request(
    body: CreateCashRequestRequest,
    request: Request,
    user: Requester,
    session: SessionDep,
    clock: ClockDep,
    url_for: UrlForDep,
    idem: IdempotencyDep,
) -> CashRequestOut:
    result = await service.create_request(session, user, body, url_for, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


async def _act(
    action: str, request_id: str, body: CashActionRequest, request: Request, user: AuthUser, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    result = await service.act(
        session, user, request_id, action, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post("/cash-requests/{request_id}/approve", response_model=CashRequestOut, summary="Approve (not your own)")
async def approve(
    request_id: str, body: CashActionRequest, request: Request, user: Approver, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    return await _act("approve", request_id, body, request, user, session, clock, url_for, idem)


@router.post("/cash-requests/{request_id}/reject", response_model=CashRequestOut, summary="Reject")
async def reject(
    request_id: str, body: CashActionRequest, request: Request, user: Approver, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    return await _act("reject", request_id, body, request, user, session, clock, url_for, idem)


@router.post("/cash-requests/{request_id}/release", response_model=CashRequestOut, summary="Release the money")
async def release(
    request_id: str, body: CashActionRequest, request: Request, user: Cashier, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    return await _act("release", request_id, body, request, user, session, clock, url_for, idem)


@router.post(
    "/cash-requests/{request_id}/return-balance", response_model=CashRequestOut, summary="Record a returned balance"
)
async def return_balance(
    request_id: str, body: CashActionRequest, request: Request, user: Cashier, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    return await _act("return-balance", request_id, body, request, user, session, clock, url_for, idem)


@router.post(
    "/cash-requests/{request_id}/acknowledge-shortfall",
    response_model=CashRequestOut,
    summary="Close with an acknowledged shortfall (ADD-06)",
)
async def acknowledge_shortfall(
    request_id: str, body: CashActionRequest, request: Request, user: Verifier, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    return await _act("acknowledge-shortfall", request_id, body, request, user, session, clock, url_for, idem)


@router.post(
    "/cash-requests/{request_id}/receipts",
    response_model=ReceiptOut,
    status_code=status.HTTP_201_CREATED,
    summary="Upload a receipt (multipart: file, amount, currency)",
)
async def upload_receipt(
    request_id: str,
    request: Request,
    user: Uploader,
    session: SessionDep,
    clock: ClockDep,
    storage: StorageDep,
    url_for: UrlForDep,
    idem: IdempotencyDep,
    file: Annotated[UploadFile | None, File()] = None,
    amount: Annotated[str | None, Form()] = None,
    currency: Annotated[str | None, Form()] = None,
    kind: Annotated[str | None, Form(description="receipt (default) or invoice (ADD-28)")] = None,
) -> ReceiptOut:
    data = await file.read() if file is not None else None
    result = await service.upload_receipt(
        session, user, request_id, data=data, amount_text=amount, currency=currency, storage=storage,
        url_for=url_for, now=clock.now(), app=client_app(request), kind=kind,
    )  # fmt: skip
    return await idem.commit(session, result)


@router.post("/receipts/{receipt_id}/verify", response_model=ReceiptOut, summary="Verify a receipt")
async def verify_receipt(
    receipt_id: str, body: ReceiptDecisionRequest, request: Request, user: Verifier, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> ReceiptOut:  # fmt: skip
    result = await service.decide_receipt(
        session, user, receipt_id, verify=True, body=body, url_for=url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post("/receipts/{receipt_id}/reject", response_model=ReceiptOut, summary="Reject a receipt")
async def reject_receipt(
    receipt_id: str, body: ReceiptDecisionRequest, request: Request, user: Verifier, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> ReceiptOut:  # fmt: skip
    result = await service.decide_receipt(
        session, user, receipt_id, verify=False, body=body, url_for=url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)
