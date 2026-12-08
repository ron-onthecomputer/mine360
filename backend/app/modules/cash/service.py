"""Cash requests (INV-17; mock: handlers/cash.ts, helpers.ts recomputeCash).

unexplained = released − verified receipts − returned, always reported. Nobody approves their own
request. Every step is its own event; amounts are Decimal.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import datetime
from decimal import Decimal, InvalidOperation

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date
from app.core.errors import FieldError, Problem, not_found
from app.core.ids import new_id
from app.core.money import Money, money
from app.core.pagination import PageParams, paginate
from app.core.scope import assert_section, can_see_section
from app.core.storage import LocalStorage, sniff
from app.modules.budget import service as budget
from app.modules.budget.schemas import CashBudgetCheck
from app.modules.cash.models import CashEvent, CashRequest, Receipt
from app.modules.cash.schemas import (
    CashActionRequest,
    CashEventOut,
    CashRequestOut,
    CreateCashRequestRequest,
    ReceiptDecisionRequest,
    ReceiptOut,
)
from app.modules.notifications.service import notify

MAX_RECEIPT_BYTES = 5_000_000
# ADD-39: the actor of an approval within budget.
SYSTEM_ACTOR = "system"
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
            )
            for e in events
        ],
        receipts=[receipt_view(r, url_for) for r in receipts],
        category=row.category,
        budget_check=CashBudgetCheck.model_validate(row.budget_check) if row.budget_check else None,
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
    note: str | None = None,
) -> None:  # fmt: skip
    """An event by a person, or by the System (user None: an approval within budget, ADD-39)."""
    count = len((await _children(session, row.id))[0])
    session.add(
        CashEvent(
            id=new_id(), cash_request_id=row.id, kind=kind, amount=amount,
            currency=row.currency if amount is not None else None,
            actor_id=user.id if user else SYSTEM_ACTOR, actor_name=user.name if user else "System", occurred_at=now,
            note=(note or "").strip() or None, position=count,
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
    row = await open_request(
        session, user, section_id=body.section_id, requested_by_id=user.id, requested_by_name=user.name,
        requested_at=now, purpose=body.purpose, value=body.amount, category=body.category, now=now, app=app,
    )  # fmt: skip
    return await request_view(session, row, url_for)


async def open_request(
    session: AsyncSession, user: AuthUser, *, section_id: str, requested_by_id: str, requested_by_name: str,
    requested_at: datetime, purpose: str, value: Money, category: str, now: datetime, app: str | None,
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
    )  # fmt: skip
    session.add(row)
    await session.flush()
    session.add(
        CashEvent(
            id=new_id(), cash_request_id=row.id, kind="requested", amount=value.value, currency=value.currency,
            actor_id=requested_by_id, actor_name=requested_by_name, occurred_at=requested_at, position=0,
        )
    )  # fmt: skip
    await session.flush()
    if check.within:
        await _add_event(session, row, "approved", None, now, value.value, budget.within_note(check))
    else:
        await notify(
            session, tenant_id=user.tenant_id, site_id=user.site_id, kind="cash_approval_needed", severity="info",
            title=f"Cash to approve: {value.amount} {value.currency}",
            body=f"{requested_by_name}: {row.purpose}. {budget.over_note(check, value)}",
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
        _state_error(row, ("requested",), "approve")
        if row.requested_by_id == user.id:
            raise Problem("FORBIDDEN", "You cannot approve your own cash request.")
        amount = _check_amount(row, body.amount, "amount.amount") if body.amount else row.amount
        if amount > row.amount:
            raise Problem(
                "VALIDATION_ERROR",
                "You cannot approve more than was requested.",
                [("amount.amount", f"At most {_fmt(row.amount)}")],
            )
        row.state = "approved"
        await _add_event(session, row, "approved", user, now, amount, body.note)
    elif action == "reject":
        _state_error(row, ("requested", "approved"), "reject")
        row.state = "rejected"
        await _add_event(session, row, "rejected", user, now, None, body.note)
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
        row.released = amount
        row.state = "released"
        await _add_event(session, row, "released", user, now, amount, body.note)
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
