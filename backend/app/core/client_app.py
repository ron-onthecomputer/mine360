"""The calling app, from the X-Client-App header every request carries (SWITCHOVER.md §3)."""

from __future__ import annotations

from typing import Literal, get_args

from fastapi import Request

# "portal": the apps served from one address share one session (scripts/build-portal.mjs).
ClientApp = Literal["employee", "supervisor", "management", "executive", "admin", "portal"]
CLIENT_APPS: tuple[str, ...] = get_args(ClientApp)


def client_app(request: Request) -> str | None:
    """The app name when it is one of the apps, else None (curl, tests, unknown values)."""
    value = request.headers.get("x-client-app", "").strip().lower()
    return value if value in CLIENT_APPS else None


def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None
