"""Deployment endpoints (contract: /deployments …). Every action needs the server (INV-23)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request, status

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.deployments import service
from app.modules.deployments.schemas import (
    CancelDeploymentRequest,
    ChangeOperatorRequest,
    DepartDeploymentRequest,
    DeploymentEventOut,
    DeploymentOut,
    DeploymentStatus,
    EndPauseRequest,
    FinishDeploymentRequest,
    FuelAddedRequest,
    OccurredAtRequest,
    OperatorPeriod,
    PauseOut,
    RecordMeasurementRequest,
    ReleaseDeploymentRequest,
    StartPauseRequest,
)
from app.modules.estimates.schemas import DeploymentEstimates

router = APIRouter(tags=["deployments"])

Viewer = Annotated[AuthUser, Depends(require_permission("deployment.view"))]
Releaser = Annotated[AuthUser, Depends(require_permission("deployment.release"))]
Actor = Annotated[AuthUser, Depends(require_permission("deployment.actions"))]


@router.get("/deployments", response_model=Page[DeploymentOut], summary="Deployments by planned start")
async def list_deployments(
    user: Viewer,
    session: SessionDep,
    params: PageParamsDep,
    shift_id: str | None = None,
    section_id: str | None = None,
    status: DeploymentStatus | None = None,
) -> Page[DeploymentOut]:
    items, cursor = await service.list_deployments(
        session, user, params, shift_id=shift_id, section_id=section_id, status=status
    )
    return Page[DeploymentOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/deployments/{deployment_id}", response_model=DeploymentOut, summary="One deployment")
async def get_deployment(deployment_id: str, user: Viewer, session: SessionDep) -> DeploymentOut:
    return await service.get_deployment(session, user, deployment_id)


@router.get(
    "/deployments/{deployment_id}/timeline",
    response_model=list[DeploymentEventOut],
    summary="Every lifecycle time with its source (INV-01/02)",
)
async def timeline(deployment_id: str, user: Viewer, session: SessionDep) -> list[DeploymentEventOut]:
    return await service.timeline(session, user, deployment_id)


@router.get(
    "/deployments/{deployment_id}/estimates",
    response_model=DeploymentEstimates,
    summary="Server estimates, side by side (INV-11)",
)
async def estimates(deployment_id: str, user: Viewer, session: SessionDep, clock: ClockDep) -> DeploymentEstimates:
    return await service.get_estimates(session, user, deployment_id, clock.now())


@router.post(
    "/deployments",
    response_model=DeploymentOut,
    status_code=status.HTTP_201_CREATED,
    summary="Release equipment (409 BOOKING_CONFLICT on a double booking)",
)
async def release(
    body: ReleaseDeploymentRequest,
    request: Request,
    user: Releaser,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.release(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/deployments/{deployment_id}/cancel", response_model=DeploymentOut, summary="Cancel before departure")
async def cancel(
    deployment_id: str,
    body: CancelDeploymentRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.cancel(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/deployments/{deployment_id}/operator-change", response_model=DeploymentOut, summary="Change the operator (ADD-76)"
)
async def change_operator(
    deployment_id: str,
    body: ChangeOperatorRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.change_operator(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get(
    "/deployments/{deployment_id}/operators", response_model=list[OperatorPeriod], summary="Each operator's period"
)
async def operator_periods(deployment_id: str, user: Viewer, session: SessionDep) -> list[OperatorPeriod]:
    return await service.operator_periods(session, user, deployment_id)


@router.post("/deployments/{deployment_id}/depart", response_model=DeploymentOut, summary="Record a manual departure")
async def depart(
    deployment_id: str,
    body: DepartDeploymentRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.depart(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/deployments/{deployment_id}/start", response_model=DeploymentOut, summary="Work started")
async def start(
    deployment_id: str,
    body: OccurredAtRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.start(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/deployments/{deployment_id}/pauses",
    response_model=PauseOut,
    status_code=status.HTTP_201_CREATED,
    summary="Pause (reason and engine state required, INV-12)",
)
async def start_pause(
    deployment_id: str,
    body: StartPauseRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> PauseOut:
    result = await service.start_pause(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/deployments/{deployment_id}/pauses/{pause_id}/end", response_model=PauseOut, summary="End a pause")
async def end_pause(
    deployment_id: str,
    pause_id: str,
    body: EndPauseRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> PauseOut:
    result = await service.end_pause(
        session, user, deployment_id, pause_id, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post("/deployments/{deployment_id}/fuel-added", response_model=DeploymentOut, summary="Fuel added in the field")
async def fuel_added(
    deployment_id: str,
    body: FuelAddedRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.fuel_added(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/deployments/{deployment_id}/finish",
    response_model=DeploymentOut,
    summary="Finish with a measurement or a reason (INV-10)",
)
async def finish(
    deployment_id: str,
    body: FinishDeploymentRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.finish(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post(
    "/deployments/{deployment_id}/measurement",
    response_model=DeploymentOut,
    summary="Output recorded after the finish (ADD-08)",
)
async def record_measurement(
    deployment_id: str,
    body: RecordMeasurementRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.record_measurement(
        session, user, deployment_id, body, now=clock.now(), app=client_app(request)
    )
    return await idem.commit(session, result)


@router.post("/deployments/{deployment_id}/return", response_model=DeploymentOut, summary="Returned to base")
async def return_to_base(
    deployment_id: str,
    body: OccurredAtRequest,
    request: Request,
    user: Actor,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> DeploymentOut:
    result = await service.return_to_base(session, user, deployment_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
