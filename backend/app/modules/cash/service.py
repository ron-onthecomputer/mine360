"""Cash requests (INV-17; mock: handlers/cash.ts, helpers.ts recomputeCash).

unexplained = released − verified receipts − returned, always reported. Nobody approves their own
request. Every step is its own event; amounts are Decimal.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import HARARE, ensure_utc, local_date
from app.core.errors import FieldError, Problem, not_found
from app.core.ids import new_id
from app.core.money import Money, money
from app.core.pagination import PageParams, paginate
from app.core.scope import assert_section, can_see_section
from app.core.storage import LocalStorage, sniff
from app.modules.budget import service as budget
from app.modules.budget.schemas import CashBudgetCheck
from app.modules.cash import approvals, deliveries, followups
from app.modules.cash.models import CashDelivery, CashEvent, CashRequest, ExchangeRate, Receipt, SplitAttempt
from app.modules.cash.schemas import (
    AmendCashRequestRequest,
    CashActionRequest,
    CashCharge,
    CashEventOut,
    CashFieldChange,
    CashLine,
    CashRequestOut,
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
from app.modules.notifications.service import notify

MAX_RECEIPT_BYTES = 5_000_000
# ADD-39: the actor of an approval within budget.
SYSTEM_ACTOR = approvals.SYSTEM_ACTOR
UrlFor = Callable[[str], str]


# --- balances and views ------------------------------------------------------------------------


def balances(row: CashRequest, receipts: Sequence[Receipt]) -> tuple[Decimal, Decimal]:
    """(verified, unexplained) — unexplained = released − verified − returned (INV-17)."""
    verified = sum((r.amount for r in receipts if r.status == "verified"), Decimal("0"))
    return verified, row.released - verified - row.returned


def recompute_state(row: CashRequest, receipts: Sequence[Receipt]) -> None:
    if row.state not in ("released", "partially_accounted", "accounted"):
        return
    verified, unexplained = balances(row, receipts)
    if verified + row.returned == 0:
        row.state = "released"
    elif unexplained <= 0:
        row.state = "accounted"
    else:
        row.state = "partially_accounted"


def receipt_view(receipt: Receipt, url_for: UrlFor) -> ReceiptOut:
    return ReceiptOut(
        id=receipt.id,
        amount=money(receipt.amount, receipt.currency),
        file_url=url_for(receipt.file_key),
        status=receipt.status,
        verified_by_name=receipt.verified_by_name,
        kind="invoice" if receipt.kind == "invoice" else "receipt",
    )


async def _children(session: AsyncSession, request_id: str) -> tuple[list[CashEvent], list[Receipt]]:
    events = list(
        (
            await session.execute(
                select(CashEvent)
                .where(CashEvent.cash_request_id == request_id)
                .order_by(CashEvent.occurred_at, CashEvent.position)
            )
        ).scalars()
    )
    receipts = list(
        (
            await session.execute(
                select(Receipt).where(Receipt.cash_request_id == request_id).order_by(Receipt.submitted_at, Receipt.id)
            )
        ).scalars()
    )
    return events, receipts


async def request_view(session: AsyncSession, row: CashRequest, url_for: UrlFor) -> CashRequestOut:
    events, receipts = await _children(session, row.id)
    delivered = await deliveries.deliveries_of(session, row.id)
    verified, unexplained = balances(row, receipts)
    return CashRequestOut(
        id=row.id,
        section_id=row.section_id,
        requested_by_name=row.requested_by_name,
        purpose=row.purpose,
        amount=money(row.amount, row.currency),
        state=row.state,
        released=money(row.released, row.currency),
        verified=money(verified, row.currency),
        returned=money(row.returned, row.currency),
        unexplained=money(unexplained, row.currency),
        events=[
            CashEventOut(
                id=e.id,
                kind=e.kind,
                amount=money(e.amount, e.currency) if e.amount is not None and e.currency else None,
                actor_name=e.actor_name,
                occurred_at=e.occurred_at,
                note=e.note,
                version=e.version,
                changes=[CashFieldChange.model_validate(c) for c in e.changes] if e.changes else None,
            )
            for e in events
        ],
        receipts=[receipt_view(r, url_for) for r in receipts],
        category=row.category,
        budget_check=CashBudgetCheck.model_validate(row.budget_check) if row.budget_check else None,
        supplier=row.supplier,
        lines=[CashLine.model_validate(x) for x in row.lines] if row.lines else None,
        charges=[CashCharge.model_validate(x) for x in row.charges] if row.charges else None,
        version=row.version,
        approval=approvals.status_of(row, events),
        fulfilment="direct_purchase" if row.fulfilment == "direct_purchase" else "cash_release",
        payment_reference=row.payment_reference,
        deliveries=[deliveries.delivery_view(d) for d in delivered],
        delivery_status=deliveries.delivery_status(row, delivered, followups.closed_quantities(row)),
        amendments=[followups.amendment_view(a) for a in row.amendments or []],
        closures=[followups.closure_view(c) for c in row.closures or []],
        obligations=[followups.obligation_view(o, row) for o in await followups.obligations_of(session, row.id)],
    )


# --- scope -------------------------------------------------------------------------------------


def can_see_cash(user: AuthUser, row: CashRequest) -> bool:
    if user.role == "employee":
        return row.requested_by_id == user.id
    return can_see_section(user, row.section_id)


async def find_cash(session: AsyncSession, user: AuthUser, request_id: str, *, lock: bool = False) -> CashRequest:
    statement = select(CashRequest).where(CashRequest.id == request_id, CashRequest.site_id == user.site_id)
    if lock:
        statement = statement.with_for_update()
    row = (await session.execute(statement)).scalar_one_or_none()
    if row is None:
        raise not_found("Cash request")
    if not can_see_cash(user, row):
        if user.role == "employee":
            raise Problem("FORBIDDEN", "This is not your cash request.")
        assert_section(user, row.section_id)
    return row


async def _add_event(
    session: AsyncSession, row: CashRequest, kind: str, user: AuthUser | None, now: datetime, amount: Decimal | None,
    note: str | None = None, *, version: int | None = None, changes: list[dict[str, str | None]] | None = None,
) -> None:  # fmt: skip
    """An event by a person, or by the System (user None: an approval within budget, ADD-39)."""
    count = len((await _children(session, row.id))[0])
    session.add(
        CashEvent(
            id=new_id(), cash_request_id=row.id, kind=kind, amount=amount,
            currency=row.currency if amount is not None else None,
            actor_id=user.id if user else SYSTEM_ACTOR, actor_name=user.name if user else "System", occurred_at=now,
            note=(note or "").strip() or None, position=count, version=version, changes=changes,
        )
    )  # fmt: skip
    row.last_activity_at = now


def _state_error(row: CashRequest, allowed: Sequence[str], action: str) -> None:
    if row.state not in allowed:
        raise Problem("SEQUENCE_VIOLATION", f"This request is {row.state.replace('_', ' ')}; you cannot {action} it.")


def _check_amount(row: CashRequest, amount: Money, field: str) -> Decimal:
    if amount.currency != row.currency:
        raise Problem("VALIDATION_ERROR", f"Use {row.currency} for this request.", [(field, f"Use {row.currency}")])
    if amount.value <= 0:
        raise Problem("VALIDATION_ERROR", "The amount must be more than zero.", [(field, "Must be more than zero")])
    return amount.value


def _fmt(value: Decimal) -> str:
    return f"{value:.2f}"


# --- reads -------------------------------------------------------------------------------------


async def list_requests(
    session: AsyncSession, user: AuthUser, params: PageParams, url_for: UrlFor, *, section_id: str | None,
    state: str | None,
) -> tuple[list[CashRequestOut], str | None]:  # fmt: skip
    statement = select(CashRequest).where(CashRequest.site_id == user.site_id)
    if user.role == "employee":
        statement = statement.where(CashRequest.requested_by_id == user.id)
    else:
        if section_id is not None:
            assert_section(user, section_id)
        if not user.site_wide:
            statement = statement.where(CashRequest.section_id.in_(user.section_ids))
    if section_id is not None:
        statement = statement.where(CashRequest.section_id == section_id)
    if state is not None:
        statement = statement.where(CashRequest.state == state)
    rows, cursor = await paginate(
        session, statement, sort=CashRequest.last_activity_at, id_column=CashRequest.id, params=params
    )
    return [await request_view(session, r, url_for) for r in rows], cursor


async def get_request(session: AsyncSession, user: AuthUser, request_id: str, url_for: UrlFor) -> CashRequestOut:
    return await request_view(session, await find_cash(session, user, request_id), url_for)


# --- commands ----------------------------------------------------------------------------------


async def create_request(
    session: AsyncSession, user: AuthUser, body: CreateCashRequestRequest, url_for: UrlFor, *, now: datetime,
    app: str | None,
) -> CashRequestOut:  # fmt: skip
    assert_section(user, body.section_id)
    if body.amount.value <= 0:
        raise Problem(
            "VALIDATION_ERROR", "The amount must be more than zero.", [("amount.amount", "Must be more than zero")]
        )
    _check_total(body.amount, body.lines, body.charges)
    # additions.md §L: salaries are paid by pay runs from the salaries line, never by a cash request.
    if body.category == "salaries":
        raise Problem("VALIDATION_ERROR", "Salaries are paid through pay runs.", [("category", "Use a pay run")])
    # ADD-64: a direct purchase pays a named supplier.
    if body.fulfilment == "direct_purchase" and not (body.supplier or "").strip():
        raise Problem("VALIDATION_ERROR", "Name the supplier for a direct purchase.", [("supplier", "Who is paid")])
    await _refuse_split(session, user, body, now=now)
    row = await open_request(
        session, user, section_id=body.section_id, requested_by_id=user.id, requested_by_name=user.name,
        requested_at=now, purpose=body.purpose, value=body.amount, category=body.category, now=now, app=app,
        supplier=body.supplier, lines=body.lines, charges=body.charges,
    )  # fmt: skip
    row.fulfilment = body.fulfilment or "cash_release"
    await session.flush()
    return await request_view(session, row, url_for)


SPLIT_NOTICE_AFTER = 5
SPLIT_NOTICE_DAYS = 30


async def _refuse_split(
    session: AsyncSession, user: AuthUser, body: CreateCashRequestRequest, *, now: datetime
) -> None:
    """ADD-62 (additions.md §L): one purchase is not split into smaller requests. A request from the same
    requester, category and supplier within 48 h of an open one that executives decide is refused, and the
    requester is told to add it to that request. The refusal is kept (committed before the error), and the
    fifth in 30 days, and every one after it, tells the executives."""
    check = await budget.check_budget(session, user.site_id, body.category, body.amount, local_date(now))
    if check.within:
        return
    existing = await approvals.open_purchase(
        session, site_id=user.site_id, requested_by_id=user.id, category=body.category, supplier=body.supplier,
        now=now,
    )  # fmt: skip
    if existing is None:
        return
    session.add(
        SplitAttempt(
            id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, user_id=user.id, user_name=user.name,
            attempted_at=now, category=body.category, supplier=(body.supplier or "").strip() or None,
            amount=body.amount.value, currency=body.amount.currency, open_request_id=existing.id,
        )
    )  # fmt: skip
    await session.flush()
    count = (
        await session.execute(
            select(func.count(SplitAttempt.id)).where(
                SplitAttempt.site_id == user.site_id, SplitAttempt.user_id == user.id,
                SplitAttempt.attempted_at > now - timedelta(days=SPLIT_NOTICE_DAYS),
            )
        )
    ).scalar_one()  # fmt: skip
    if count >= SPLIT_NOTICE_AFTER:
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_split_attempts", severity="warning",
            title=f"Split requests refused: {user.name}",
            body=(
                f"{user.name} has been refused {count} times in {SPLIT_NOTICE_DAYS} days for splitting one purchase "
                f"into smaller requests. Latest: {body.amount.amount} {body.amount.currency} "
                f'beside "{existing.purpose}".'
            ),
            link=f"/cash?request={existing.id}", recipient_role="boss", now=now,
        )  # fmt: skip
    record_audit(
        session, at=now, action="cash.split_refused", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=None, target_type="cash_request", target_id=existing.id,
        after={"amount": body.amount.amount, "currency": body.amount.currency, "attempts_30_days": count},
    )  # fmt: skip
    # The refusal is evidence: it is kept although the request itself is not created.
    await session.commit()
    message = f'Add it to "{existing.purpose}" instead: one purchase is not split into smaller requests'
    raise Problem(
        "SPLIT_PURCHASE",
        f'You asked for {existing.category} from this supplier within 48 hours ("{existing.purpose}", '
        f"{_fmt(existing.amount)} {existing.currency}). Change that request instead of making a new one.",
        [("supplier", message)],
    )


def _check_total(amount: Money, lines: Sequence[CashLine] | None, charges: Sequence[CashCharge] | None) -> None:
    """ADD-62: when items or charges are given, the amount must be their sum."""
    parts: list[CashLine | CashCharge] = [*(lines or []), *(charges or [])]
    if not parts:
        return
    if any(p.amount.currency != amount.currency for p in parts):
        raise Problem(
            "VALIDATION_ERROR", f"Use {amount.currency} for every item and charge.",
            [("amount.currency", "One currency per request")],
        )  # fmt: skip
    total = sum((p.amount.value for p in parts), Decimal("0"))
    if total != amount.value:
        raise Problem(
            "VALIDATION_ERROR", f"The total must be the items plus the charges: {_fmt(total)} {amount.currency}.",
            [("amount.amount", f"Items and charges add up to {_fmt(total)}")],
        )  # fmt: skip


def _json_parts(parts: Sequence[CashLine] | Sequence[CashCharge] | None) -> list[dict[str, object]] | None:
    return [p.model_dump(mode="json", exclude_none=True) for p in parts] if parts else None


async def open_request(
    session: AsyncSession, user: AuthUser, *, section_id: str, requested_by_id: str, requested_by_name: str,
    requested_at: datetime, purpose: str, value: Money, category: str, now: datetime, app: str | None,
    supplier: str | None = None, lines: Sequence[CashLine] | None = None, charges: Sequence[CashCharge] | None = None,
) -> CashRequest:  # fmt: skip
    """ADD-39: a cash request with its budget check. Within what remains of the category's approved
    line it is approved at once by the System (its own event, INV-17, INV-02); otherwise it waits for
    the Boss, who is told. Also used for the money of an approved crew request (ADD-11)."""
    check = await budget.check_budget(session, user.site_id, category, value, local_date(now))
    row = CashRequest(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, section_id=section_id,
        requested_by_id=requested_by_id, requested_by_name=requested_by_name, purpose=purpose.strip(),
        amount=value.value, currency=value.currency, state="approved" if check.within else "requested",
        released=Decimal("0"), returned=Decimal("0"), created_at=now, last_activity_at=now, category=category,
        budget_line_id=check.line_id, budget_check=check.model_dump(mode="json"),
        supplier=(supplier or "").strip() or None, lines=_json_parts(lines), charges=_json_parts(charges), version=1,
    )  # fmt: skip
    session.add(row)
    await session.flush()
    # ADD-60/62: who must approve, judged on the full total and the requests it is one purchase with.
    row.approval = await approvals.assess(session, row)
    session.add(
        CashEvent(
            id=new_id(), cash_request_id=row.id, kind="requested", amount=value.value, currency=value.currency,
            actor_id=requested_by_id, actor_name=requested_by_name, occurred_at=requested_at, position=0,
        )
    )  # fmt: skip
    await session.flush()
    if check.within:
        await _add_event(session, row, "approved", None, now, value.value, budget.within_note(check), version=1)
    else:
        two = " Needs two different executives." if row.approval.get("required") == 2 else ""
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_approval_needed", severity="info",
            title=f"Cash to approve: {value.amount} {value.currency}",
            body=f"{requested_by_name}: {row.purpose}. {budget.over_note(check, value)}{two}",
            link=f"/cash?request={row.id}", recipient_role="boss", now=now,
        )  # fmt: skip
    _audit(
        session, user, row, "request", now, app,
        {"amount": _fmt(value.value), "category": category, "within_budget": check.within},
    )  # fmt: skip
    await session.flush()
    return row


def _audit(
    session: AsyncSession, user: AuthUser, row: CashRequest, action: str, now: datetime, app: str | None,
    after: dict[str, object] | None = None,
) -> None:  # fmt: skip
    record_audit(
        session, at=now, action=f"cash.{action}", tenant_id=user.tenant_id, actor_id=user.id, actor_name=user.name,
        app=app, target_type="cash_request", target_id=row.id, after=after,
    )  # fmt: skip


def _approved_amount(row: CashRequest, events: Sequence[CashEvent]) -> Decimal:
    """The last approved amount (approval may lower the requested amount)."""
    for event in reversed(events):
        if event.kind == "approved" and event.amount is not None:
            return event.amount
    return row.amount


async def _approve(
    session: AsyncSession, user: AuthUser, row: CashRequest, events: Sequence[CashEvent], body: CashActionRequest,
    now: datetime,
) -> None:  # fmt: skip
    """ADD-60/61: one executive up to the limit, two different executives above it. The first approval
    is recorded and the request waits; the last one approves it. Each is told who the other was."""
    _state_error(row, ("requested",), "approve")
    if row.requested_by_id == user.id:  # INV-21
        raise Problem("FORBIDDEN", "You cannot approve your own cash request.")
    if row.approval is None or row.approval.get("blocked_reason"):
        # Not assessed yet, or waiting for a ZWG rate that may have been recorded since.
        row.approval = await approvals.assess(session, row)
        if row.approval.get("blocked_reason"):
            raise Problem("EXCHANGE_RATE_MISSING", str(row.approval["blocked_reason"]))
    given = approvals.approvals_of(row, events)
    if any(a.by_id == user.id for a in given):
        raise Problem(
            "APPROVAL_ALREADY_GIVEN",
            "You already approved this request. A different executive must give the second approval.",
        )
    required = max(int(row.approval.get("required", 1)), 1)
    amount = _check_amount(row, body.amount, "amount.amount") if body.amount else row.amount
    if amount > row.amount:
        raise Problem(
            "VALIDATION_ERROR", "You cannot approve more than was requested.",
            [("amount.amount", f"At most {_fmt(row.amount)}")],
        )  # fmt: skip
    if required > 1 and amount != row.amount:
        raise Problem(
            "VALIDATION_ERROR",
            "Two executives approve the same amount. To change it, the request is revised (a new version).",
            [("amount.amount", f"Approve {_fmt(row.amount)} or ask for a revision")],
        )
    first = given[0] if given else None
    if len(given) + 1 < required:
        await _add_event(session, row, "approval_given", user, now, amount, body.note, version=row.version)
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_second_approval_needed",
            severity="info", title=f"Second approval needed: {_fmt(row.amount)} {row.currency}",
            body=f"{row.purpose}. First approved by {user.name} at {local_clock(now)}; "
            "a different executive must approve.",
            link="/decisions", recipient_role="boss", now=now,
        )  # fmt: skip
        return
    row.state = "approved"
    await _add_event(session, row, "approved", user, now, amount, body.note, version=row.version)
    if first is not None:
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_second_approval_given",
            severity="info", title=f"Second approval given: {row.purpose}",
            body=f"{user.name} gave the second approval after {first.by_name}.", link="/decisions",
            recipient_user_id=first.by_id, now=now,
        )  # fmt: skip


def local_clock(at: datetime) -> str:
    """HH:MM at the site."""
    return ensure_utc(at).astimezone(HARARE).strftime("%H:%M")


async def act(
    session: AsyncSession,
    user: AuthUser,
    request_id: str,
    action: str,
    body: CashActionRequest,
    url_for: UrlFor,
    *,
    now: datetime,
    app: str | None,
) -> CashRequestOut:
    row = await find_cash(session, user, request_id, lock=True)
    events, receipts = await _children(session, row.id)
    if action == "approve":
        await _approve(session, user, row, events, body, now)
    elif action == "reject":
        _state_error(row, ("requested", "approved"), "reject")
        row.state = "rejected"
        await _add_event(session, row, "rejected", user, now, None, body.note)
    elif action == "release" and await followups.release_extra(session, user, row, body.reference, body.note, now):
        pass  # additions.md §L: the approved extra of a change after release.
    elif action == "release":
        _state_error(row, ("approved",), "release")
        approved = _approved_amount(row, events)
        amount = _check_amount(row, body.amount, "amount.amount") if body.amount else approved
        if amount > approved:
            raise Problem(
                "VALIDATION_ERROR",
                "You cannot release more than was approved.",
                [("amount.amount", f"At most {_fmt(approved)}")],
            )
        # ADD-64: a direct purchase is paid to the supplier, with its payment reference.
        direct = row.fulfilment == "direct_purchase"
        if direct and not body.reference:
            raise Problem(
                "VALIDATION_ERROR", "Enter the payment reference.",
                [("reference", "Bank, mobile-money or cheque reference")],
            )  # fmt: skip
        row.released = amount
        row.state = "released"
        row.payment_reference = body.reference
        note = (
            ". ".join(x for x in (f"Paid to {row.supplier or 'the supplier'}, ref {body.reference}", body.note) if x)
            if direct
            else body.note
        )
        await _add_event(session, row, "released", user, now, amount, note)
    elif action == "return-balance":
        _state_error(row, ("released", "partially_accounted"), "return a balance on")
        if body.amount is None:
            raise Problem("VALIDATION_ERROR", "Enter the amount returned.", [("amount.amount", "Required")])
        amount = _check_amount(row, body.amount, "amount.amount")
        _, unexplained = balances(row, receipts)
        if amount > unexplained:
            raise Problem(
                "VALIDATION_ERROR",
                f"Only {_fmt(unexplained)} {row.currency} is unexplained.",
                [("amount.amount", f"At most {_fmt(unexplained)}")],
            )
        row.returned = row.returned + amount
        await _add_event(session, row, "balance_returned", user, now, amount, body.note)
    elif action == "acknowledge-shortfall":
        _state_error(row, ("released", "partially_accounted"), "close")
        if row.requested_by_id == user.id:
            raise Problem("FORBIDDEN", "You received this cash: someone else acknowledges the shortfall.")
        if any(r.status == "submitted" for r in receipts):
            raise Problem("SEQUENCE_VIOLATION", "Verify or reject the waiting receipts first.")
        note = (body.note or "").strip()
        if not note:
            raise Problem("VALIDATION_ERROR", "Say why the money is short.", [("note", "A reason is required")])
        _, unexplained = balances(row, receipts)
        # ADD-06, INV-17: closing never clears the shortfall; it stays the unexplained balance.
        row.state = "closed"
        await _add_event(session, row, "shortfall_acknowledged", user, now, unexplained, note)
    else:
        raise not_found("Cash action")
    recompute_state(row, receipts)
    _audit(session, user, row, action, now, app, {"state": row.state})
    await session.flush()
    return await request_view(session, row, url_for)


async def upload_receipt(
    session: AsyncSession,
    user: AuthUser,
    request_id: str,
    *,
    data: bytes | None,
    amount_text: str | None,
    currency: str | None,
    storage: LocalStorage,
    kind: str | None = None,
    url_for: UrlFor,
    now: datetime,
    app: str | None,
) -> ReceiptOut:
    row = await find_cash(session, user, request_id, lock=True)
    _state_error(row, ("released", "partially_accounted"), "add receipts to")
    errors: list[FieldError] = []
    if not data:
        errors.append(FieldError(field="file", message="Attach a photo of the receipt"))
    amount: Decimal | None = None
    try:
        amount = Decimal(amount_text or "")
        if not amount.is_finite():
            raise InvalidOperation
    except InvalidOperation:
        errors.append(FieldError(field="amount", message="Enter the amount, e.g. 180.00"))
    if currency not in ("USD", "ZWG"):
        errors.append(FieldError(field="currency", message="USD or ZWG"))
    if kind not in (None, "", "receipt", "invoice"):
        errors.append(FieldError(field="kind", message="Receipt or invoice"))
    if errors or data is None or amount is None or currency is None:
        raise Problem("VALIDATION_ERROR", "Check the highlighted fields.", errors)
    value = _check_amount(row, money(amount, currency), "amount")
    if len(data) > MAX_RECEIPT_BYTES:
        raise Problem("VALIDATION_ERROR", "The file is too large.", [("file", "At most 5 MB")])
    sniffed = sniff(data)
    if sniffed is None:
        raise Problem("VALIDATION_ERROR", "Upload a photo (JPEG, PNG, WebP) or a PDF.", [("file", "Unsupported file")])
    receipt = Receipt(
        id=new_id(), cash_request_id=row.id, amount=value, currency=row.currency,
        file_key=storage.save(data, sniffed[1]),
        kind="invoice" if kind == "invoice" else "receipt",
        status="submitted", submitted_by_id=user.id, submitted_at=now,
    )  # fmt: skip
    session.add(receipt)
    await _add_event(session, row, "receipt_submitted", user, now, value)
    _audit(session, user, row, "receipt_submitted", now, app, {"receipt_id": receipt.id, "amount": _fmt(value)})
    await session.flush()
    return receipt_view(receipt, url_for)


async def decide_receipt(
    session: AsyncSession,
    user: AuthUser,
    receipt_id: str,
    *,
    verify: bool,
    body: ReceiptDecisionRequest,
    url_for: UrlFor,
    now: datetime,
    app: str | None,
) -> ReceiptOut:
    receipt = (
        await session.execute(select(Receipt).where(Receipt.id == receipt_id).with_for_update())
    ).scalar_one_or_none()
    row = await session.get(CashRequest, receipt.cash_request_id) if receipt else None
    if receipt is None or row is None or row.site_id != user.site_id:
        raise not_found("Receipt")
    if receipt.status != "submitted":
        raise Problem("SEQUENCE_VIOLATION", f"This receipt is already {receipt.status}.")
    _, receipts = await _children(session, row.id)
    if receipt.submitted_by_id == user.id or row.requested_by_id == user.id:
        raise Problem("FORBIDDEN", "You handed in this receipt: someone else checks it.")
    if verify:
        if body.compared is not True:
            raise Problem(
                "VALIDATION_ERROR",
                "Open the receipt and confirm you compared it with the request.",
                [("compared", "Confirm you compared the receipt")],
            )
        _, unexplained = balances(row, receipts)
        if receipt.amount > unexplained:
            raise Problem(
                "VALIDATION_ERROR", f"The receipt is more than the {_fmt(unexplained)} {row.currency} unexplained."
            )
        receipt.status = "verified"
        receipt.verified_by_name = user.name
    else:
        receipt.status = "rejected"
    receipt.decided_at = now
    await _add_event(
        session, row, "receipt_verified" if verify else "receipt_rejected", user, now, receipt.amount, body.note
    )
    await session.flush()
    recompute_state(row, (await _children(session, row.id))[1])
    _audit(
        session, user, row, "receipt_verified" if verify else "receipt_rejected", now, app, {"receipt_id": receipt.id}
    )
    await session.flush()
    return receipt_view(receipt, url_for)


# --- changes after approval (ADD-63) ------------------------------------------------------------


def _money_text(value: Decimal, currency: str) -> str:
    return f"{_fmt(value)} {currency}"


def _parts_text(parts: list[dict[str, Any]] | None) -> str | None:
    if not parts:
        return None
    return "; ".join(
        f"{p.get('description') or p.get('kind') or ''} {Decimal(str(p['amount']['amount'])):.2f}".strip()
        for p in parts
    )


async def revise_request(
    session: AsyncSession, user: AuthUser, request_id: str, body: ReviseCashRequestRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> CashRequestOut:  # fmt: skip
    """ADD-63: a material change (amount, items, charges, supplier, purpose) makes a new version that
    needs fresh approval. Earlier versions, approvals and events stay in the history (INV-17)."""
    row = await find_cash(session, user, request_id, lock=True)
    if row.state in ("released", "partially_accounted", "accounted", "closed"):
        raise Problem(
            "SEQUENCE_VIOLATION",
            "Money has already been released for this request. Ask for a change after release instead: the "
            "released money and its receipts stay as recorded.",
        )
    _state_error(row, ("requested", "approved"), "change")
    amount = body.amount or money(row.amount, row.currency)
    if amount.currency != row.currency:
        raise Problem(
            "VALIDATION_ERROR", f"Use {row.currency} for this request.", [("amount.currency", f"Use {row.currency}")]
        )
    if amount.value <= 0:
        raise Problem(
            "VALIDATION_ERROR", "The amount must be more than zero.", [("amount.amount", "Must be more than zero")]
        )
    lines = _json_parts(body.lines) if body.lines is not None else row.lines
    charges = _json_parts(body.charges) if body.charges is not None else row.charges
    _check_total(
        amount,
        [CashLine.model_validate(x) for x in lines] if lines else None,
        [CashCharge.model_validate(x) for x in charges] if charges else None,
    )
    purpose = body.purpose.strip() if body.purpose else row.purpose
    supplier = body.supplier.strip() if body.supplier is not None else row.supplier
    changes: list[dict[str, str | None]] = []

    def diff(field: str, before: str | None, after: str | None) -> None:
        if before != after:
            changes.append({"field": field, "old": before, "new": after})

    diff("amount", _money_text(row.amount, row.currency), _money_text(amount.value, amount.currency))
    diff("purpose", row.purpose, purpose)
    diff("supplier", row.supplier, supplier)
    diff("items", _parts_text(row.lines), _parts_text(lines))
    diff("charges", _parts_text(row.charges), _parts_text(charges))
    if not changes:
        raise Problem(
            "VALIDATION_ERROR", "Nothing changed. Change the amount, items, charges, supplier or purpose.",
            [("reason", "Nothing to change")],
        )  # fmt: skip
    row.version += 1
    row.amount, row.purpose, row.supplier, row.lines, row.charges = amount.value, purpose, supplier, lines, charges
    # The new version is checked against the budget again and needs fresh approval.
    if row.category:
        check = await budget.check_budget(session, user.site_id, row.category, amount, local_date(now))
        row.budget_check = check.model_dump(mode="json")
        row.budget_line_id = check.line_id
    await _add_event(
        session, row, "revised", user, now, amount.value, body.reason, version=row.version, changes=changes
    )
    row.approval = await approvals.assess(session, row)
    if row.approval["required"] == 0:
        row.state = "approved"
        await _add_event(
            session, row, "approved", None, now, amount.value, "Within budget after the change", version=row.version
        )
    else:
        row.state = "requested"
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_approval_needed", severity="info",
            title=f"Changed request to approve: {amount.amount} {amount.currency}",
            body=f"{user.name} changed {row.purpose} (version {row.version}): {body.reason.strip()}",
            link=f"/cash?request={row.id}", recipient_role="boss", now=now,
        )  # fmt: skip
    _audit(session, user, row, "revise", now, app, {"version": row.version, "changes": changes})
    await session.flush()
    return await request_view(session, row, url_for)


# --- exchange rates (ADD-62a) ---------------------------------------------------------------------


def rate_view(rate: ExchangeRate) -> ExchangeRateOut:
    return ExchangeRateOut(
        id=rate.id, date=rate.rate_date, zwg_per_usd=f"{rate.zwg_per_usd.normalize():f}", source=rate.source,
        recorded_by_name=rate.recorded_by_name, recorded_at=rate.recorded_at,
    )  # fmt: skip


async def list_rates(
    session: AsyncSession, user: AuthUser, params: PageParams
) -> tuple[list[ExchangeRateOut], str | None]:
    statement = select(ExchangeRate).where(ExchangeRate.site_id == user.site_id)
    rows, cursor = await paginate(
        session, statement, sort=ExchangeRate.recorded_at, id_column=ExchangeRate.id, params=params
    )
    return [rate_view(r) for r in rows], cursor


async def record_rate(
    session: AsyncSession, user: AuthUser, body: CreateExchangeRateRequest, *, now: datetime, app: str | None
) -> ExchangeRateOut:
    """ADD-62a: the RBZ rate for a day. Requests waiting for a rate are assessed again."""
    if body.date > local_date(now):
        raise Problem("VALIDATION_ERROR", "A rate cannot be for a future day.", [("date", "Today or earlier")])
    value = Decimal(body.zwg_per_usd)
    if value <= 0:
        raise Problem("VALIDATION_ERROR", "The rate must be more than zero.", [("zwg_per_usd", "More than 0")])
    rate = ExchangeRate(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, rate_date=body.date, zwg_per_usd=value,
        source=body.source.strip(), recorded_by_id=user.id, recorded_by_name=user.name, recorded_at=now,
    )  # fmt: skip
    session.add(rate)
    await session.flush()
    waiting = (
        await session.execute(
            select(CashRequest).where(CashRequest.site_id == user.site_id, CashRequest.state == "requested")
        )
    ).scalars()
    for row in waiting:
        if row.approval and row.approval.get("blocked_reason"):
            row.approval = await approvals.assess(session, row)
    record_audit(
        session, at=now, action="exchange_rate.record", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="exchange_rate", target_id=rate.id,
        after={"date": body.date.isoformat(), "zwg_per_usd": body.zwg_per_usd, "source": rate.source},
    )  # fmt: skip
    await session.flush()
    return rate_view(rate)


# --- deliveries (ADD-65) ---------------------------------------------------------------------------


async def record_delivery(
    session: AsyncSession, user: AuthUser, request_id: str, body: RecordDeliveryRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> CashRequestOut:  # fmt: skip
    """Goods delivered on site. Partial deliveries are allowed; never more than ordered."""
    row = await find_cash(session, user, request_id, lock=True)
    _state_error(row, ("approved", "released", "partially_accounted", "accounted", "closed"), "record a delivery on")
    totals = deliveries.line_totals(row, await deliveries.deliveries_of(session, row.id))
    errors: list[FieldError] = []
    for i, line in enumerate(body.lines):
        total = totals[line.line_index] if line.line_index < len(totals) else None
        if total is None or total.ordered is None:
            errors.append(FieldError(field=f"lines[{i}].line_index", message="No such item with a quantity"))
        elif total.delivered + line.quantity > total.ordered:
            left = deliveries.fmt_qty(total.ordered - total.delivered)
            errors.append(FieldError(field=f"lines[{i}].quantity", message=f"At most {left} still to deliver"))
    if errors:
        raise Problem("VALIDATION_ERROR", "Check the quantities delivered.", errors)
    note = (body.note or "").strip() or None
    delivery = CashDelivery(
        id=new_id(), cash_request_id=row.id, delivered_by_id=user.id, delivered_by_name=user.name, delivered_at=now,
        note=note, lines=[x.model_dump() for x in body.lines],
    )  # fmt: skip
    session.add(delivery)
    names = row.lines or []
    what = ", ".join(
        f"{deliveries.fmt_qty(x.quantity)} × {names[x.line_index].get('description', 'item')}" for x in body.lines
    )
    await _add_event(session, row, "delivered", user, now, None, ". ".join(x for x in (what, note) if x))
    await notify(
        session, tenant_id=user.tenant_id, site_id=user.site_id, kind="delivery_awaiting_receipt", severity="info",
        title=f"Delivered on site: {row.purpose}",
        body=f"{user.name} recorded a delivery; a Site manager confirms what was received.",
        link=f"/cash?request={row.id}", recipient_role="site_manager", now=now,
    )  # fmt: skip
    _audit(session, user, row, "delivery", now, app, {"delivery_id": delivery.id, "lines": what})
    await session.flush()
    return await request_view(session, row, url_for)


async def receive_delivery(
    session: AsyncSession, user: AuthUser, request_id: str, delivery_id: str, body: ReceiveDeliveryRequest,
    url_for: UrlFor, *, now: datetime, app: str | None,
) -> CashRequestOut:  # fmt: skip
    """The Site manager's check: accepted, damaged and short per item; not by whoever recorded it."""
    row = await find_cash(session, user, request_id, lock=True)
    delivery = (
        await session.execute(
            select(CashDelivery)
            .where(CashDelivery.id == delivery_id, CashDelivery.cash_request_id == row.id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if delivery is None:
        raise not_found("Delivery")
    if delivery.received_at is not None:
        raise Problem("SEQUENCE_VIOLATION", "This delivery has already been checked.")
    if delivery.delivered_by_id == user.id:
        raise Problem("FORBIDDEN", "You recorded this delivery: a different person confirms what was received.")
    errors: list[FieldError] = []
    lines: list[dict[str, float | int]] = []
    for d in delivery.lines:
        index, quantity = int(d["line_index"]), float(d["quantity"])
        position = next((i for i, x in enumerate(body.lines) if x.line_index == index), None)
        if position is None:
            errors.append(FieldError(field="lines", message=f"Check item {index + 1}"))
            continue
        given = body.lines[position]
        if given.accepted + given.damaged > quantity:
            errors.append(
                FieldError(
                    field=f"lines[{position}].accepted",
                    message=f"At most {deliveries.fmt_qty(quantity)} were delivered",
                )
            )
        short = max(quantity - given.accepted - given.damaged, 0.0)
        lines.append({"line_index": index, "accepted": given.accepted, "damaged": given.damaged, "short": short})
    if errors:
        raise Problem("VALIDATION_ERROR", "Check the quantities received.", errors)
    note = (body.note or "").strip() or None
    if any(x["damaged"] > 0 or x["short"] > 0 for x in lines) and not note:
        raise Problem(
            "VALIDATION_ERROR", "Say what is damaged or missing.",
            [("note", "A note is required when anything is damaged or short")],
        )  # fmt: skip
    delivery.received_by_id, delivery.received_by_name, delivery.received_at = user.id, user.name, now
    delivery.received_note, delivery.received_lines = note, lines
    names = row.lines or []
    what = "; ".join(
        f"{names[int(x['line_index'])].get('description', 'item')}: {deliveries.fmt_qty(float(x['accepted']))} "
        f"accepted, {deliveries.fmt_qty(float(x['damaged']))} damaged, {deliveries.fmt_qty(float(x['short']))} short"
        for x in lines
    )
    await _add_event(session, row, "received", user, now, None, ". ".join(x for x in (what, note) if x))
    _audit(session, user, row, "received", now, app, {"delivery_id": delivery.id, "lines": what})
    await session.flush()
    return await request_view(session, row, url_for)


# --- after release (additions.md §L, CQ-82) ------------------------------------------------------


async def amend_request(
    session: AsyncSession, user: AuthUser, request_id: str, body: AmendCashRequestRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> CashRequestOut:  # fmt: skip
    row = await find_cash(session, user, request_id, lock=True)
    await followups.amend(session, user, row, body, now=now, app=app)
    await session.flush()
    return await request_view(session, row, url_for)


async def decide_amendment(
    session: AsyncSession, user: AuthUser, request_id: str, amendment_id: str, body: DecisionRequest,
    url_for: UrlFor, *, approve: bool, now: datetime, app: str | None,
) -> CashRequestOut:  # fmt: skip
    row = await find_cash(session, user, request_id, lock=True)
    await followups.decide_amendment(session, user, row, amendment_id, approve=approve, body=body, now=now, app=app)
    await session.flush()
    return await request_view(session, row, url_for)


async def propose_closure(
    session: AsyncSession, user: AuthUser, request_id: str, body: ProposeClosureRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> CashRequestOut:  # fmt: skip
    row = await find_cash(session, user, request_id, lock=True)
    await followups.propose_closure(session, user, row, body, now=now, app=app)
    await session.flush()
    return await request_view(session, row, url_for)


async def decide_closure(
    session: AsyncSession, user: AuthUser, request_id: str, closure_id: str, body: DecisionRequest,
    url_for: UrlFor, *, approve: bool, now: datetime, app: str | None,
) -> CashRequestOut:  # fmt: skip
    row = await find_cash(session, user, request_id, lock=True)
    await followups.decide_closure(session, user, row, closure_id, approve=approve, body=body, now=now, app=app)
    await session.flush()
    return await request_view(session, row, url_for)


async def raise_obligation(
    session: AsyncSession, user: AuthUser, request_id: str, body: RaiseObligationRequest, url_for: UrlFor, *,
    now: datetime, app: str | None,
) -> CashRequestOut:  # fmt: skip
    row = await find_cash(session, user, request_id, lock=True)
    await followups.raise_obligation(session, user, row, body, now=now, app=app)
    await session.flush()
    return await request_view(session, row, url_for)


async def settle_obligation(
    session: AsyncSession, user: AuthUser, obligation_id: str, body: SettleObligationRequest, *, now: datetime,
    app: str | None,
) -> SupplierObligationOut:  # fmt: skip
    o, row = await followups.settle_obligation(session, user, obligation_id, body, now=now, app=app)
    await session.flush()
    return followups.obligation_view(o, row)


async def waive_obligation(
    session: AsyncSession, user: AuthUser, obligation_id: str, body: WaiveObligationRequest, *, now: datetime,
    app: str | None,
) -> SupplierObligationOut:  # fmt: skip
    o, row = await followups.waive_obligation(session, user, obligation_id, body, now=now, app=app)
    await session.flush()
    return followups.obligation_view(o, row)
