"""GET /cameras, GET /cv/observations, POST /cv/observations/{id}/review."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.core.auth import AuthUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.modules.cameras import service
from app.modules.cameras.schemas import CameraOut, CvObservationOut, ObservationStatus, ReviewObservationRequest

router = APIRouter(tags=["cameras"])

CameraViewer = Annotated[AuthUser, Depends(require_permission("camera.view"))]
ObservationViewer = Annotated[AuthUser, Depends(require_permission("camera.view", "camera.review"))]
Reviewer = Annotated[AuthUser, Depends(require_permission("camera.review"))]


@router.get("/cameras", response_model=Page[CameraOut], summary="Cameras and their health (simulated in the MVP)")
async def list_cameras(user: CameraViewer, session: SessionDep, params: PageParamsDep) -> Page[CameraOut]:
    items, cursor = await service.list_cameras(session, user, params)
    return Page[CameraOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/cv/observations", response_model=Page[CvObservationOut], summary="Camera observations, newest first")
async def list_observations(
    user: ObservationViewer,
    session: SessionDep,
    params: PageParamsDep,
    status: ObservationStatus | None = None,
    slow: bool = False,
) -> Page[CvObservationOut]:
    items, cursor = await service.list_observations(session, user, params, status=status, slow=slow)
    return Page[CvObservationOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.post(
    "/cv/observations/{observation_id}/review",
    response_model=CvObservationOut,
    summary="Accept or reject an observation (an accepted gate observation adds a camera time)",
)
async def review(
    observation_id: str,
    body: ReviewObservationRequest,
    request: Request,
    user: Reviewer,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> CvObservationOut:
    result = await service.review(session, user, observation_id, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
