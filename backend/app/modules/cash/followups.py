"""What happens to a request after its money is out (additions.md §L, CQ-82; mock: packages/mocks/src/followups.ts).

- **Changes after release.** The released amount stays. A linked amendment on the same request shows
  the extra amount and the new total; the extra is approved at the level of the new total (one
  executive up to the limit, two above), or by the System when the extra fits what remains of the
  request's own budget line. Only then does the cashier release the extra.
- **Goods that will never arrive.** The Site manager proposes closing the outstanding quantity with a
  reason; an executive (never the proposer) approves the financial closure. Partial deliveries stay.
- **Supplier obligations.** A replacement, refund or credit the supplier owes stays open until it is
  settled, or waived by an executive with a reason. A closing note never clears it. A refund handed to
  the cashier goes into site cash.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date
from app.core.errors import FieldError, Problem, not_found
from app.core.ids import new_id
from app.core.money import CENT, Money, money
from app.core.pagination import PageParams, paginate
from app.modules.budget import service as budget
from app.modules.cash import approvals, deliveries
from app.modules.cash.models import CashEvent, CashRequest, SupplierObligation
from app.modules.cash.schemas import (
    AmendCashRequestRequest,
    AmendmentApproval,
    CashAmendment,
    CashCharge,
    CashClosure,
    CashLine,
    ClosureLine,
    DecisionRequest,
    ProposeClosureRequest,
    RaiseObligationRequest,
    SettleObligationRequest,
    SupplierObligationOut,
    WaiveObligationRequest,
)
from app.modules.notifications.service import notify

UrlFor = Callable[[str], str]
RELEASED_STATES = ("released", "partially_accounted", "accounted")
COUNTED_AMENDMENTS = ("approved", "released")


def _fmt(value: Decimal) -> str:
    return f"{value:.2f}"


def _note(value: str | None) -> str | None:
    return (value or "").strip() or None


# --- views -------------------------------------------------------------------------------------


def amendment_view(a: dict[str, Any]) -> CashAmendment:
    currency = a["extra"]["currency"]
    return CashAmendment(
        id=a["id"], version=a["version"], extra=money(Decimal(a["extra"]["amount"]), currency),
        new_total=money(Decimal(a["new_total"]), currency), reason=a["reason"],
        lines=[CashLine.model_validate(x) for x in a["lines"]] if a.get("lines") else None,
        charges=[CashCharge.model_validate(x) for x in a["charges"]] if a.get("charges") else None,
        requested_by_name=a["requested_by_name"], requested_at=a["requested_at"], status=a["status"],
        approvals_required=a["required"],
        approvals=[AmendmentApproval(by_name=x["by_name"], at=x["at"]) for x in a.get("approvals", [])],
        total_usd=money(Decimal(a["total_usd"]), "USD") if a.get("total_usd") is not None else None,
        within_budget=a["required"] == 0, decided_by_name=a.get("decided_by_name"), decided_at=a.get("decided_at"),
        decision_note=a.get("decision_note"),
    )  # fmt: skip


def closure_view(c: dict[str, Any]) -> CashClosure:
    value = c.get("value")
    return CashClosure(
        id=c["id"], lines=[ClosureLine.model_validate(x) for x in c["lines"]], reason=c["reason"],
        value=money(Decimal(value["amount"]), value["currency"]) if value else None,
        proposed_by_name=c["proposed_by_name"], proposed_at=c["proposed_at"], status=c["status"],
        decided_by_name=c.get("decided_by_name"), decided_at=c.get("decided_at"),
        decision_note=c.get("decision_note"),
    )  # fmt: skip


def obligation_view(o: SupplierObligation, row: CashRequest) -> SupplierObligationOut:
    lines = row.lines or []
    item = lines[o.line_index].get("description") if o.line_index is not None and o.line_index < len(lines) else None
    return SupplierObligationOut(
        id=o.id, cash_request_id=o.cash_request_id, purpose=row.purpose, supplier=o.supplier, kind=o.kind,
        line_index=o.line_index, item=item, quantity=o.quantity,
        amount=money(o.amount, o.currency) if o.amount is not None else None, reason=o.reason, status=o.status,
        raised_by_name=o.raised_by_name, raised_at=o.raised_at, settlement=o.settlement,
        settled_by_name=o.settled_by_name, settled_at=o.settled_at, settlement_note=o.settlement_note,
        settlement_reference=o.settlement_reference, into_site_cash=o.into_site_cash,
    )  # fmt: skip


async def obligations_of(session: AsyncSession, request_id: str) -> list[SupplierObligation]:
    return list(
        (
            await session.execute(
                select(SupplierObligation)
                .where(SupplierObligation.cash_request_id == request_id)
                .order_by(SupplierObligation.raised_at, SupplierObligation.id)
            )
        ).scalars()
    )


def closed_quantities(row: CashRequest) -> dict[int, float]:
    """Quantities closed by an approved closure, per item."""
    closed: dict[int, float] = {}
    for c in row.closures or []:
        if c["status"] == "approved":
            for x in c["lines"]:
                closed[int(x["line_index"])] = closed.get(int(x["line_index"]), 0.0) + float(x["quantity"])
    return closed


def amendment_extras(row: CashRequest) -> Decimal:
    """What approved changes added: counts against the request's budget line with its approval."""
    return sum(
        (Decimal(a["extra"]["amount"]) for a in row.amendments or [] if a["status"] in COUNTED_AMENDMENTS),
        Decimal(0),
    )


def pending_amendment(row: CashRequest) -> dict[str, Any] | None:
    if not row.amendments:
        return None
    a = row.amendments[-1]
    return a if a["status"] in ("requested", "approved") else None


# --- helpers -----------------------------------------------------------------------------------


async def _event(
    session: AsyncSession, row: CashRequest, kind: str, user: AuthUser | None, now: datetime,
    amount: Decimal | None, note: str | None,
) -> None:  # fmt: skip
    count = (await session.execute(select(CashEvent.id).where(CashEvent.cash_request_id == row.id))).all()
    session.add(
        CashEvent(
            id=new_id(), cash_request_id=row.id, kind=kind, amount=amount,
            currency=row.currency if amount is not None else None,
            actor_id=user.id if user else approvals.SYSTEM_ACTOR, actor_name=user.name if user else "System",
            occurred_at=now, note=_note(note), position=len(count),
        )
    )  # fmt: skip
    row.last_activity_at = now


def _audit(session: AsyncSession, user: AuthUser, row: CashRequest, action: str, now: datetime, app: str | None,
           after: dict[str, object]) -> None:  # fmt: skip
    record_audit(
        session, at=now, action=f"cash.{action}", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="cash_request", target_id=row.id, after=after,
    )  # fmt: skip


def _replace(items: list[dict[str, Any]] | None, item: dict[str, Any]) -> list[dict[str, Any]]:
    """A new list (so the JSONB change is saved) with the item replaced by id."""
    return [item if x["id"] == item["id"] else x for x in items or []]


def _parts(parts: Sequence[CashLine] | Sequence[CashCharge] | None) -> list[dict[str, Any]] | None:
    return [p.model_dump(mode="json", exclude_none=True) for p in parts] if parts else None


# --- changes after release -----------------------------------------------------------------------


async def amend(
    session: AsyncSession, user: AuthUser, row: CashRequest, body: AmendCashRequestRequest, *, now: datetime,
    app: str | None,
) -> None:  # fmt: skip
    if row.state not in RELEASED_STATES:
        raise Problem(
            "SEQUENCE_VIOLATION",
            "Changes after release are for released money. Before release, change the request itself (a new version).",
        )
    if pending_amendment(row) is not None:
        raise Problem("SEQUENCE_VIOLATION", "A change is already waiting: it is decided and released first.")
    extra = body.extra
    if extra.currency != row.currency:
        raise Problem("VALIDATION_ERROR", f"Use {row.currency}.", [("extra.currency", f"Use {row.currency}")])
    if extra.value <= 0:
        raise Problem("VALIDATION_ERROR", "The extra must be more than zero.", [("extra.amount", "More than zero")])
    parts: list[CashLine | CashCharge] = [*(body.lines or []), *(body.charges or [])]
    if parts:
        total = sum((p.amount.value for p in parts), Decimal(0))
        if any(p.amount.currency != extra.currency for p in parts) or total != extra.value:
            raise Problem(
                "VALIDATION_ERROR", "The extra must be its items plus its charges.",
                [("extra.amount", f"Items and charges add up to {_fmt(total)}")],
            )  # fmt: skip
    new_total = row.amount + extra.value
    # Within what remains of the request's own budget line the System approves; otherwise the new total
    # decides one or two executives (additions.md §L).
    within = False
    if row.budget_line_id is not None and row.category:
        check = await budget.check_budget(session, row.site_id, row.category, extra, local_date(now))
        within = check.within and check.line_id == row.budget_line_id
    total_usd, _ = await approvals.in_usd(session, row.site_id, new_total, row.currency, local_date(now))
    required = 0 if within else 2 if total_usd is None or total_usd > approvals.limit_usd() else 1
    version = len(row.amendments or []) + 1
    amendment: dict[str, Any] = {
        "id": new_id(), "version": version, "extra": {"amount": _fmt(extra.value), "currency": extra.currency},
        "new_total": _fmt(new_total), "reason": body.reason.strip(), "lines": _parts(body.lines),
        "charges": _parts(body.charges), "requested_by_id": user.id, "requested_by_name": user.name,
        "requested_at": now.isoformat(), "status": "requested", "required": required, "approvals": [],
        "total_usd": _fmt(total_usd) if total_usd is not None else None, "decided_by_name": None,
        "decided_at": None, "decision_note": None,
    }  # fmt: skip
    row.amendments = [*(row.amendments or []), amendment]
    await _event(
        session, row, "amendment_requested", user, now, extra.value,
        f"Change {version}: +{_fmt(extra.value)} {row.currency}, new total {_fmt(new_total)}. {body.reason.strip()}",
    )  # fmt: skip
    if within:
        await _approve_amendment(session, None, row, amendment, now, "Within budget")
    else:
        two = " Needs two different executives." if required == 2 else ""
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_amendment_needs_approval",
            severity="info", title=f"Change after release: +{_fmt(extra.value)} {row.currency}",
            body=f"{user.name}: {row.purpose}. New total {_fmt(new_total)} {row.currency}.{two}",
            link=f"/cash?request={row.id}", recipient_role="boss", now=now,
        )  # fmt: skip
    _audit(session, user, row, "amend", now, app, {"extra": _fmt(extra.value), "new_total": _fmt(new_total)})


async def _approve_amendment(
    session: AsyncSession, user: AuthUser | None, row: CashRequest, a: dict[str, Any], now: datetime,
    note: str | None,
) -> None:  # fmt: skip
    a = {**a, "status": "approved", "decided_by_name": user.name if user else "System", "decided_at": now.isoformat(),
         "decision_note": _note(note)}  # fmt: skip
    row.amendments = _replace(row.amendments, a)
    row.amount = Decimal(a["new_total"])
    if a.get("lines"):
        row.lines = [*(row.lines or []), *a["lines"]]
    if a.get("charges"):
        row.charges = [*(row.charges or []), *a["charges"]]
    await _event(session, row, "amendment_approved", user, now, Decimal(a["extra"]["amount"]), note)


async def decide_amendment(
    session: AsyncSession, user: AuthUser, row: CashRequest, amendment_id: str, *, approve: bool,
    body: DecisionRequest, now: datetime, app: str | None,
) -> None:  # fmt: skip
    a = next((x for x in row.amendments or [] if x["id"] == amendment_id), None)
    if a is None:
        raise not_found("Change")
    if a["status"] != "requested":
        raise Problem("SEQUENCE_VIOLATION", f"This change is already {a['status']}.")
    # INV-21: whoever asked for the change, or for the money, never decides it.
    if user.id in (a["requested_by_id"], row.requested_by_id):
        raise Problem("FORBIDDEN", "You asked for this: a different executive decides it.")
    if not approve:
        note = _note(body.note)
        if note is None:
            raise Problem("VALIDATION_ERROR", "Say why.", [("note", "A reason is required")])
        row.amendments = _replace(
            row.amendments,
            {**a, "status": "rejected", "decided_by_name": user.name, "decided_at": now.isoformat(),
             "decision_note": note},
        )  # fmt: skip
        await _event(session, row, "amendment_rejected", user, now, None, note)
        _audit(session, user, row, "amendment_rejected", now, app, {"amendment": a["id"]})
        return
    given = a.get("approvals", [])
    if any(x["by_id"] == user.id for x in given):
        raise Problem("APPROVAL_ALREADY_GIVEN", "You approved this change: a different executive gives the second.")
    a = {**a, "approvals": [*given, {"by_id": user.id, "by_name": user.name, "at": now.isoformat()}]}
    if len(a["approvals"]) < a["required"]:
        row.amendments = _replace(row.amendments, a)
        await _event(session, row, "amendment_approval_given", user, now, Decimal(a["extra"]["amount"]), body.note)
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_amendment_second_approval",
            severity="info", title="Change after release: second approval needed",
            body=f"{row.purpose}. First approved by {user.name}; a different executive must approve.",
            link=f"/cash?request={row.id}", recipient_role="boss", now=now,
        )  # fmt: skip
    else:
        await _approve_amendment(session, user, row, a, now, body.note)
    _audit(session, user, row, "amendment_approved", now, app, {"amendment": a["id"]})


async def release_extra(
    session: AsyncSession, user: AuthUser, row: CashRequest, reference: str | None, note: str | None, now: datetime
) -> bool:
    """The cashier releases an approved change's extra. False when there is none to release."""
    a = pending_amendment(row)
    if a is None or row.state not in RELEASED_STATES:
        return False
    if a["status"] != "approved":
        raise Problem("SEQUENCE_VIOLATION", "The change waits for approval before its money is released.")
    if row.fulfilment == "direct_purchase" and not reference:
        raise Problem(
            "VALIDATION_ERROR",
            "Enter the payment reference.",
            [("reference", "Bank, mobile-money or cheque reference")],
        )
    extra = Decimal(a["extra"]["amount"])
    row.released = row.released + extra
    row.amendments = _replace(row.amendments, {**a, "status": "released"})
    text = f"Extra for change {a['version']}: {a['reason']}"
    if reference:
        text += f". Ref {reference}"
    await _event(session, row, "released", user, now, extra, ". ".join(x for x in (text, _note(note)) if x))
    return True


# --- goods that will never arrive -----------------------------------------------------------------


def _line_value(row: CashRequest, index: int, quantity: float) -> Decimal | None:
    line = (row.lines or [])[index]
    ordered = line.get("quantity")
    if not ordered:
        return None
    unit = Decimal(str(line["amount"]["amount"])) / Decimal(str(ordered))
    return (unit * Decimal(str(quantity))).quantize(CENT, rounding=ROUND_HALF_UP)


async def propose_closure(
    session: AsyncSession, user: AuthUser, row: CashRequest, body: ProposeClosureRequest, *, now: datetime,
    app: str | None,
) -> None:  # fmt: skip
    if row.state in ("requested", "rejected"):
        raise Problem("SEQUENCE_VIOLATION", "Nothing is ordered yet: reject or change the request instead.")
    if any(c["status"] == "proposed" for c in row.closures or []):
        raise Problem("SEQUENCE_VIOLATION", "A closure is already waiting for an executive.")
    totals = deliveries.line_totals(row, await deliveries.deliveries_of(session, row.id))
    closed = closed_quantities(row)
    errors: list[FieldError] = []
    for i, x in enumerate(body.lines):
        t = totals[x.line_index] if x.line_index < len(totals) else None
        if t is None or t.ordered is None:
            errors.append(FieldError(field=f"lines[{i}].line_index", message="No such item with a quantity"))
            continue
        outstanding = t.ordered - t.accepted - closed.get(x.line_index, 0.0)
        if x.quantity > outstanding + 1e-9:
            errors.append(
                FieldError(
                    field=f"lines[{i}].quantity", message=f"At most {deliveries.fmt_qty(outstanding)} outstanding"
                )
            )
    if errors:
        raise Problem("VALIDATION_ERROR", "Check the quantities to close.", errors)
    values = [_line_value(row, x.line_index, x.quantity) for x in body.lines]
    value = sum((v for v in values if v is not None), Decimal(0)) if any(v is not None for v in values) else None
    closure: dict[str, Any] = {
        "id": new_id(), "lines": [x.model_dump() for x in body.lines], "reason": body.reason.strip(),
        "value": {"amount": _fmt(value), "currency": row.currency} if value is not None else None,
        "proposed_by_id": user.id, "proposed_by_name": user.name, "proposed_at": now.isoformat(),
        "status": "proposed", "decided_by_name": None, "decided_at": None, "decision_note": None,
    }  # fmt: skip
    row.closures = [*(row.closures or []), closure]
    names = row.lines or []
    what = ", ".join(f"{deliveries.fmt_qty(x.quantity)} × {names[x.line_index].get('description')}" for x in body.lines)
    await _event(session, row, "closure_proposed", user, now, value, f"{what}: {body.reason.strip()}")
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_closure_proposed", severity="info",
        title=f"Close undelivered goods: {row.purpose}", body=f"{user.name} proposes closing {what}.",
        link=f"/cash?request={row.id}", recipient_role="boss", now=now,
    )  # fmt: skip
    _audit(session, user, row, "closure_proposed", now, app, {"lines": what})


async def decide_closure(
    session: AsyncSession, user: AuthUser, row: CashRequest, closure_id: str, *, approve: bool,
    body: DecisionRequest, now: datetime, app: str | None,
) -> None:  # fmt: skip
    c = next((x for x in row.closures or [] if x["id"] == closure_id), None)
    if c is None:
        raise not_found("Closure")
    if c["status"] != "proposed":
        raise Problem("SEQUENCE_VIOLATION", f"This closure is already {c['status']}.")
    if c["proposed_by_id"] == user.id:  # INV-21
        raise Problem("FORBIDDEN", "You proposed this closure: an executive who did not decides it.")
    note = _note(body.note)
    if not approve and note is None:
        raise Problem("VALIDATION_ERROR", "Say why.", [("note", "A reason is required")])
    status = "approved" if approve else "rejected"
    row.closures = _replace(
        row.closures,
        {**c, "status": status, "decided_by_name": user.name, "decided_at": now.isoformat(), "decision_note": note},
    )  # fmt: skip
    await _event(session, row, f"closure_{status}", user, now, None, note)
    value = c.get("value")
    if approve and value and row.fulfilment == "direct_purchase" and row.released > 0:
        # Paid to the supplier for goods that will not come: the supplier owes the money back.
        session.add(
            SupplierObligation(
                id=new_id(), tenant_id=row.tenant_id, site_id=row.site_id, cash_request_id=row.id,
                supplier=row.supplier, kind="refund", amount=Decimal(value["amount"]), currency=row.currency,
                reason=f"Paid for goods closed as not delivered: {c['reason']}", status="open", raised_by_id=user.id,
                raised_by_name=user.name, raised_at=now,
            )
        )  # fmt: skip
    _audit(session, user, row, f"closure_{status}", now, app, {"closure": c["id"]})


# --- supplier obligations ----------------------------------------------------------------------------


async def raise_obligation(
    session: AsyncSession, user: AuthUser, row: CashRequest, body: RaiseObligationRequest, *, now: datetime,
    app: str | None,
) -> None:  # fmt: skip
    if row.state in ("requested", "rejected"):
        raise Problem("SEQUENCE_VIOLATION", "Nothing is paid or ordered yet.")
    amount: Decimal | None = None
    if body.kind == "replacement":
        if body.line_index is None or body.quantity is None:
            raise Problem(
                "VALIDATION_ERROR", "Say which item and how many.",
                [("line_index" if body.line_index is None else "quantity", "Required for a replacement")],
            )  # fmt: skip
        if body.line_index >= len(row.lines or []):
            raise Problem("VALIDATION_ERROR", "No such item.", [("line_index", "No such item")])
    else:
        if body.amount is None:
            raise Problem(
                "VALIDATION_ERROR", "How much is owed?", [("amount.amount", "Required for a refund or credit")]
            )
        if body.amount.currency != row.currency or body.amount.value <= 0:
            raise Problem("VALIDATION_ERROR", f"A {row.currency} amount above zero.", [("amount.amount", "Check")])
        if body.amount.value > row.amount:
            raise Problem(
                "VALIDATION_ERROR", "More than the request.", [("amount.amount", f"At most {_fmt(row.amount)}")]
            )
        amount = body.amount.value
    obligation = SupplierObligation(
        id=new_id(), tenant_id=row.tenant_id, site_id=row.site_id, cash_request_id=row.id, supplier=row.supplier,
        kind=body.kind, line_index=body.line_index if body.kind == "replacement" else None,
        quantity=body.quantity if body.kind == "replacement" else None, amount=amount, currency=row.currency,
        reason=body.reason.strip(), status="open", raised_by_id=user.id, raised_by_name=user.name, raised_at=now,
    )  # fmt: skip
    session.add(obligation)
    await _event(session, row, "obligation_raised", user, now, amount, f"{body.kind}: {body.reason.strip()}")
    _audit(session, user, row, "obligation_raised", now, app, {"kind": body.kind})


async def _find_obligation(session: AsyncSession, user: AuthUser, obligation_id: str) -> SupplierObligation:
    o = await session.get(SupplierObligation, obligation_id, with_for_update=True)
    if o is None or o.site_id != user.site_id:
        raise not_found("Supplier obligation")
    if o.status != "open":
        raise Problem("SEQUENCE_VIOLATION", f"Already {o.status}.")
    return o


async def settle_obligation(
    session: AsyncSession, user: AuthUser, obligation_id: str, body: SettleObligationRequest, *, now: datetime,
    app: str | None,
) -> tuple[SupplierObligation, CashRequest]:  # fmt: skip
    o = await _find_obligation(session, user, obligation_id)
    row = await session.get(CashRequest, o.cash_request_id, with_for_update=True)
    assert row is not None
    expected = {"replacement": "replaced", "refund": "refunded", "credit": "credited"}[o.kind]
    # A refund may come as a credit note and the other way round; a replacement only as goods.
    allowed = {"replaced"} if o.kind == "replacement" else {"refunded", "credited"}
    if body.settlement not in allowed:
        raise Problem("VALIDATION_ERROR", f"This is settled as {expected}.", [("settlement", f"Use {expected}")])
    # Goods are checked by the Site manager; money by the cashier.
    if body.settlement == "replaced" and not user.has("delivery.receive"):
        raise Problem("FORBIDDEN", "A Site manager confirms a replacement was received.")
    if body.settlement != "replaced" and not user.has("cash.release"):
        raise Problem("FORBIDDEN", "The cashier records a refund or a credit.")
    if body.settlement == "refunded" and not body.reference and not body.into_site_cash:
        raise Problem(
            "VALIDATION_ERROR", "How was it refunded?", [("reference", "A reference, or tick 'handed to the cashier'")]
        )
    o.status, o.settlement, o.settled_by_name, o.settled_at = "settled", body.settlement, user.name, now
    o.settlement_note, o.settlement_reference = _note(body.note), body.reference
    o.into_site_cash = body.settlement == "refunded" and body.into_site_cash
    await _event(session, row, "obligation_settled", user, now, o.amount, f"{body.settlement}. {body.note or ''}")
    _audit(session, user, row, "obligation_settled", now, app, {"obligation": o.id, "settlement": body.settlement})
    return o, row


async def waive_obligation(
    session: AsyncSession, user: AuthUser, obligation_id: str, body: WaiveObligationRequest, *, now: datetime,
    app: str | None,
) -> tuple[SupplierObligation, CashRequest]:  # fmt: skip
    o = await _find_obligation(session, user, obligation_id)
    row = await session.get(CashRequest, o.cash_request_id, with_for_update=True)
    assert row is not None
    if o.raised_by_id == user.id:  # INV-21
        raise Problem("FORBIDDEN", "You raised this: a different executive waives it.")
    o.status, o.settlement, o.settled_by_name, o.settled_at = "waived", "waived", user.name, now
    o.settlement_note = body.reason.strip()
    await _event(session, row, "obligation_waived", user, now, o.amount, body.reason)
    _audit(session, user, row, "obligation_waived", now, app, {"obligation": o.id})
    return o, row


async def list_obligations(
    session: AsyncSession, user: AuthUser, params: PageParams, *, status: str | None
) -> tuple[list[SupplierObligationOut], str | None]:
    statement = select(SupplierObligation).where(SupplierObligation.site_id == user.site_id)
    if status is not None:
        statement = statement.where(SupplierObligation.status == status)
    rows, cursor = await paginate(
        session, statement, sort=SupplierObligation.raised_at, id_column=SupplierObligation.id, params=params
    )
    out: list[SupplierObligationOut] = []
    for o in rows:
        request = await session.get(CashRequest, o.cash_request_id)
        assert request is not None
        out.append(obligation_view(o, request))
    return out, cursor


async def open_obligations_total(session: AsyncSession, site_id: str, currency: str = "USD") -> tuple[int, Money]:
    rows = list(
        (
            await session.execute(
                select(SupplierObligation).where(
                    SupplierObligation.site_id == site_id, SupplierObligation.status == "open"
                )
            )
        ).scalars()
    )
    total = sum((o.amount for o in rows if o.amount is not None and o.currency == currency), Decimal(0))
    return len(rows), money(total, currency)
