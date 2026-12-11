"""Application factory. Run with: uv run uvicorn app.main:app --reload --port 8000"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.broadcaster import InProcessBroadcaster
from app.core.clock import Clock, SystemClock
from app.core.config import Settings, get_settings
from app.core.db import Database
from app.core.errors import install_exception_handlers
from app.core.idempotency import IDEMPOTENCY_HEADER, REPLAY_HEADER, install_idempotency_handler, purge_expired
from app.core.logging import configure_logging, get_logger, install_token_redaction
from app.core.metrics import MetricsMiddleware, RequestMetrics
from app.core.storage import LocalStorage
from app.modules.budget.router import router as budget_router
from app.modules.cameras import simulator as camera_simulator
from app.modules.cameras.router import router as cameras_router
from app.modules.cash.router import router as cash_router
from app.modules.cashbook.router import router as cashbook_router
from app.modules.corrections.router import router as corrections_router
from app.modules.crew.router import router as crew_router
from app.modules.dashboard.router import router as dashboard_router
from app.modules.deployments.router import router as deployments_router
from app.modules.equipment.router import router as equipment_router
from app.modules.executive.router import router as executive_router
from app.modules.field.router import router as field_router
from app.modules.finance.router import router as finance_router
from app.modules.fuel.router import router as fuel_router
from app.modules.hire.router import router as hire_router
from app.modules.identity.router import login_limiter
from app.modules.identity.router import router as identity_router
from app.modules.kitchen.router import router as kitchen_router
from app.modules.notifications import alerts
from app.modules.notifications.router import router as notifications_router
from app.modules.payroll.router import router as payroll_router
from app.modules.planning.router import router as planning_router
from app.modules.platform.router import router as platform_router
from app.modules.production.router import router as production_router
from app.modules.shifts.router import router as shifts_router
from app.modules.site.router import router as site_router
from app.modules.stockpiles.router import router as stockpiles_router
from app.modules.system.files import router as files_router
from app.modules.system.router import router as system_router
from app.modules.team.router import router as team_router
from app.modules.telematics import simulator as gps_simulator
from app.modules.telematics.router import router as telematics_router
from app.modules.telematics.router import ws_router as telematics_ws_router
from app.modules.washplant.router import router as washplant_router
from app.modules.weather.router import router as weather_router

API_PREFIX = "/api/v1"
IDEMPOTENCY_PURGE_INTERVAL_S = 3600

log = get_logger("mine360")


async def _purge_idempotency_forever(database: Database, clock: Clock, ttl_days: int) -> None:
    while True:
        try:
            async with database.sessionmaker() as session:
                removed = await purge_expired(session, now=clock.now(), ttl_days=ttl_days)
            if removed:
                log.info("idempotency_purged", removed=removed)
        except Exception:
            log.exception("idempotency_purge_failed")
        await asyncio.sleep(IDEMPOTENCY_PURGE_INTERVAL_S)


def create_app(
    settings: Settings | None = None,
    *,
    clock: Clock | None = None,
    database: Database | None = None,
) -> FastAPI:
    """Builds the app. Tests pass their own settings, a pinned clock and a test database."""
    settings = settings or get_settings()
    database = database or Database(settings.database_url, echo=settings.database_echo)
    clock = clock or SystemClock()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        database_ok = await database.ping()
        log.info("startup", env=settings.env, database_ok=database_ok)
        if database_ok:
            from app.seed.runner import ensure_seeded

            await ensure_seeded(database, clock, settings)
        tasks = [
            asyncio.create_task(_purge_idempotency_forever(database, clock, settings.idempotency_ttl_days)),
            asyncio.create_task(alerts.run_forever(database, clock)),
        ]
        if settings.simulators:
            # INV-25: the simulated camera feed runs only when SIMULATORS=true.
            tasks.append(asyncio.create_task(camera_simulator.run_forever(database, clock)))
            tasks.append(asyncio.create_task(gps_simulator.run_forever(database, clock, app.state.broadcaster)))
        yield
        for task in tasks:
            task.cancel()
        for task in tasks:
            with contextlib.suppress(asyncio.CancelledError):
                await task
        await database.dispose()
        log.info("shutdown")

    app = FastAPI(
        title="Mine360 API",
        version="1.0.0",
        summary="Daily operations and accountability for Riverbed (contract: docs/api-contract.md)",
        openapi_url="/openapi.json",
        docs_url="/docs",
        redoc_url=None,
        lifespan=lifespan,
    )
    # State is set here, not in the lifespan, so in-process test clients work without running it.
    app.state.settings = settings
    app.state.database = database
    app.state.clock = clock
    app.state.login_limiter = login_limiter()
    app.state.storage = LocalStorage(settings.upload_dir)
    app.state.broadcaster = InProcessBroadcaster()
    app.state.metrics = RequestMetrics()
    # SWITCHOVER.md §3: the WebSocket token is in the query string; it never reaches a log.
    install_token_redaction()

    # SWITCHOVER.md §3: exact origins (never *), credentials for the refresh cookie.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", IDEMPOTENCY_HEADER, "X-Client-App"],
        expose_headers=[REPLAY_HEADER, "Content-Disposition"],
        max_age=600,
    )
    app.add_middleware(MetricsMiddleware, metrics=app.state.metrics)
    install_exception_handlers(app)
    install_idempotency_handler(app)

    api = APIRouter(prefix=API_PREFIX)
    api.include_router(system_router)
    api.include_router(identity_router)
    api.include_router(site_router)
    api.include_router(equipment_router)
    api.include_router(shifts_router)
    api.include_router(deployments_router)
    api.include_router(fuel_router)
    api.include_router(cash_router)
    api.include_router(budget_router)
    api.include_router(planning_router)
    api.include_router(stockpiles_router)
    api.include_router(washplant_router)
    api.include_router(hire_router)
    api.include_router(kitchen_router)
    api.include_router(payroll_router)
    api.include_router(weather_router)
    api.include_router(cashbook_router)
    api.include_router(production_router)
    api.include_router(corrections_router)
    api.include_router(field_router)
    api.include_router(cameras_router)
    api.include_router(notifications_router)
    api.include_router(files_router)
    api.include_router(dashboard_router)
    api.include_router(telematics_router)
    api.include_router(platform_router)
    api.include_router(team_router)
    api.include_router(crew_router)
    api.include_router(finance_router)
    api.include_router(executive_router)
    app.include_router(api)
    # The positions socket lives at the origin root: {VITE_WS_URL}/ws/sites/{site_id}/positions.
    app.include_router(telematics_ws_router)
    return app


def _build_default_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level, json=settings.env == "production")
    return create_app(settings)


app = _build_default_app()
