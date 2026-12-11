"""Site cash book (additions.md §L, CQ-83; mock: packages/mocks/src/cash-book.ts).

The cash the site holds, per currency, from its opening balance: transfers in from head office (and
back), cash released to people (not direct purchases, which are paid to the supplier by reference),
balances handed back, salaries the cashier paid from site cash, and supplier refunds handed to the
cashier. Head-office pay never touches it. Each line comes from its own record, so nothing is counted
twice. Before an opening balance the balance is "Not configured" (null), never 0.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import ensure_utc, local_day_bounds
from app.core.errors import Problem
from app.core.ids import new_id
from app.core.money import money
from app.modules.cash.models import CashEvent, CashRequest, SupplierObligation
from app.modules.cashbook.models import CashBookEntry
from app.modules.cashbook.schemas import CashBook, CashBookBalance, CashBookLine, CreateCashBookEntryRequest
from app.modules.payroll.models import PayPayment, PayRun

MAX_DAYS = 370
FUTURE_SLACK = timedelta(minutes=5)
ENTRY_TEXT = {
    "opening": "Opening balance",
    "transfer_in": "Transfer in from head office",
    "transfer_out": "Transfer back to head office",
}


@dataclass
class _Line:
    id: str
    kind: str
    direction: str
    amount: Decimal
    currency: str
    at: datetime
    description: str
    reference: str | None
    by: str
    link: str | None


async def _lines(session: AsyncSession, site_id: str) -> list[_Line]:
    lines: list[_Line] = []
    for e in (await session.execute(select(CashBookEntry).where(CashBookEntry.site_id == site_id))).scalars():
        text = ENTRY_TEXT[e.kind] + (f": {e.note}" if e.note else "")
        direction = "out" if e.kind == "transfer_out" else "in"
        lines.append(
            _Line(e.id, e.kind, direction, e.amount, e.currency, e.occurred_at, text, e.reference,
                  e.recorded_by_name, None)
        )  # fmt: skip
    # Cash handed to people and balances they handed back (cash releases only).
    rows = await session.execute(
        select(CashEvent, CashRequest)
        .join(CashRequest, CashRequest.id == CashEvent.cash_request_id)
        .where(
            CashRequest.site_id == site_id,
            CashRequest.fulfilment == "cash_release",
            CashEvent.kind.in_(("released", "balance_returned")),
            CashEvent.amount.is_not(None),
        )
    )
    for event, request in rows.all():
        released = event.kind == "released"
        lines.append(
            _Line(
                event.id, "cash_released" if released else "balance_returned", "out" if released else "in",
                event.amount or Decimal(0), event.currency or request.currency, event.occurred_at,
                f"{'Released' if released else 'Returned'}: {request.purpose} ({request.requested_by_name})",
                None, event.actor_name, f"/cash?request={request.id}",
            )
        )  # fmt: skip
    # Salaries the cashier paid from site cash.
    pay = await session.execute(
        select(PayPayment, PayRun)
        .join(PayRun, PayRun.id == PayPayment.run_id)
        .where(PayRun.site_id == site_id, PayPayment.funding_source == "site_cash")
    )
    for p, run in pay.all():
        name = next((s["employee"]["name"] for s in run.snapshot if s["employee"]["id"] == p.employee_id), "employee")
        lines.append(
            _Line(
                p.id, "salary_paid", "out", p.amount, p.currency, p.recorded_at,
                f"Pay to {name} ({run.period_from.isoformat()} to {run.period_to.isoformat()})", p.reference,
                p.recorded_by_name, f"/pay?run={run.id}",
            )
        )  # fmt: skip
    # Supplier refunds handed to the cashier.
    refunds = await session.execute(
        select(SupplierObligation, CashRequest)
        .join(CashRequest, CashRequest.id == SupplierObligation.cash_request_id)
        .where(
            SupplierObligation.site_id == site_id,
            SupplierObligation.settlement == "refunded",
            SupplierObligation.into_site_cash.is_(True),
            SupplierObligation.amount.is_not(None),
        )
    )
    for o, request in refunds.all():
        lines.append(
            _Line(
                o.id, "refund_received", "in", o.amount or Decimal(0), o.currency, o.settled_at or o.raised_at,
                f"Refund from {o.supplier or 'the supplier'}: {request.purpose}", o.settlement_reference,
                o.settled_by_name or "", f"/cash?request={request.id}",
            )
        )  # fmt: skip
    # The opening comes first on its own moment; then time order.
    lines.sort(key=lambda x: (ensure_utc(x.at), 0 if x.kind == "opening" else 1, x.id))
    return lines


async def cash_book(session: AsyncSession, user: AuthUser, date_from: dt.date, date_to: dt.date) -> CashBook:
    if date_to <= date_from:
        raise Problem("VALIDATION_ERROR", "The period is empty.", [("to", "Must be after from")])
    if (date_to - date_from).days > MAX_DAYS:
        raise Problem("VALIDATION_ERROR", "At most a year at a time.", [("to", f"At most {MAX_DAYS} days")])
    start, _ = local_day_bounds(date_from)
    end, _ = local_day_bounds(date_to)
    lines = await _lines(session, user.site_id)
    currencies = sorted({x.currency for x in lines} | {"USD"})
    out: list[CashBookLine] = []
    balances: list[CashBookBalance] = []
    for currency in currencies:
        opening = next((x for x in lines if x.currency == currency and x.kind == "opening"), None)
        running: Decimal | None = None
        period_in = period_out = Decimal(0)
        for x in (x for x in lines if x.currency == currency):
            if opening is not None and x is opening:
                running = x.amount
            elif running is not None:
                running += x.amount if x.direction == "in" else -x.amount
            at = ensure_utc(x.at)
            if start <= at < end:
                if x.kind != "opening":
                    if x.direction == "in":
                        period_in += x.amount
                    else:
                        period_out += x.amount
                out.append(
                    CashBookLine(
                        id=x.id, kind=x.kind, direction=x.direction, amount=money(x.amount, currency),
                        occurred_at=x.at, description=x.description, reference=x.reference, recorded_by_name=x.by,
                        link=x.link, balance_after=money(running, currency) if running is not None else None,
                    )
                )  # fmt: skip
        balances.append(
            CashBookBalance(
                currency=currency, opened_at=opening.at if opening else None,
                opening=money(opening.amount, currency) if opening else None,
                balance=money(running, currency) if running is not None else None,
                period_in=money(period_in, currency), period_out=money(period_out, currency),
            )
        )  # fmt: skip
    out.sort(key=lambda x: (ensure_utc(x.occurred_at), x.id))
    return CashBook(date_from=date_from, date_to=date_to, balances=balances, lines=out)


async def record_entry(
    session: AsyncSession, user: AuthUser, body: CreateCashBookEntryRequest, *, now: datetime, app: str | None
) -> CashBookLine:
    if body.amount.value <= 0:
        raise Problem("VALIDATION_ERROR", "More than zero.", [("amount.amount", "Must be more than zero")])
    at = ensure_utc(body.occurred_at)
    if at > now + FUTURE_SLACK:
        raise Problem("VALIDATION_ERROR", "That has not happened yet.", [("occurred_at", "Cannot be in the future")])
    existing = (
        await session.execute(
            select(CashBookEntry).where(
                CashBookEntry.site_id == user.site_id, CashBookEntry.currency == body.amount.currency
            )
        )
    ).scalars()
    entries = list(existing)
    opening = next((e for e in entries if e.kind == "opening"), None)
    if body.kind == "opening" and opening is not None:
        raise Problem(
            "SEQUENCE_VIOLATION",
            f"The {body.amount.currency} opening balance was recorded by {opening.recorded_by_name}. "
            "Record a transfer in or out for any difference.",
        )
    if body.kind != "opening" and opening is None:
        raise Problem(
            "VALIDATION_ERROR",
            f"Record the {body.amount.currency} opening balance first.",
            [("kind", "Opening balance first")],
        )
    if body.kind != "opening" and opening is not None and at < ensure_utc(opening.occurred_at):
        raise Problem("VALIDATION_ERROR", "Before the opening balance.", [("occurred_at", "After the opening balance")])
    if body.kind in ("transfer_in", "transfer_out") and not body.reference:
        raise Problem("VALIDATION_ERROR", "Enter the transfer reference.", [("reference", "Bank or voucher reference")])
    entry = CashBookEntry(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, kind=body.kind, amount=body.amount.value,
        currency=body.amount.currency, occurred_at=at, reference=body.reference, note=body.note,
        recorded_by_id=user.id, recorded_by_name=user.name, recorded_at=now,
    )  # fmt: skip
    session.add(entry)
    record_audit(
        session, at=now, action=f"cash_book.{body.kind}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="cash_book_entry", target_id=entry.id,
        after=body.model_dump(mode="json"),
    )  # fmt: skip
    await session.flush()
    return CashBookLine(
        id=entry.id, kind=entry.kind, direction="out" if entry.kind == "transfer_out" else "in",
        amount=money(entry.amount, entry.currency), occurred_at=entry.occurred_at,
        description=ENTRY_TEXT[entry.kind] + (f": {entry.note}" if entry.note else ""), reference=entry.reference,
        recorded_by_name=entry.recorded_by_name, link=None, balance_after=None,
    )  # fmt: skip


async def site_cash_usd(session: AsyncSession, site_id: str) -> Decimal | None:
    """The site's USD cash now, or None before an opening balance (for the executive summary)."""
    lines = [x for x in await _lines(session, site_id) if x.currency == "USD"]
    opening = next((x for x in lines if x.kind == "opening"), None)
    if opening is None:
        return None
    running = Decimal(0)
    started = False
    for x in lines:
        if x is opening:
            started, running = True, x.amount
        elif started:
            running += x.amount if x.direction == "in" else -x.amount
    return running
