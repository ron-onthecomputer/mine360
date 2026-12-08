"""Sign-in, access tokens, refresh rotation and sign-out (SWITCHOVER.md §3; mock behaviour.test.ts)."""

from __future__ import annotations

from datetime import timedelta

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import AuditLog
from app.core.clock import FixedClock
from app.core.permissions import ROLE_PERMISSIONS
from app.modules.identity.models import RefreshToken
from tests.conftest import SignedIn, set_cookie_value, sign_in
from tests.factories import PASSWORD, World

LOGIN = "/api/v1/auth/login"
REFRESH = "/api/v1/auth/refresh"
LOGOUT = "/api/v1/auth/logout"
ME = "/api/v1/me"


def _refresh_headers(session: SignedIn, *, app: str = "management", origin: str | None = None) -> dict[str, str]:
    headers = {"X-Client-App": app, "Cookie": f"{session.cookie_name}={session.refresh_cookie}"}
    if origin:
        headers["Origin"] = origin
    return headers


# --- login -------------------------------------------------------------------------------------


async def test_login_returns_a_token_and_me_for_every_role(client: AsyncClient, world: World) -> None:
    for key, user in world.users.items():
        response = await client.post(LOGIN, json={"phone_or_email": user.email, "password": PASSWORD})

        assert response.status_code == 200, key
        body = response.json()
        assert body["access_token"].count(".") == 2  # a JWT
        me = body["me"]
        assert me["id"] == user.id
        assert me["role"] == user.role
        assert set(me["permissions"]) == set(ROLE_PERMISSIONS[user.role])
        assert me["tenant_id"] == world.tenant_id
        assert me["site_id"] == world.site_id
        assert me["site_name"] == "Riverbed"


async def test_login_reports_section_ids(client: AsyncClient, world: World) -> None:
    response = await client.post(LOGIN, json={"phone_or_email": world.user("employee").email, "password": PASSWORD})

    assert response.json()["me"]["section_ids"] == [world.north_id]


async def test_login_accepts_phone_with_any_spacing_and_email_in_any_case(client: AsyncClient, world: World) -> None:
    user = world.user("farai")
    assert user.phone and user.email

    by_phone = await client.post(LOGIN, json={"phone_or_email": user.phone.replace(" ", ""), "password": PASSWORD})
    by_email = await client.post(LOGIN, json={"phone_or_email": f"  {user.email.upper()} ", "password": PASSWORD})

    assert by_phone.status_code == 200
    assert by_email.status_code == 200


async def test_login_sets_an_http_only_refresh_cookie_per_app(client: AsyncClient, world: World) -> None:
    response = await client.post(
        LOGIN,
        json={"phone_or_email": world.user("manager").email, "password": PASSWORD},
        headers={"X-Client-App": "management"},
    )

    [header] = [h for h in response.headers.get_list("set-cookie") if h.startswith("refresh_management=")]
    lowered = header.lower()
    assert "httponly" in lowered
    assert "path=/api/v1/auth" in lowered
    assert "samesite=lax" in lowered
    assert "max-age=1209600" in lowered


async def test_wrong_password_unknown_user_and_inactive_user_all_get_the_same_401(
    client: AsyncClient, world: World, db_session: AsyncSession
) -> None:
    inactive = world.user("cashier")
    inactive.active = False
    await db_session.flush()
    attempts = [
        {"phone_or_email": world.user("manager").email, "password": "wrong"},
        {"phone_or_email": "nobody@riverbed.example", "password": PASSWORD},
        {"phone_or_email": inactive.email, "password": PASSWORD},
    ]
    for attempt in attempts:
        response = await client.post(LOGIN, json=attempt)

        assert response.status_code == 401
        assert response.headers["content-type"].startswith("application/problem+json")
        problem = response.json()
        assert problem["code"] == "UNAUTHENTICATED"
        assert problem["errors"] == [{"field": "password", "message": "Wrong phone/email or password."}]


async def test_login_validation_errors_name_the_field(client: AsyncClient) -> None:
    response = await client.post(LOGIN, json={"phone_or_email": "   ", "password": ""})

    assert response.status_code == 422
    assert {e["field"] for e in response.json()["errors"]} == {"phone_or_email", "password"}


async def test_login_is_rate_limited_per_identifier(client: AsyncClient, world: World, clock: FixedClock) -> None:
    email = world.user("manager").email
    for _ in range(10):
        assert (await client.post(LOGIN, json={"phone_or_email": email, "password": "wrong"})).status_code == 401

    limited = await client.post(LOGIN, json={"phone_or_email": email, "password": PASSWORD})
    assert limited.status_code == 429
    assert limited.json()["code"] == "RATE_LIMITED"
    assert int(limited.headers["retry-after"]) >= 1

    clock.advance(timedelta(seconds=61))
    assert (await client.post(LOGIN, json={"phone_or_email": email, "password": PASSWORD})).status_code == 200


async def test_login_is_audited_with_the_app(client: AsyncClient, world: World, db_session: AsyncSession) -> None:
    await sign_in(client, world.user("farai"), app="supervisor")

    entry = (await db_session.execute(select(AuditLog).where(AuditLog.actor_id == world.user("farai").id))).scalar_one()
    assert entry.action == "auth.login"
    assert entry.app == "supervisor"


# --- access token ------------------------------------------------------------------------------


async def test_me_needs_a_valid_bearer_token(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("employee"), app="employee")

    ok = await client.get(ME, headers=session.headers)
    missing = await client.get(ME)
    forged = await client.get(ME, headers={"Authorization": f"Bearer {session.access_token}x"})

    assert ok.status_code == 200
    assert ok.json()["name"] == "Tinashe Dube"
    assert missing.status_code == 401
    assert missing.json()["code"] == "UNAUTHENTICATED"
    assert missing.headers["www-authenticate"] == "Bearer"
    assert forged.status_code == 401


async def test_access_tokens_expire_after_ten_minutes(client: AsyncClient, world: World, clock: FixedClock) -> None:
    session = await sign_in(client, world.user("manager"))

    clock.advance(timedelta(seconds=599))
    assert (await client.get(ME, headers=session.headers)).status_code == 200
    clock.advance(timedelta(seconds=1))
    assert (await client.get(ME, headers=session.headers)).status_code == 401


async def test_a_deactivated_user_is_signed_out_at_the_next_request(
    client: AsyncClient, world: World, db_session: AsyncSession
) -> None:
    session = await sign_in(client, world.user("employee"), app="employee")
    world.user("employee").active = False
    await db_session.flush()

    assert (await client.get(ME, headers=session.headers)).status_code == 401


# --- refresh -----------------------------------------------------------------------------------


async def test_refresh_returns_a_new_token_and_rotates_the_cookie(
    client: AsyncClient, world: World, clock: FixedClock
) -> None:
    session = await sign_in(client, world.user("manager"))
    clock.advance(timedelta(minutes=11))  # the access token has expired

    response = await client.post(REFRESH, headers=_refresh_headers(session))

    assert response.status_code == 200
    token = response.json()["access_token"]
    rotated = set_cookie_value(response, "refresh_management")
    assert rotated and rotated != session.refresh_cookie
    assert (await client.get(ME, headers={"Authorization": f"Bearer {token}"})).status_code == 200


async def test_one_link_hosting_shares_one_portal_session(client: AsyncClient, world: World, clock: FixedClock) -> None:
    """The four apps served from one address all send X-Client-App: portal, so the session
    started on the sign-in page keeps working in whichever app the person is sent to."""
    session = await sign_in(client, world.user("farai"), app="portal")
    clock.advance(timedelta(minutes=11))

    refreshed = await client.post(REFRESH, headers=_refresh_headers(session, app="portal"))
    other_app = await client.post(REFRESH, headers=_refresh_headers(session, app="supervisor"))

    assert refreshed.status_code == 200
    assert set_cookie_value(refreshed, "refresh_portal")
    assert other_app.status_code == 401  # a portal session is not a per-app session


async def test_reusing_a_rotated_refresh_token_revokes_the_whole_session(
    client: AsyncClient, world: World, clock: FixedClock, db_session: AsyncSession
) -> None:
    session = await sign_in(client, world.user("manager"))
    first = await client.post(REFRESH, headers=_refresh_headers(session))
    newer = SignedIn("", set_cookie_value(first, "refresh_management") or "", "refresh_management")

    clock.advance(timedelta(seconds=21))  # past the two-tab grace window
    stolen = await client.post(REFRESH, headers=_refresh_headers(session))
    after_theft = await client.post(REFRESH, headers=_refresh_headers(newer))

    assert stolen.status_code == 401
    assert after_theft.status_code == 401
    live = await db_session.scalar(
        select(func.count())
        .select_from(RefreshToken)
        .where(RefreshToken.user_id == world.user("manager").id, RefreshToken.revoked_at.is_(None))
    )
    assert live == 0
    reasons = set(
        (
            await db_session.execute(
                select(RefreshToken.revoked_reason).where(RefreshToken.user_id == world.user("manager").id)
            )
        )
        .scalars()
        .all()
    )
    assert "reuse_detected" in reasons


async def test_two_tabs_refreshing_at_once_both_succeed(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("manager"))

    tab_one = await client.post(REFRESH, headers=_refresh_headers(session))
    tab_two = await client.post(REFRESH, headers=_refresh_headers(session))

    assert tab_one.status_code == 200
    assert tab_two.status_code == 200


async def test_each_app_has_its_own_refresh_cookie(client: AsyncClient, world: World) -> None:
    management = await sign_in(client, world.user("manager"), app="management")
    admin = await sign_in(client, world.user("manager"), app="admin")

    # Signing in to Admin did not end the Management session.
    assert (await client.post(REFRESH, headers=_refresh_headers(management, app="management"))).status_code == 200
    assert (await client.post(REFRESH, headers=_refresh_headers(admin, app="admin"))).status_code == 200
    # A Management cookie is never accepted as another app's session.
    wrong_app = {"X-Client-App": "employee", "Cookie": f"refresh_employee={management.refresh_cookie}"}
    assert (await client.post(REFRESH, headers=wrong_app)).status_code == 401


async def test_refresh_without_a_cookie_is_401(client: AsyncClient) -> None:
    response = await client.post(REFRESH, headers={"X-Client-App": "supervisor"})

    assert response.status_code == 401
    assert response.json()["code"] == "UNAUTHENTICATED"


async def test_refresh_tokens_expire(client: AsyncClient, world: World, clock: FixedClock) -> None:
    session = await sign_in(client, world.user("manager"))
    clock.advance(timedelta(days=14, seconds=1))

    assert (await client.post(REFRESH, headers=_refresh_headers(session))).status_code == 401


async def test_cookie_endpoints_refuse_foreign_origins(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("manager"))

    foreign = await client.post(REFRESH, headers=_refresh_headers(session, origin="https://evil.example"))
    own = await client.post(REFRESH, headers=_refresh_headers(session, origin="http://localhost:5173"))
    foreign_logout = await client.post(LOGOUT, headers=_refresh_headers(session, origin="https://evil.example"))

    assert foreign.status_code == 403
    assert foreign.json()["code"] == "FORBIDDEN"
    assert own.status_code == 200
    assert foreign_logout.status_code == 403


# --- logout ------------------------------------------------------------------------------------


async def test_logout_clears_the_cookie_and_ends_the_session(client: AsyncClient, world: World) -> None:
    session = await sign_in(client, world.user("farai"), app="supervisor")

    response = await client.post(LOGOUT, headers=_refresh_headers(session, app="supervisor"))

    assert response.status_code == 204
    assert set_cookie_value(response, "refresh_supervisor") == ""
    assert "max-age=0" in " ".join(response.headers.get_list("set-cookie")).lower()
    assert (await client.post(REFRESH, headers=_refresh_headers(session, app="supervisor"))).status_code == 401


async def test_logout_without_a_session_still_succeeds(client: AsyncClient) -> None:
    assert (await client.post(LOGOUT, headers={"X-Client-App": "employee"})).status_code == 204
