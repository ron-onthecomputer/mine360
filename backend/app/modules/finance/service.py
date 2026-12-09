"""Daily costs (ADD-29), gold sales and profit and loss (ADD-30), period reports (ADD-31).

Costs and sales are append-only: a wrong entry is changed through a correction request, which is
applied when the entry is read (INV-21). Money is Decimal in code and a decimal string on the wire.
"""

from __future__ import annotations

import datetime as dt
from collections import Counter
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_day_bounds
from app.core.errors import Problem
from app.core.ids import new_id
from app.core.money import money
from app.modules.cash.models import CashRequest, Receipt
from app.modules.corrections.service import current_values
from app.modules.deployments.models import Deployment
from app.modules.equipment.models import Equipment
from app.modules.executive.service import beyond_plan_litres, planned_litres, within_outside
from app.modules.finance.models import CostEntry, GoldSale
from app.modules.finance.schemas import (
    CostEntryOut,
    CreateCostEntryRequest,
    CreateGoldSaleRequest,
    GoldSaleOut,
    PnlCostLine,
    ProfitAndLoss,
    ReportAlerts,
    ReportAttendance,
    ReportCash,
    ReportFuel,
    ReportMachine,
    ReportSummary,
)
from app.modules.fuel.service import reconciliation_rows
from app.modules.notifications.models import Notification
from app.modules.production.service import funnel
from app.modules.shifts.models import AttendanceRecord, Shift

CATEGORY_LABELS = {
    "hire": "Equipment hire",
    "running": "Day-to-day running",
    "fuel": "Fuel",
    "wages": "Wages",
    "other": "Other",
}


def _check_period(date_from: dt.date, date_to: dt.date) -> None:
    if date_to <= date_from:
        raise Problem("VALIDATION_ERROR", "The period is empty.", [("to", "Must be after from")])
    if (date_to - date_from).days > 370:
        raise Problem("VALIDATION_ERROR", "At most a year at a time.", [("to", "At most 370 days")])


# --- cost entries (ADD-29) ---------------------------------------------------------------------


async def cost_view(session: AsyncSession, row: CostEntry) -> CostEntryOut:
    # INV-21: accepted corrections are applied on read; the stored row never changes.
    changes = await current_values(session, "cost_entry", row.id)
    amount = changes.get("amount", row.amount)
    return CostEntryOut(
        id=row.id,
        date=row.date,
        category=row.category,
        description=str(changes.get("description", row.description)),
        amount=money(amount, row.currency),
        equipment_code=row.equipment_code,
        supplier=row.supplier,
        rate_basis=row.rate_basis,
        quantity=row.quantity,
        invoice_ref=row.invoice_ref,
        cash_request_id=row.cash_request_id,
        recorded_by_name=row.recorded_by_name,
        recorded_at=row.recorded_at,
        corrected=bool(changes),
    )


async def list_costs(
    session: AsyncSession, user: AuthUser, *, date_from: dt.date, date_to: dt.date
) -> list[CostEntryOut]:
    _check_period(date_from, date_to)
    rows = (
        await session.execute(
            select(CostEntry)
            .where(CostEntry.site_id == user.site_id, CostEntry.date >= date_from, CostEntry.date < date_to)
            .order_by(CostEntry.date.desc(), CostEntry.recorded_at.desc())
        )
    ).scalars()
    return [await cost_view(session, r) for r in rows]


async def create_cost(
    session: AsyncSession, user: AuthUser, body: CreateCostEntryRequest, *, now: datetime, app: str | None
) -> CostEntryOut:
    if body.amount.value <= 0:
        raise Problem("VALIDATION_ERROR", "Enter the amount.", [("amount.amount", "More than 0")])
    machine: Equipment | None = None
    if body.equipment_id:
        machine = await session.get(Equipment, body.equipment_id)
        if machine is None or machine.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "No such machine.", [("equipment_id", "No such machine")])
    if body.category == "hire" and machine is None and not (body.supplier or "").strip():
        raise Problem(
            "VALIDATION_ERROR", "Say what was hired.", [("equipment_id", "Choose the machine or name the supplier")]
        )
    if body.cash_request_id:
        paid_from = await session.get(CashRequest, body.cash_request_id)
        if paid_from is None or paid_from.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "No such cash request.", [("cash_request_id", "No such cash request")])
    if body.date > now.date() + dt.timedelta(days=1):
        raise Problem("VALIDATION_ERROR", "That date is in the future.", [("date", "Cannot be in the future")])
    row = CostEntry(
        id=new_id(),
        tenant_id=user.tenant_id,
        site_id=user.site_id,
        date=body.date,
        category=body.category,
        description=body.description,
        amount=body.amount.value,
        currency=body.amount.currency,
        equipment_id=machine.id if machine else None,
        equipment_code=machine.code if machine else None,
        supplier=(body.supplier or "").strip() or None,
        rate_basis=body.rate_basis,
        quantity=body.quantity,
        invoice_ref=(body.invoice_ref or "").strip() or None,
        cash_request_id=body.cash_request_id,
        recorded_by_id=user.id,
        recorded_by_name=user.name,
        recorded_at=now,
    )
    session.add(row)
    await session.flush()
    view = await cost_view(session, row)
    record_audit(
        session,
        at=now,
        action="cost.record",
        tenant_id=user.tenant_id,
        actor_id=user.id,
        actor_name=user.name,
        app=app,
        target_type="cost_entry",
        target_id=row.id,
        after=view.model_dump(mode="json"),
    )
    await session.flush()
    return view


# --- gold sales (ADD-30) -----------------------------------------------------------------------


def sale_view(row: GoldSale) -> GoldSaleOut:
    return GoldSaleOut(
        id=row.id,
        date=row.date,
        grams=row.grams,
        price_per_g=money(row.price_per_g, row.currency),
        value=money(row.price_per_g * Decimal(str(row.grams)), row.currency),
        buyer=row.buyer,
        reference=row.reference,
        recorded_by_name=row.recorded_by_name,
        recorded_at=row.recorded_at,
    )


async def list_sales(
    session: AsyncSession, user: AuthUser, *, date_from: dt.date, date_to: dt.date
) -> list[GoldSaleOut]:
    _check_period(date_from, date_to)
    rows = (
        await session.execute(
            select(GoldSale)
            .where(GoldSale.site_id == user.site_id, GoldSale.date >= date_from, GoldSale.date < date_to)
            .order_by(GoldSale.date.desc(), GoldSale.recorded_at.desc())
        )
    ).scalars()
    return [sale_view(r) for r in rows]


async def create_sale(
    session: AsyncSession, user: AuthUser, body: CreateGoldSaleRequest, *, now: datetime, app: str | None
) -> GoldSaleOut:
    if body.price_per_g.value <= 0:
        raise Problem("VALIDATION_ERROR", "Enter the price per gram.", [("price_per_g.amount", "More than 0")])
    row = GoldSale(
        id=new_id(),
        tenant_id=user.tenant_id,
        site_id=user.site_id,
        date=body.date,
        grams=body.grams,
        price_per_g=body.price_per_g.value,
        currency=body.price_per_g.currency,
        buyer=(body.buyer or "").strip() or None,
        reference=(body.reference or "").strip() or None,
        recorded_by_id=user.id,
        recorded_by_name=user.name,
        recorded_at=now,
    )
    session.add(row)
    view = sale_view(row)
    record_audit(
        session,
        at=now,
        action="income.record",
        tenant_id=user.tenant_id,
        actor_id=user.id,
        actor_name=user.name,
        app=app,
        target_type="gold_sale",
        target_id=row.id,
        after=view.model_dump(mode="json"),
    )
    await session.flush()
    return view


# --- profit and loss (ADD-30) ------------------------------------------------------------------


async def profit_and_loss(
    session: AsyncSession, user: AuthUser, *, date_from: dt.date, date_to: dt.date, currency: str
) -> ProfitAndLoss:
    """Income (gold sold) against each cost category and the cash spent through receipts. Cash
    that paid a recorded cost is counted once, as that cost. Other currencies are not converted."""
    costs = await list_costs(session, user, date_from=date_from, date_to=date_to)
    sales = await list_sales(session, user, date_from=date_from, date_to=date_to)
    notes: list[str] = []
    other = sum(1 for c in costs if c.amount.currency != currency) + sum(
        1 for s in sales if s.value.currency != currency
    )
    if other:
        notes.append(f"{other} entr{'y' if other == 1 else 'ies'} in another currency not converted or included")
    costs = [c for c in costs if c.amount.currency == currency]
    sales = [s for s in sales if s.value.currency == currency]

    lines: list[PnlCostLine] = []
    for category, label in CATEGORY_LABELS.items():
        mine = [c for c in costs if c.category == category]
        if mine:
            total = sum((c.amount.value for c in mine), Decimal("0"))
            lines.append(PnlCostLine(category=category, label=label, amount=money(total, currency), entries=len(mine)))

    # Cash spent through verified receipts in the period, except cash that paid a recorded cost.
    start, _ = local_day_bounds(date_from)
    end, _ = local_day_bounds(date_to)
    linked = {c.cash_request_id for c in costs if c.cash_request_id}
    receipts = (
        await session.execute(
            select(Receipt, CashRequest)
            .join(CashRequest, CashRequest.id == Receipt.cash_request_id)
            .where(
                CashRequest.site_id == user.site_id,
                Receipt.status == "verified",
                Receipt.decided_at >= start,
                Receipt.decided_at < end,
                Receipt.currency == currency,
            )
        )
    ).all()
    counted = [r for r, cash in receipts if cash.id not in linked]
    if len(counted) < len(receipts):
        notes.append(
            f"{len(receipts) - len(counted)} receipt(s) paid a recorded cost and are counted once, as that cost"
        )
    if counted:
        lines.append(
            PnlCostLine(
                category="cash_spend",
                label="Cash spent (verified receipts)",
                amount=money(sum((r.amount for r in counted), Decimal("0")), currency),
                entries=len(counted),
            )
        )
    total_costs = sum((line.amount.value for line in lines), Decimal("0"))
    income = sum((s.value.value for s in sales), Decimal("0"))
    notes += [
        "Income is gold sold as entered by management; the camera never counts gold (INV-16)",
        "Fuel is a cost only where a fuel purchase was entered; litres issued from the store are not priced",
        "Unexplained cash balances are not costs: they stay open on the Cash page (INV-17)",
    ]
    return ProfitAndLoss(
        from_=date_from,
        to=date_to,
        currency=currency,
        gold_sold_g=round(sum(s.grams for s in sales), 2),
        income=money(income, currency),
        costs=lines,
        total_costs=money(total_costs, currency),
        profit=money(income - total_costs, currency),
        notes=notes,
    )


# --- period report (ADD-31) --------------------------------------------------------------------


async def report_summary(
    session: AsyncSession, user: AuthUser, *, date_from: dt.date, date_to: dt.date, now: datetime
) -> ReportSummary:
    _check_period(date_from, date_to)
    start, _ = local_day_bounds(date_from)
    end, _ = local_day_bounds(date_to)
    production = await funnel(session, user, now=now, period_from=start, period_to=end)

    recon = [r for r in await reconciliation_rows(session, user.site_id) if date_from <= r.date < date_to]
    fuel = ReportFuel(
        planned_l=await planned_litres(session, user.site_id, date_from, date_to),
        beyond_plan_l=await beyond_plan_litres(session, user.site_id, date_from, date_to),
        issued_l=round(sum(r.issued_l for r in recon), 1),
        field_recorded_l=round(sum(r.field_recorded_l for r in recon), 1),
        estimated_l=round(sum(r.estimated_l for r in recon), 1),
        rows_needing_review=sum(1 for r in recon if r.variance_flag),
    )

    cash_rows = (
        (
            await session.execute(
                select(CashRequest).where(
                    CashRequest.site_id == user.site_id, CashRequest.created_at >= start, CashRequest.created_at < end
                )
            )
        )
        .scalars()
        .all()
    )
    usd = [c for c in cash_rows if c.currency == "USD"]
    receipts = (
        (await session.execute(select(Receipt).where(Receipt.cash_request_id.in_([c.id for c in usd])))).scalars().all()
    )
    verified = sum((r.amount for r in receipts if r.status == "verified"), Decimal("0"))
    released = sum((c.released for c in usd), Decimal("0"))
    returned = sum((c.returned for c in usd), Decimal("0"))
    within, outside = await within_outside(session, usd)
    cash = ReportCash(
        requests=len(usd),
        requested=money(sum((c.amount for c in usd), Decimal("0")), "USD"),
        within_plan=within,
        outside_plan=outside,
        released=money(released, "USD"),
        verified=money(verified, "USD"),
        returned=money(returned, "USD"),
        unexplained=money(released - verified - returned, "USD"),
    )

    deployments = (
        (
            await session.execute(
                select(Deployment).where(
                    Deployment.site_id == user.site_id,
                    Deployment.planned_start_at >= start,
                    Deployment.planned_start_at < end,
                )
            )
        )
        .scalars()
        .all()
    )
    machines: dict[str, Counter[str]] = {}
    for d in deployments:
        machines.setdefault(d.primary_equipment_code, Counter())[d.status] += 1
    equipment = [
        ReportMachine(
            equipment_code=code, deployments=sum(c.values()), returned=c["returned"], cancelled=c["cancelled"]
        )
        for code, c in sorted(machines.items())
    ]

    marks = Counter(
        (
            await session.execute(
                select(AttendanceRecord.status)
                .join(Shift, Shift.id == AttendanceRecord.shift_id)
                .where(Shift.site_id == user.site_id, Shift.date >= date_from, Shift.date < date_to)
            )
        ).scalars()
    )
    severities = Counter(
        (
            await session.execute(
                select(Notification.severity).where(
                    Notification.site_id == user.site_id,
                    Notification.created_at >= start,
                    Notification.created_at < end,
                )
            )
        ).scalars()
    )
    notes = ["Cash totals are in USD; ZWG requests are not converted"] if len(usd) < len(cash_rows) else []
    return ReportSummary(
        from_=date_from,
        to=date_to,
        production=production.stages,
        fuel=fuel,
        cash=cash,
        equipment=equipment,
        attendance=ReportAttendance(
            present=marks["present"], late=marks["late"], absent=marks["absent"], leave=marks["leave"]
        ),
        alerts=ReportAlerts(critical=severities["critical"], warning=severities["warning"], info=severities["info"]),
        notes=notes,
    )
