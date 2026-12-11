"""Who must approve cash outside the budget (ADD-60…62a, CQ-72; mock: packages/mocks/src/approvals.ts).

- Within an approved budget line nobody does: the System approves (ADD-39), required 0.
- Otherwise the full total in USD decides: up to the limit one executive, above it two different
  executives (any two; there is no lead executive).
- One purchase is never split (ADD-62, additions.md §L): a new request from the same requester,
  category and supplier within 48 hours of an open one is refused (`open_purchase`); the requester adds
  it to the open request instead. The fifth refusal in 30 days tells the executives.
- A ZWG amount is assessed at the RBZ rate recorded for its day or the 6 days before; with none, the
  request cannot be approved until a rate is recorded (ADD-62a).

The assessment is stored on the request (JSON); the approvals are the request's own approval events
for its current version, so the history stays in one append-only place (INV-17, ADD-67).
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import local_date
from app.core.config import get_settings
from app.core.money import CENT
from app.modules.cash.models import CashEvent, CashRequest, ExchangeRate
from app.modules.cash.schemas import CashApproval, CashApprovalStatus

SPLIT_WINDOW = timedelta(hours=48)
RATE_MAX_AGE_DAYS = 7
APPROVAL_KINDS = ("approval_given", "approved")
SYSTEM_ACTOR = "system"


def limit_usd() -> Decimal:
    return get_settings().approval_two_executives_above_usd


def _usd(value: Decimal | None) -> dict[str, str] | None:
    return None if value is None else {"amount": f"{value:.2f}", "currency": "USD"}


async def rate_for(session: AsyncSession, site_id: str, day: date) -> ExchangeRate | None:
    """The newest rate recorded for `day` or the 6 days before it."""
    oldest = day - timedelta(days=RATE_MAX_AGE_DAYS - 1)
    return (
        await session.execute(
            select(ExchangeRate)
            .where(ExchangeRate.site_id == site_id, ExchangeRate.rate_date <= day, ExchangeRate.rate_date >= oldest)
            .order_by(ExchangeRate.rate_date.desc(), ExchangeRate.recorded_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def in_usd(
    session: AsyncSession, site_id: str, amount: Decimal, currency: str, day: date
) -> tuple[Decimal | None, ExchangeRate | None]:
    """USD as is; ZWG at the day's rate, to the cent; (None, None) without a rate."""
    if currency == "USD":
        return amount, None
    rate = await rate_for(session, site_id, day)
    if rate is None:
        return None, None
    return (amount / rate.zwg_per_usd).quantize(CENT, rounding=ROUND_HALF_UP), rate


OPEN_STATES = ("requested", "approved", "released", "partially_accounted")


async def open_purchase(
    session: AsyncSession, *, site_id: str, requested_by_id: str, category: str, supplier: str | None, now: datetime
) -> CashRequest | None:
    """ADD-62: the open request this one would split: same requester, category and supplier within 48 h,
    still open, and decided by executives (within-budget spending is capped by its line). Without a named
    supplier there is no "same supplier", so nothing is refused."""
    if not (supplier or "").strip():
        return None
    key = func.lower(func.trim(func.coalesce(CashRequest.supplier, "")))
    rows = (
        await session.execute(
            select(CashRequest)
            .where(
                CashRequest.site_id == site_id,
                CashRequest.state.in_(OPEN_STATES),
                CashRequest.requested_by_id == requested_by_id,
                CashRequest.category == category,
                key == (supplier or "").strip().lower(),
                CashRequest.created_at >= now - SPLIT_WINDOW,
            )
            .order_by(CashRequest.created_at.desc(), CashRequest.id)
        )
    ).scalars()
    return next((r for r in rows if (r.approval or {}).get("required", 1) > 0), None)


async def assess(session: AsyncSession, row: CashRequest) -> dict[str, Any]:
    """The approval assessment of the request's current version (stored as JSON on the request)."""
    day = local_date(row.created_at)
    total, rate = await in_usd(session, row.site_id, row.amount, row.currency, day)
    rate_json = (
        None
        if rate is None
        else {
            "zwg_per_usd": f"{rate.zwg_per_usd.normalize():f}",
            "date": rate.rate_date.isoformat(),
            "source": rate.source,
        }
    )
    limit = limit_usd()
    check = row.budget_check or {}
    if check.get("within"):
        return {
            "required": 0, "reason": "within_budget", "limit_usd": _usd(limit), "total_usd": _usd(total),
            "combined_total_usd": _usd(total), "combined_with": [], "rate": rate_json, "blocked_reason": None,
        }  # fmt: skip
    blocked = (
        f"No ZWG rate recorded for {day.isoformat()} or the 6 days before: the cashier or an executive records the "
        "RBZ rate first."
        if total is None
        else None
    )
    return {
        "required": 2 if total is not None and total > limit else 1,
        "reason": "over_budget" if check.get("budget") else "unplanned",
        "limit_usd": _usd(limit),
        "total_usd": _usd(total),
        "combined_total_usd": _usd(total),
        "combined_with": [],
        "rate": rate_json,
        "blocked_reason": blocked,
    }


def approvals_of(row: CashRequest, events: Sequence[CashEvent]) -> list[CashApproval]:
    """The approvals of the current version, first first (approval events by a person)."""
    return [
        CashApproval(by_id=e.actor_id, by_name=e.actor_name, at=e.occurred_at, version=e.version or 1)
        for e in events
        if e.kind in APPROVAL_KINDS and e.actor_id != SYSTEM_ACTOR and (e.version or 1) == row.version
    ]


def status_of(row: CashRequest, events: Sequence[CashEvent]) -> CashApprovalStatus | None:
    """The wire status: the stored assessment plus the current version's approvals."""
    if row.approval is None:
        return None
    approvals = [] if row.approval.get("required") == 0 else approvals_of(row, events)
    return CashApprovalStatus.model_validate({**row.approval, "approvals": [a.model_dump() for a in approvals]})
