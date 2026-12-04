"""GET /api/v1/healthz: a cheap readiness probe for load balancers and the dev loop.

Not part of the frontend contract; the Admin app's platform health is GET /platform/health.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Response, status
from pydantic import BaseModel

from app.core.clock import to_iso_utc
from app.core.deps import ClockDep, DatabaseDep

router = APIRouter(tags=["system"])


class Health(BaseModel):
    status: Literal["ok", "degraded"]
    database: Literal["ok", "unavailable"]
    time: str


@router.get(
    "/healthz",
    response_model=Health,
    responses={status.HTTP_503_SERVICE_UNAVAILABLE: {"model": Health}},
    summary="Readiness probe",
)
async def healthz(response: Response, database: DatabaseDep, clock: ClockDep) -> Health:
    database_ok = await database.ping()
    if not database_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return Health(
        status="ok" if database_ok else "degraded",
        database="ok" if database_ok else "unavailable",
        time=to_iso_utc(clock.now()),
    )
