"""Phase 7: cash requests and receipts (INV-17), ported from mock behaviour.test.ts."""

from __future__ import annotations

from httpx import AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.cash.models import Receipt
from tests.conftest import SignedIn, demo_sign_in, idem

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64  # enough for the content check


def usd(amount: str) -> dict[str, str]:
    return {"amount": amount, "currency": "USD"}


async def act(
    client: AsyncClient, who: SignedIn, request_id: str, action: str, body: dict[str, object] | None = None
) -> dict[str, object]:
    response = await client.post(
        f"/api/v1/cash-requests/{request_id}/{action}", json=body or {}, headers={**who.headers, **idem()}
    )
    assert response.status_code == 200, response.text
    result: dict[str, object] = response.json()
    return result


async def upload(
    client: AsyncClient, who: SignedIn, request_id: str, amount: str, key: str | None = None, data: bytes = PNG
) -> Response:
    return await client.post(
        f"/api/v1/cash-requests/{request_id}/receipts",
        data={"amount": amount, "currency": "USD"},
        files={"file": ("receipt.png", data, "image/png")},
        headers={**who.headers, **idem(key)},
    )


async def test_the_seeded_example_is_fully_accounted(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    items = (await client.get("/api/v1/cash-requests", headers=pm.headers)).json()["items"]
    example = next(r for r in items if r["id"] == "cr_ex01_hose")

    assert example["state"] == "accounted"
    assert (example["released"], example["verified"], example["returned"], example["unexplained"]) == (
        usd("200.00"), usd("180.00"), usd("20.00"), usd("0.00"),
    )  # fmt: skip
    assert [e["kind"] for e in example["events"]] == [
        "requested", "approved", "released", "receipt_submitted", "receipt_verified", "balance_returned",
    ]  # fmt: skip
    welding = next(r for r in items if r["id"] == "cr_south_welding")
    assert welding["unexplained"] == usd("60.00")


async def test_every_state_stays_distinct_through_the_worked_example(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """Spec §11.2: request → approve → release → receipt → verify → return balance."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    pm = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss")  # ADD-39: no "Other" budget, so the Boss approves
    nyasha = await demo_sign_in(client, "cashier")

    created = await client.post(
        "/api/v1/cash-requests",
        json={"section_id": "sec_north", "purpose": "Hose for EX 01", "amount": usd("200"), "category": "other"},
        headers={**farai.headers, **idem()},
    )
    request_id = created.json()["id"]
    approved = await act(client, boss, request_id, "approve")
    released = await act(client, nyasha, request_id, "release")
    receipt = await upload(client, farai, request_id, "180.00")
    submitted = (await client.get("/api/v1/cash-requests", headers=pm.headers)).json()["items"]
    after_submit = next(r for r in submitted if r["id"] == request_id)
    verified = await client.post(
        f"/api/v1/receipts/{receipt.json()['id']}/verify", json={"compared": True}, headers={**nyasha.headers, **idem()}
    )
    after_verify = next(
        r
        for r in (await client.get("/api/v1/cash-requests", headers=pm.headers)).json()["items"]
        if r["id"] == request_id
    )
    returned = await act(client, nyasha, request_id, "return-balance", {"amount": usd("20.00")})

    assert created.status_code == 201
    assert created.json()["state"] == "requested"
    assert approved["state"] == "approved"
    assert approved["unexplained"] == usd("0.00")  # approval is not money
    assert released["unexplained"] == usd("200.00")
    assert receipt.status_code == 201
    assert receipt.json()["status"] == "submitted"
    assert after_submit["unexplained"] == usd("200.00")  # not yet accepted
    assert verified.json()["verified_by_name"] == "Nyasha Gumbo"
    assert after_verify["state"] == "partially_accounted"
    assert after_verify["unexplained"] == usd("20.00")
    assert returned["state"] == "accounted"
    assert returned["unexplained"] == usd("0.00")


async def test_a_site_manager_does_not_approve_cash(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-39: cash over (or without) the budget is the Boss's; the Site manager plans the budget."""
    pm = await demo_sign_in(client, "manager")
    own = await client.post(
        "/api/v1/cash-requests",
        json={"section_id": "sec_north", "purpose": "Airtime", "amount": usd("10"), "category": "other"},
        headers={**pm.headers, **idem()},
    )

    response = await client.post(
        f"/api/v1/cash-requests/{own.json()['id']}/approve", json={}, headers={**pm.headers, **idem()}
    )

    assert own.json()["state"] == "requested"
    assert response.status_code == 403


async def test_amounts_and_order_are_checked(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "boss")
    nyasha = await demo_sign_in(client, "cashier")

    too_much = await client.post(
        "/api/v1/cash-requests/cr_north_water/approve", json={"amount": usd("50.00")}, headers={**pm.headers, **idem()}
    )
    early_release = await client.post(
        "/api/v1/cash-requests/cr_north_water/release", json={}, headers={**nyasha.headers, **idem()}
    )
    wrong_currency = await client.post(
        "/api/v1/cash-requests/cr_north_water/approve",
        json={"amount": {"amount": "45", "currency": "ZWG"}},
        headers={**pm.headers, **idem()},
    )
    lower = await act(client, pm, "cr_north_water", "approve", {"amount": usd("40.00")})
    over_approved = await client.post(
        "/api/v1/cash-requests/cr_north_water/release",
        json={"amount": usd("45.00")},
        headers={**nyasha.headers, **idem()},
    )

    assert too_much.json()["errors"] == [{"field": "amount.amount", "message": "At most 45.00"}]
    assert early_release.status_code == 409
    assert early_release.json()["code"] == "SEQUENCE_VIOLATION"
    assert wrong_currency.json()["errors"][0]["message"] == "Use USD"
    assert lower["state"] == "approved"
    assert over_approved.json()["errors"] == [{"field": "amount.amount", "message": "At most 40.00"}]


async def test_receipts_are_checked_and_served_by_signed_links(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")

    not_an_image = await upload(client, tinashe, "cr_north_grease", "40.00", data=b"hello")
    first = await upload(client, tinashe, "cr_north_grease", "38.50", key="receipt-1")
    retry = await upload(client, tinashe, "cr_north_grease", "38.50", key="receipt-1")
    url = first.json()["file_url"]
    path = url.split("://", 1)[1].split("/", 1)[1]
    served = await client.get(f"/{path}")
    tampered = await client.get(f"/{path[:-3]}abc")

    assert not_an_image.status_code == 422
    assert not_an_image.json()["errors"] == [{"field": "file", "message": "Unsupported file"}]
    assert first.status_code == 201
    assert retry.json()["id"] == first.json()["id"]
    assert retry.headers["idempotent-replayed"] == "true"
    receipts = await riverbed.scalar(
        select(func.count()).select_from(Receipt).where(Receipt.cash_request_id == "cr_north_grease")
    )
    assert receipts == 1
    assert "/api/v1/files/" in url and "sig=" in url
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/png"
    assert served.headers["x-content-type-options"] == "nosniff"
    assert tampered.status_code == 403


async def test_employees_see_only_their_own_requests(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    farai = await demo_sign_in(client, "farai", app="supervisor")

    own = (await client.get("/api/v1/cash-requests", headers=tinashe.headers)).json()["items"]
    north = (await client.get("/api/v1/cash-requests", headers=farai.headers)).json()["items"]
    others = await client.post(
        "/api/v1/cash-requests/cr_ex01_hose/receipts",
        data={"amount": "1.00", "currency": "USD"},
        files={"file": ("r.png", PNG, "image/png")},
        headers={**tinashe.headers, **idem()},
    )

    assert {r["id"] for r in own} == {"cr_north_busfare", "cr_north_grease"}
    assert {r["section_id"] for r in north} == {"sec_north", "sec_south"}  # ADD-37: site-wide
    assert others.status_code == 403


async def test_a_receipt_needs_comparing_and_a_shortfall_stays_visible(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """ADD-06, INV-17: the reviewer compares the file; closing never clears the unexplained balance."""
    farai = await demo_sign_in(client, "farai", app="supervisor")
    pm = await demo_sign_in(client, "manager")
    boss = await demo_sign_in(client, "boss")
    nyasha = await demo_sign_in(client, "cashier")
    created = await client.post(
        "/api/v1/cash-requests",
        json={"section_id": "sec_north", "purpose": "Filters", "amount": usd("100"), "category": "other"},
        headers={**farai.headers, **idem()},
    )
    request_id = created.json()["id"]
    await act(client, boss, request_id, "approve")
    await act(client, nyasha, request_id, "release")
    receipt = (await upload(client, farai, request_id, "70.00")).json()
    base = f"/api/v1/cash-requests/{request_id}/acknowledge-shortfall"

    waiting = await client.post(base, json={"note": "Lost"}, headers={**pm.headers, **idem()})
    unseen = await client.post(f"/api/v1/receipts/{receipt['id']}/verify", json={}, headers={**pm.headers, **idem()})
    verified = await client.post(
        f"/api/v1/receipts/{receipt['id']}/verify", json={"compared": True}, headers={**pm.headers, **idem()}
    )
    no_reason = await client.post(base, json={}, headers={**pm.headers, **idem()})
    supervisor = await client.post(base, json={"note": "Lost"}, headers={**farai.headers, **idem()})
    closed = await act(client, pm, request_id, "acknowledge-shortfall", {"note": "Receipt lost in the rain"})

    assert waiting.status_code == 409
    assert unseen.json()["errors"][0]["field"] == "compared"
    assert verified.status_code == 200
    assert no_reason.json()["errors"] == [{"field": "note", "message": "A reason is required"}]
    assert supervisor.status_code == 403
    assert closed["state"] == "closed"
    assert closed["unexplained"] == usd("30.00")
    events = closed["events"]
    assert isinstance(events, list)
    assert events[-1]["kind"] == "shortfall_acknowledged"
    assert events[-1]["amount"] == usd("30.00")
