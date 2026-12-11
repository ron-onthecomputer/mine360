"""Cash requests and receipts."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep, StorageDep, UrlForDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.cash import followups, service
from app.modules.cash.schemas import (
    AmendCashRequestRequest,
    CashActionRequest,
    CashRequestOut,
    CashState,
    CreateCashRequestRequest,
    CreateExchangeRateRequest,
    DecisionRequest,
    ExchangeRateOut,
    ProposeClosureRequest,
    RaiseObligationRequest,
    ReceiptDecisionRequest,
    ReceiptOut,
    ReceiveDeliveryRequest,
    RecordDeliveryRequest,
    ReviseCashRequestRequest,
    SettleObligationRequest,
    SupplierObligationOut,
    WaiveObligationRequest,
)

router = APIRouter(tags=["cash"])

Viewer = Annotated[AuthUser, Depends(require_permission("cash.view"))]
Requester = Annotated[AuthUser, Depends(require_permission("cash.request"))]
Approver = Annotated[AuthUser, Depends(require_permission("cash.approve"))]
Cashier = Annotated[AuthUser, Depends(require_permission("cash.release"))]
Uploader = Annotated[AuthUser, Depends(require_permission("receipt.upload"))]
Verifier = Annotated[AuthUser, Depends(require_permission("receipt.verify"))]
# ADD-65: the Site manager or the cashier records a delivery; the Site manager confirms receipt.
DeliveryRecorder = Annotated[AuthUser, Depends(require_permission("delivery.record"))]
Receiver = Annotated[AuthUser, Depends(require_permission("delivery.receive"))]
# ADD-62a: the cashier or an executive records the RBZ rate.
RateRecorder = Annotated[AuthUser, Depends(require_permission("cash.release", "budget.approve"))]
# additions.md §L: obligations are raised by the Site manager; replacements are confirmed by them,
# refunds and credits by the cashier (checked in the service).
Settler = Annotated[AuthUser, Depends(require_permission("delivery.receive", "cash.release"))]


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


@router.post(
    "/cash-requests/{request_id}/revise", response_model=CashRequestOut,
    summary="Change a request before release (a new version that needs fresh approval)",
)  # fmt: skip
async def revise(
    request_id: str, body: ReviseCashRequestRequest, request: Request, user: Requester, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    result = await service.revise_request(
        session, user, request_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.get("/exchange-rates", response_model=Page[ExchangeRateOut], summary="ZWG per USD rates, newest first")
async def list_rates(user: Viewer, session: SessionDep, params: PageParamsDep) -> Page[ExchangeRateOut]:
    items, cursor = await service.list_rates(session, user, params)
    return Page[ExchangeRateOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/exchange-rates", response_model=ExchangeRateOut, status_code=status.HTTP_201_CREATED,
    summary="Record the day's RBZ rate",
)  # fmt: skip
async def record_rate(
    body: CreateExchangeRateRequest, request: Request, user: RateRecorder, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> ExchangeRateOut:  # fmt: skip
    result = await service.record_rate(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/cash-requests/{request_id}/deliveries", response_model=CashRequestOut, summary="Goods delivered on site")
async def record_delivery(
    request_id: str, body: RecordDeliveryRequest, request: Request, user: DeliveryRecorder, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    result = await service.record_delivery(
        session, user, request_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post(
    "/cash-requests/{request_id}/deliveries/{delivery_id}/receive", response_model=CashRequestOut,
    summary="Confirm what was received (not by whoever recorded the delivery)",
)  # fmt: skip
async def receive_delivery(
    request_id: str, delivery_id: str, body: ReceiveDeliveryRequest, request: Request, user: Receiver,
    session: SessionDep, clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    result = await service.receive_delivery(
        session, user, request_id, delivery_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


# --- after release (additions.md §L, CQ-82) ------------------------------------------------------


@router.post(
    "/cash-requests/{request_id}/amendments", response_model=CashRequestOut,
    summary="Change after release: the extra and the new total, approved before the extra is released",
)  # fmt: skip
async def amend(
    request_id: str, body: AmendCashRequestRequest, request: Request, user: Requester, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    result = await service.amend_request(
        session, user, request_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


def _amendment_route(decision: Literal["approve", "reject"]) -> None:
    @router.post(
        f"/cash-requests/{{request_id}}/amendments/{{amendment_id}}/{decision}", response_model=CashRequestOut,
        summary=f"{decision.capitalize()} a change after release (not your own)", name=f"{decision}_amendment",
    )  # fmt: skip
    async def decide_amendment(
        request_id: str, amendment_id: str, body: DecisionRequest, request: Request, user: Approver,
        session: SessionDep, clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
    ) -> CashRequestOut:  # fmt: skip
        result = await service.decide_amendment(
            session, user, request_id, amendment_id, body, url_for, approve=decision == "approve", now=clock.now(),
            app=client_app(request),
        )  # fmt: skip
        return await idem.commit(session, result)


def _closure_route(decision: Literal["approve", "reject"]) -> None:
    @router.post(
        f"/cash-requests/{{request_id}}/closures/{{closure_id}}/{decision}", response_model=CashRequestOut,
        summary=f"An executive's decision on closing undelivered goods: {decision}", name=f"{decision}_closure",
    )  # fmt: skip
    async def decide_closure(
        request_id: str, closure_id: str, body: DecisionRequest, request: Request, user: Approver,
        session: SessionDep, clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
    ) -> CashRequestOut:  # fmt: skip
        result = await service.decide_closure(
            session, user, request_id, closure_id, body, url_for, approve=decision == "approve", now=clock.now(),
            app=client_app(request),
        )  # fmt: skip
        return await idem.commit(session, result)


for _decision in ("approve", "reject"):
    _amendment_route(_decision)
    _closure_route(_decision)


@router.post(
    "/cash-requests/{request_id}/closures", response_model=CashRequestOut,
    summary="Propose closing quantities that will never be delivered",
)  # fmt: skip
async def propose_closure(
    request_id: str, body: ProposeClosureRequest, request: Request, user: Receiver, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    result = await service.propose_closure(
        session, user, request_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post(
    "/cash-requests/{request_id}/obligations", response_model=CashRequestOut,
    summary="Record what the supplier owes: a replacement, refund or credit",
)  # fmt: skip
async def raise_obligation(
    request_id: str, body: RaiseObligationRequest, request: Request, user: Receiver, session: SessionDep,
    clock: ClockDep, url_for: UrlForDep, idem: IdempotencyDep,
) -> CashRequestOut:  # fmt: skip
    result = await service.raise_obligation(
        session, user, request_id, body, url_for, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.get(
    "/supplier-obligations", response_model=Page[SupplierObligationOut], summary="What suppliers still owe"
)  # fmt: skip
async def list_obligations(
    user: Viewer, session: SessionDep, params: PageParamsDep,
    obligation_status: Annotated[Literal["open", "settled", "waived"] | None, Query(alias="status")] = None,
) -> Page[SupplierObligationOut]:  # fmt: skip
    items, cursor = await followups.list_obligations(session, user, params, status=obligation_status)
    return Page(items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/supplier-obligations/{obligation_id}/settle", response_model=SupplierObligationOut,
    summary="Settled: replaced (Site manager), refunded or credited (cashier)",
)  # fmt: skip
async def settle_obligation(
    obligation_id: str, body: SettleObligationRequest, request: Request, user: Settler, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> SupplierObligationOut:  # fmt: skip
    result = await service.settle_obligation(
        session, user, obligation_id, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post(
    "/supplier-obligations/{obligation_id}/waive", response_model=SupplierObligationOut,
    summary="An executive waives what the supplier owes, with a reason",
)  # fmt: skip
async def waive_obligation(
    obligation_id: str, body: WaiveObligationRequest, request: Request, user: Approver, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> SupplierObligationOut:  # fmt: skip
    result = await service.waive_obligation(
        session, user, obligation_id, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)
