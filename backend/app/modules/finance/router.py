"""Daily costs, gold sales, profit and loss, period reports (addons.md Phase 4)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.modules.finance import service
from app.modules.finance.schemas import (
    CostEntryOut,
    CreateCostEntryRequest,
    CreateGoldSaleRequest,
    GoldSaleOut,
    ProfitAndLoss,
    ReportSummary,
)

router = APIRouter(tags=["finance"])

Reader = Annotated[AuthUser, Depends(require_permission("report.view", "cost.record"))]
CostRecorder = Annotated[AuthUser, Depends(require_permission("cost.record"))]
IncomeRecorder = Annotated[AuthUser, Depends(require_permission("income.record"))]
From = Annotated[dt.date, Query(alias="from")]
To = Annotated[dt.date, Query(alias="to", description="Exclusive")]


@router.get("/costs", response_model=list[CostEntryOut], summary="Daily project costs (ADD-29)")
async def list_costs(user: Reader, session: SessionDep, date_from: From, date_to: To) -> list[CostEntryOut]:
    return await service.list_costs(session, user, date_from=date_from, date_to=date_to)


@router.post("/costs", response_model=CostEntryOut, status_code=status.HTTP_201_CREATED, summary="Record a cost")
async def create_cost(
    body: CreateCostEntryRequest, request: Request, user: CostRecorder, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> CostEntryOut:  # fmt: skip
    result = await service.create_cost(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.get("/gold-sales", response_model=list[GoldSaleOut], summary="Gold sold (ADD-30)")
async def list_sales(user: Reader, session: SessionDep, date_from: From, date_to: To) -> list[GoldSaleOut]:
    return await service.list_sales(session, user, date_from=date_from, date_to=date_to)


@router.post("/gold-sales", response_model=GoldSaleOut, status_code=status.HTTP_201_CREATED, summary="Record a sale")
async def create_sale(
    body: CreateGoldSaleRequest, request: Request, user: IncomeRecorder, session: SessionDep, clock: ClockDep,
    idem: IdempotencyDep,
) -> GoldSaleOut:  # fmt: skip
    result = await service.create_sale(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result, status_code=status.HTTP_201_CREATED)


@router.get("/reports/pnl", response_model=ProfitAndLoss, summary="Profit and loss for a period (ADD-30)")
async def pnl(
    user: Reader, session: SessionDep, date_from: From, date_to: To, currency: Literal["USD", "ZWG"] = "USD"
) -> ProfitAndLoss:
    return await service.profit_and_loss(session, user, date_from=date_from, date_to=date_to, currency=currency)


@router.get("/reports/summary", response_model=ReportSummary, summary="A period's report (ADD-31)")
async def summary(user: Reader, session: SessionDep, clock: ClockDep, date_from: From, date_to: To) -> ReportSummary:
    return await service.report_summary(session, user, date_from=date_from, date_to=date_to, now=clock.now())
