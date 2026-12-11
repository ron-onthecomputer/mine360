"""Site cash book (additions.md §L, CONTRACT-PROPOSAL CQ-83)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.modules.cashbook import service
from app.modules.cashbook.schemas import CashBook, CashBookLine, CreateCashBookEntryRequest

router = APIRouter(tags=["cash-book"])

Viewer = Annotated[AuthUser, Depends(require_permission("cash.view", "executive.view"))]
# The cashier keeps the site's cash.
Cashier = Annotated[AuthUser, Depends(require_permission("cash.release"))]


@router.get("/cash-book", response_model=CashBook, summary="The site's cash: opening, in, out and the balance")
async def cash_book(
    user: Viewer,
    session: SessionDep,
    date_from: Annotated[dt.date, Query(alias="from")],
    date_to: Annotated[dt.date, Query(alias="to")],
) -> CashBook:
    return await service.cash_book(session, user, date_from, date_to)


@router.post(
    "/cash-book/entries", response_model=CashBookLine, status_code=status.HTTP_201_CREATED,
    summary="Opening balance or a transfer in from (or back to) head office",
)  # fmt: skip
async def record_entry(
    body: CreateCashBookEntryRequest,
    request: Request,
    user: Cashier,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> CashBookLine:
    result = await service.record_entry(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
