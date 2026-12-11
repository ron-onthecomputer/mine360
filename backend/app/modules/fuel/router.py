"""Fuel endpoints: tanks, movements, counts, reconciliation, fuel requests."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.core.types import UtcDateTime
from app.modules.fuel import pricing, service
from app.modules.fuel.schemas import (
    CreateFuelCountRequest,
    CreateFuelMovementRequest,
    CreateFuelRequestRequest,
    FuelMovementOut,
    FuelPriceInput,
    FuelPriceOut,
    FuelReceivedRequest,
    FuelReconRow,
    FuelRequestDecisionRequest,
    FuelRequestOut,
    FuelRequestState,
    FuelTankOut,
    TankStockValue,
)

router = APIRouter(tags=["fuel"])

FuelViewer = Annotated[AuthUser, Depends(require_permission("fuel.view"))]
FuelIssuer = Annotated[AuthUser, Depends(require_permission("fuel.issue"))]
FuelCounter = Annotated[AuthUser, Depends(require_permission("fuel.count"))]
RequestReader = Annotated[AuthUser, Depends(require_permission("fuel.view", "fuel.request"))]
Requester = Annotated[AuthUser, Depends(require_permission("fuel.request"))]
Decider = Annotated[AuthUser, Depends(require_permission("fuel.request.decide"))]
From = Annotated[UtcDateTime | None, Query(alias="from")]
To = Annotated[UtcDateTime | None, Query(alias="to")]


@router.get("/fuel/tanks", response_model=Page[FuelTankOut], summary="Site tanks with book balance")
async def list_tanks(user: FuelViewer, session: SessionDep, params: PageParamsDep) -> Page[FuelTankOut]:
    items, cursor = await service.list_tanks(session, user, params)
    return Page[FuelTankOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/fuel/movements", response_model=Page[FuelMovementOut], summary="The diesel ledger, newest first")
async def list_movements(
    user: FuelViewer,
    session: SessionDep,
    params: PageParamsDep,
    tank_id: str | None = None,
    occurred_from: From = None,
    occurred_to: To = None,
) -> Page[FuelMovementOut]:
    items, cursor = await service.list_movements(
        session, user, params, tank_id=tank_id, occurred_from=occurred_from, occurred_to=occurred_to
    )
    return Page[FuelMovementOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/fuel/movements",
    response_model=FuelMovementOut,
    status_code=status.HTTP_201_CREATED,
    summary="Record a delivery or an issue (Fuel Controller or PM, SCP-07/10)",
)
async def create_movement(
    body: CreateFuelMovementRequest,
    request: Request,
    user: FuelIssuer,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> FuelMovementOut:
    result = await service.create_movement(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/fuel/counts", response_model=FuelTankOut, summary="Record a physical tank count")
async def create_count(
    body: CreateFuelCountRequest,
    request: Request,
    user: FuelCounter,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> FuelTankOut:
    result = await service.create_count(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get(
    "/fuel/reconciliation",
    response_model=Page[FuelReconRow],
    summary="Issued / field-recorded / estimated / sensor, side by side (INV-18)",
)
async def reconciliation(
    user: FuelViewer, session: SessionDep, params: PageParamsDep, period_from: From = None, period_to: To = None
) -> Page[FuelReconRow]:
    items, cursor = await service.reconciliation(session, user, params, period_from=period_from, period_to=period_to)
    return Page[FuelReconRow](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/fuel-requests", response_model=Page[FuelRequestOut], summary="Fuel requests, newest first")
async def list_requests(
    user: RequestReader,
    session: SessionDep,
    params: PageParamsDep,
    section_id: str | None = None,
    state: FuelRequestState | None = None,
) -> Page[FuelRequestOut]:
    items, cursor = await service.list_requests(session, user, params, section_id=section_id, state=state)
    return Page[FuelRequestOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/fuel-requests", response_model=FuelRequestOut, status_code=status.HTTP_201_CREATED, summary="Request fuel"
)
async def create_request(
    body: CreateFuelRequestRequest,
    request: Request,
    user: Requester,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> FuelRequestOut:
    result = await service.create_request(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/fuel-requests/{request_id}/approve", response_model=FuelRequestOut, summary="Approve a fuel request")
async def approve_request(
    request_id: str,
    body: FuelRequestDecisionRequest,
    request: Request,
    user: Decider,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> FuelRequestOut:
    result = await service.decide_request(
        session, user, request_id, body, approve=True, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post("/fuel-requests/{request_id}/reject", response_model=FuelRequestOut, summary="Reject (a note is required)")
async def reject_request(
    request_id: str,
    body: FuelRequestDecisionRequest,
    request: Request,
    user: Decider,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> FuelRequestOut:
    result = await service.decide_request(
        session, user, request_id, body, approve=False, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post(
    "/fuel-requests/{request_id}/received",
    response_model=FuelRequestOut,
    summary="Confirm the fuel was received (lasts-until is an estimate)",
)
async def confirm_received(
    request_id: str,
    body: FuelReceivedRequest,
    request: Request,
    user: Requester,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> FuelRequestOut:
    result = await service.confirm_received(session, user, request_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


# --- prices and stock value (additions.md §L, CQ-84) ---------------------------------------------

PriceVerifier = Annotated[AuthUser, Depends(require_permission("receipt.verify"))]


@router.post(
    "/fuel/movements/{movement_id}/prices", response_model=FuelPriceOut, status_code=status.HTTP_201_CREATED,
    summary="A delivery's price from its quotation or invoice",
)  # fmt: skip
async def record_price(
    movement_id: str, body: FuelPriceInput, request: Request, user: FuelIssuer, session: SessionDep,
    clock: ClockDep, idem: IdempotencyDep,
) -> FuelPriceOut:  # fmt: skip
    result = await pricing.record_price(session, user, movement_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/fuel/prices/{price_id}/verify", response_model=FuelPriceOut,
    summary="The cashier checks the price against the document (not the recorder)",
)  # fmt: skip
async def verify_price(
    price_id: str, request: Request, user: PriceVerifier, session: SessionDep, clock: ClockDep, idem: IdempotencyDep
) -> FuelPriceOut:
    result = await pricing.verify_price(session, user, price_id, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get(
    "/fuel/stock-value", response_model=list[TankStockValue],
    summary="What is in each tank, oldest delivery first, at its price",
)  # fmt: skip
async def stock_value(user: FuelViewer, session: SessionDep) -> list[TankStockValue]:
    return await pricing.stock_value(session, user)
