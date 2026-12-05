"""POST /auth/login, /auth/refresh, /auth/logout and GET /me (SWITCHOVER.md §3).

The refresh token lives only in an httpOnly cookie, one per app (refresh_<X-Client-App>), with
Path=/api/v1/auth, so signing in to one app never replaces another app's session.
"""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Request, Response, status

from app.core.auth import CurrentUser
from app.core.client_app import client_app, client_ip
from app.core.config import Settings
from app.core.deps import ClockDep, SessionDep, SettingsDep
from app.core.errors import Problem
from app.core.ratelimit import RateLimiter
from app.modules.identity import service
from app.modules.identity.schemas import LoginRequest, LoginResponse, Me, RefreshResponse

router = APIRouter(tags=["auth"])

COOKIE_PATH = "/api/v1/auth"
LOGIN_ATTEMPTS_PER_MINUTE = 10


def login_limiter() -> RateLimiter:
    return RateLimiter(limit=LOGIN_ATTEMPTS_PER_MINUTE, window=timedelta(minutes=1))


def refresh_cookie_name(app: str | None) -> str:
    return f"refresh_{app}" if app else "refresh"


def _context(request: Request, clock: ClockDep) -> service.RequestContext:
    return service.RequestContext(now=clock.now(), app=client_app(request), ip=client_ip(request))


def _set_refresh_cookie(response: Response, *, app: str | None, token: str, settings: Settings) -> None:
    response.set_cookie(
        refresh_cookie_name(app),
        token,
        max_age=settings.jwt_refresh_ttl,
        path=COOKIE_PATH,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


def _check_origin(request: Request, settings: Settings) -> None:
    """The cookie endpoints only answer the four apps (CSRF defence next to SameSite)."""
    origin = request.headers.get("origin")
    if origin is not None and origin.rstrip("/") not in settings.cors_origins:
        raise Problem("FORBIDDEN", "This origin may not use the session cookie.")


@router.post("/auth/login", response_model=LoginResponse, summary="Sign in with phone or email")
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    session: SessionDep,
    clock: ClockDep,
    settings: SettingsDep,
) -> LoginResponse:
    ctx = _context(request, clock)
    limiter: RateLimiter = request.app.state.login_limiter
    limit_key = body.phone_or_email.lower()
    retry_after = limiter.hit(limit_key, ctx.now)
    if retry_after is not None:
        raise Problem(
            "RATE_LIMITED",
            "Too many sign-in attempts. Wait a minute and try again.",
            headers={"Retry-After": str(retry_after)},
        )
    issued = await service.login(
        session, identifier=body.phone_or_email, password=body.password, ctx=ctx, settings=settings
    )
    limiter.reset(limit_key)
    _set_refresh_cookie(response, app=ctx.app, token=issued.refresh_token, settings=settings)
    return LoginResponse(access_token=issued.access_token, me=await service.me_for_user_id(session, issued.user.id))


@router.post("/auth/refresh", response_model=RefreshResponse, summary="Exchange the refresh cookie for a new token")
async def refresh(
    request: Request, response: Response, session: SessionDep, clock: ClockDep, settings: SettingsDep
) -> RefreshResponse:
    _check_origin(request, settings)
    ctx = _context(request, clock)
    raw = request.cookies.get(refresh_cookie_name(ctx.app))
    issued = await service.refresh(session, raw_token=raw, ctx=ctx, settings=settings)
    _set_refresh_cookie(response, app=ctx.app, token=issued.refresh_token, settings=settings)
    return RefreshResponse(access_token=issued.access_token)


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT, summary="Sign out of this app")
async def logout(request: Request, session: SessionDep, clock: ClockDep, settings: SettingsDep) -> Response:
    _check_origin(request, settings)
    ctx = _context(request, clock)
    await service.logout(session, raw_token=request.cookies.get(refresh_cookie_name(ctx.app)), ctx=ctx)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(
        refresh_cookie_name(ctx.app),
        path=COOKIE_PATH,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    return response


@router.get("/me", response_model=Me, summary="The signed-in user")
async def get_me(user: CurrentUser, session: SessionDep) -> Me:
    return await service.me(session, user)
