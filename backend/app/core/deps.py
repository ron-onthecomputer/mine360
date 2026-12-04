"""FastAPI dependencies shared by every module."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import HTTPConnection

from app.core.broadcaster import Broadcaster
from app.core.clock import Clock
from app.core.config import Settings
from app.core.db import Database, SessionFactory, get_database, get_session, get_session_factory
from app.core.storage import LocalStorage, signed_url


def get_clock(connection: HTTPConnection) -> Clock:
    clock: Clock = connection.app.state.clock
    return clock


def get_app_settings(connection: HTTPConnection) -> Settings:
    settings: Settings = connection.app.state.settings
    return settings


def get_storage(request: Request) -> LocalStorage:
    storage: LocalStorage = request.app.state.storage
    return storage


def get_url_for(request: Request) -> Callable[[str], str]:
    """Signed, expiring links to stored files, on this API's own origin."""
    settings: Settings = request.app.state.settings
    clock: Clock = request.app.state.clock
    base = str(request.base_url)
    return lambda key: signed_url(base, key, secret=settings.jwt_secret, now=clock.now())


SessionDep = Annotated[AsyncSession, Depends(get_session)]
StorageDep = Annotated[LocalStorage, Depends(get_storage)]
UrlForDep = Annotated[Callable[[str], str], Depends(get_url_for)]
DatabaseDep = Annotated[Database, Depends(get_database)]
ClockDep = Annotated[Clock, Depends(get_clock)]
SettingsDep = Annotated[Settings, Depends(get_app_settings)]
SessionFactoryDep = Annotated[SessionFactory, Depends(get_session_factory)]


def get_broadcaster(connection: HTTPConnection) -> Broadcaster:
    broadcaster: Broadcaster = connection.app.state.broadcaster
    return broadcaster


BroadcasterDep = Annotated[Broadcaster, Depends(get_broadcaster)]
