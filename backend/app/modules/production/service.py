"""Material chain, funnel and cost per tonne (mock: handlers/production.ts; spec §11.4)."""

from __future__ import annotations

import math
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date, local_day_bounds
from app.core.errors import Problem
from app.core.ids import new_id
from app.core.money import money
from app.core.pagination import PageParams, paginate
from app.modules.cash.models import CashEvent, CashRequest
from app.modules.corrections.service import apply_accepted
from app.modules.fuel.models import FuelMovement
from app.modules.production.models import MATERIAL_STAGES, MaterialRecord
from app.modules.production.schemas import (
    CostPerTonne,
    CreateMaterialRecordRequest,
    FunnelStage,
    MaterialRecordOut,
    PileRef,
    ProductionFunnel,
)
from app.modules.stockpiles.models import Stockpile


def record_view(record: MaterialRecord) -> MaterialRecordOut:
    return MaterialRecordOut(
        id=record.id,
        stage=record.stage,
        quantity=record.quantity,
        unit=record.unit,
        method=record.method,
        from_section=record.from_section,
        to_section=record.to_section,
        linked_from_id=record.linked_from_id,
        confirmed_by_name=record.confirmed_by_name,
        occurred_at=record.occurred_at,
        reporting_period=record.reporting_period,
        pile=PileRef(id=record.pile_id, name=record.pile_name or record.pile_id) if record.pile_id else None,
        wash_run_id=record.wash_run_id,
    )


def period_or_today(
    now: datetime, period_from: datetime | None, period_to: datetime | None
) -> tuple[datetime, datetime]:
    """The requested half-open period, defaulting to today at the site."""
    day_start, day_end = local_day_bounds(local_date(now))
    return period_from or day_start, period_to or day_end


async def _records_in(session: AsyncSession, site_id: str, start: datetime, end: datetime) -> list[MaterialRecordOut]:
    rows = (
        await session.execute(
            select(MaterialRecord).where(
                MaterialRecord.site_id == site_id, MaterialRecord.occurred_at >= start, MaterialRecord.occurred_at < end
            )
        )
    ).scalars()
    # INV-21: accepted corrections are part of the current value.
    return await apply_accepted(session, "material_record", [record_view(r) for r in rows])


async def list_records(
    session: AsyncSession,
    user: AuthUser,
    params: PageParams,
    *,
    stage: str | None,
    period_from: datetime | None,
    period_to: datetime | None,
) -> tuple[list[MaterialRecordOut], str | None]:
    statement = select(MaterialRecord).where(MaterialRecord.site_id == user.site_id)
    if stage is not None:
        statement = statement.where(MaterialRecord.stage == stage)
    if period_from is not None:
        statement = statement.where(MaterialRecord.occurred_at >= period_from)
    if period_to is not None:
        statement = statement.where(MaterialRecord.occurred_at < period_to)
    rows, cursor = await paginate(
        session, statement, sort=MaterialRecord.occurred_at, id_column=MaterialRecord.id, params=params
    )
    return await apply_accepted(session, "material_record", [record_view(r) for r in rows]), cursor


async def create_record(
    session: AsyncSession, user: AuthUser, body: CreateMaterialRecordRequest, *, now: datetime, app: str | None
) -> MaterialRecordOut:
    # INV-16: gold is weighed in grams; bulk material stages are never in grams.
    if body.stage == "gold_recovered" and body.unit != "g":
        raise Problem("VALIDATION_ERROR", "Gold recovered is recorded in grams.", [("unit", "Use g")])
    if body.stage != "gold_recovered" and body.unit == "g":
        raise Problem("VALIDATION_ERROR", "Use t or m³ for material.", [("unit", "Use t or m³")])
    if body.linked_from_id:
        source = await session.get(MaterialRecord, body.linked_from_id)
        if source is None or source.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "Linked record not found.", [("linked_from_id", "No such record")])
        if MATERIAL_STAGES.index(source.stage) >= MATERIAL_STAGES.index(body.stage):
            raise Problem(
                "VALIDATION_ERROR", "Link to an earlier stage.", [("linked_from_id", "Must be an earlier stage")]
            )
    # ADD-45: a stockpiled record says which pile it went to; a plant_fed one which pile it came from.
    pile = await session.get(Stockpile, body.pile_id) if body.pile_id else None
    if body.pile_id and (pile is None or pile.site_id != user.site_id):
        raise Problem("VALIDATION_ERROR", "No such pile.", [("pile_id", "No such pile")])
    takes_pile = body.stage in ("stockpiled", "plant_fed")
    if takes_pile and pile is None:
        message = "Choose the pile it went to" if body.stage == "stockpiled" else "Choose the pile it came from"
        raise Problem("VALIDATION_ERROR", f"{message}.", [("pile_id", message)])
    record = MaterialRecord(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, stage=body.stage, quantity=body.quantity,
        unit=body.unit, method=body.method, from_section=body.from_section, to_section=body.to_section,
        linked_from_id=body.linked_from_id, confirmed_by_id=user.id, confirmed_by_name=user.name,
        occurred_at=body.occurred_at, reporting_period=body.reporting_period, created_at=now,
        pile_id=pile.id if pile and takes_pile else None, pile_name=pile.name if pile and takes_pile else None,
    )  # fmt: skip
    session.add(record)
    try:
        await session.flush()
    except IntegrityError as exc:
        if "uq_material_records_link_stage" not in str(exc.orig):
            raise
        await session.rollback()
        raise Problem(
            "VALIDATION_ERROR",
            "That transfer already has a record at this stage (it would be counted twice).",
            [("linked_from_id", "Already linked at this stage")],
        ) from None
    view = record_view(record)
    record_audit(
        session, at=now, action="production.record", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="material_record", target_id=record.id,
        after=view.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return view


async def funnel(
    session: AsyncSession, user: AuthUser, *, now: datetime, period_from: datetime | None, period_to: datetime | None
) -> ProductionFunnel:
    start, end = period_or_today(now, period_from, period_to)
    records = await _records_in(session, user.site_id, start, end)
    stages: list[FunnelStage] = []
    # One entry per stage, each from its own records; nothing carries from one stage to the next.
    for stage in MATERIAL_STAGES:
        unit = "g" if stage == "gold_recovered" else "t"
        matching = [r.quantity for r in records if r.stage == stage and r.unit == unit]
        quantity = math.floor(sum(matching) * 100 + 0.5) / 100 if matching else None
        stages.append(FunnelStage(stage=stage, quantity=quantity, unit=unit))
    return ProductionFunnel(from_=start, to=end, stages=stages)


async def cost_per_tonne(
    session: AsyncSession,
    user: AuthUser,
    *,
    now: datetime,
    period_from: datetime | None,
    period_to: datetime | None,
    diesel_usd_per_l: Decimal,
) -> CostPerTonne:
    start, end = period_or_today(now, period_from, period_to)
    cash_rows = (
        await session.execute(
            select(CashEvent.amount)
            .join(CashRequest, CashRequest.id == CashEvent.cash_request_id)
            .where(
                CashRequest.site_id == user.site_id,
                CashEvent.kind == "receipt_verified",
                CashEvent.currency == "USD",
                CashEvent.occurred_at >= start,
                CashEvent.occurred_at < end,
            )
        )
    ).scalars()
    cash = sum((a for a in cash_rows if a is not None), Decimal("0"))
    litres_rows = (
        await session.execute(
            select(FuelMovement.litres).where(
                FuelMovement.site_id == user.site_id,
                FuelMovement.kind == "issue",
                FuelMovement.occurred_at >= start,
                FuelMovement.occurred_at < end,
            )
        )
    ).scalars()
    litres = sum(litres_rows, 0.0)
    diesel = money(Decimal(str(litres)) * diesel_usd_per_l, "USD")
    total = money(cash + diesel.value, "USD")
    records = await _records_in(session, user.site_id, start, end)
    processed = [r.quantity for r in records if r.stage == "processed" and r.unit == "t"]
    processed_t = sum(processed) if processed else None
    litres_text = str(int(litres)) if float(litres).is_integer() else str(litres)
    return CostPerTonne(
        from_=start,
        to=end,
        total_cost=total,
        # INV-19: measured processed tonnes of the same period; null (no figure) when none.
        processed_t=processed_t,
        cost_per_tonne=money(total.value / Decimal(str(processed_t)), "USD") if processed_t else None,
        included_costs=[
            f"Cash spend: verified receipts ({cash:.2f} USD)",
            f"Diesel issued: {litres_text} L at {diesel_usd_per_l:.2f} USD/L (assumed rate, not from invoices)",
        ],
    )
