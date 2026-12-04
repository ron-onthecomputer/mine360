"""Cameras, CV observations and their review (mock: handlers/site.ts; spec §17)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Float, and_, cast, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.modules.cameras.models import Camera, CvObservation
from app.modules.cameras.schemas import CameraOut, CvObservationOut, ReviewObservationRequest
from app.modules.deployments.models import ACTIVE_STATUSES, Deployment, DeploymentEvent
from app.modules.deployments.service import free_bookings
from app.modules.equipment.models import Equipment
from app.modules.site.service import settings_row


def camera_view(camera: Camera) -> CameraOut:
    return CameraOut(
        id=camera.id,
        name=camera.name,
        purpose=camera.purpose,
        assigned_equipment_code=camera.assigned_equipment_code,
        health=camera.health,
        last_frame_at=camera.last_frame_at,
        simulated=camera.simulated,
    )


def observation_view(row: CvObservation) -> CvObservationOut:
    return CvObservationOut(
        id=row.id,
        camera_id=row.camera_id,
        kind=row.kind,
        observed_at=row.observed_at,
        equipment_code=row.equipment_code,
        confidence=row.confidence,
        status=row.status,
        cycle_duration_s=row.cycle_duration_s,
        late=row.late,
        simulated=row.simulated,
    )


async def list_cameras(session: AsyncSession, user: AuthUser, params: PageParams) -> tuple[list[CameraOut], str | None]:
    statement = select(Camera).where(Camera.site_id == user.site_id)
    rows, cursor = await paginate(
        session, statement, sort=Camera.id, id_column=Camera.id, params=params, descending=False
    )
    return [camera_view(c) for c in rows], cursor


async def list_observations(
    session: AsyncSession, user: AuthUser, params: PageParams, *, status: str | None, slow: bool
) -> tuple[list[CvObservationOut], str | None]:
    statement = (
        select(CvObservation).join(Camera, Camera.id == CvObservation.camera_id).where(Camera.site_id == user.site_id)
    )
    if status is not None:
        statement = statement.where(CvObservation.status == status)
    if slow:
        # CQ-38/43: scoop cycles slower than normal by more than the site's threshold.
        rules = await settings_row(session, user.site_id, user.tenant_id)
        factor = 1 + rules.slow_cycle_threshold_pct / 100
        normal = cast(Deployment.snapshot["normal_cycle_s"].astext, Float)
        statement = statement.join(Deployment, Deployment.id == CvObservation.deployment_id).where(
            CvObservation.kind == "scoop_cycle",
            CvObservation.cycle_duration_s.is_not(None),
            normal.is_not(None),
            CvObservation.cycle_duration_s > normal * factor,
        )
    rows, cursor = await paginate(
        session, statement, sort=CvObservation.observed_at, id_column=CvObservation.id, params=params
    )
    return [observation_view(o) for o in rows], cursor


async def _deployment_at(session: AsyncSession, site_id: str, code: str, at: datetime) -> Deployment | None:
    """The deployment whose primary machine was out at that moment (released ≤ at ≤ returned)."""
    released = (
        select(DeploymentEvent.occurred_at)
        .where(DeploymentEvent.deployment_id == Deployment.id, DeploymentEvent.kind == "released")
        .order_by(DeploymentEvent.occurred_at)
        .limit(1)
        .scalar_subquery()
    )
    returned = (
        select(DeploymentEvent.occurred_at)
        .where(DeploymentEvent.deployment_id == Deployment.id, DeploymentEvent.kind == "returned")
        .order_by(DeploymentEvent.occurred_at)
        .limit(1)
        .scalar_subquery()
    )
    return (
        await session.execute(
            select(Deployment)
            .where(
                Deployment.site_id == site_id,
                Deployment.primary_equipment_code == code,
                Deployment.status != "cancelled",
                and_(released.is_not(None), released <= at),
                or_(returned.is_(None), at <= returned),
            )
            .order_by(Deployment.planned_start_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def review(
    session: AsyncSession,
    user: AuthUser,
    observation_id: str,
    body: ReviewObservationRequest,
    *,
    now: datetime,
    app: str | None,
) -> CvObservationOut:
    observation = (
        await session.execute(
            select(CvObservation)
            .join(Camera, Camera.id == CvObservation.camera_id)
            .where(CvObservation.id == observation_id, Camera.site_id == user.site_id)
            .with_for_update(of=CvObservation)
        )
    ).scalar_one_or_none()
    if observation is None:
        raise not_found("Observation")
    if observation.status != "needs_review":
        raise Problem("SEQUENCE_VIOLATION", f"This observation was already {observation.status}.")
    if body.equipment_id:
        machine = await session.get(Equipment, body.equipment_id)
        if machine is None or machine.site_id != user.site_id:
            raise Problem("VALIDATION_ERROR", "No such machine.", [("equipment_id", "No such machine")])
        observation.equipment_code = machine.code
    if body.decision == "accepted" and not observation.equipment_code and observation.kind != "unknown_motion":
        raise Problem(
            "VALIDATION_ERROR", "Choose the machine before accepting.", [("equipment_id", "Choose the machine")]
        )
    observation.status = body.decision
    observation.reviewed_by_name = user.name
    observation.reviewed_at = now

    if body.decision == "accepted" and observation.equipment_code:
        deployment = await _deployment_at(session, user.site_id, observation.equipment_code, observation.observed_at)
        observation.deployment_id = deployment.id if deployment else None
        kind = {"departure": "departed", "return": "returned"}.get(observation.kind)
        allowed = deployment is not None and (
            (kind == "departed" and deployment.status in ACTIVE_STATUSES)
            or (kind == "returned" and deployment.status in ("finished", "returned"))
        )
        if deployment is not None and kind is not None and allowed:
            # INV-02: an accepted gate observation becomes a camera-sourced time beside any others.
            session.add(
                DeploymentEvent(
                    id=new_id(), deployment_id=deployment.id, kind=kind, occurred_at=observation.observed_at,
                    recorded_at=now, source="camera", reported_by_id=None, reported_by_name=None,
                    camera_observation_id=observation.id, payload={"reviewed_by": user.name},
                )
            )  # fmt: skip
            if kind == "departed" and deployment.status == "released":
                deployment.status = "departed"
            if kind == "returned" and deployment.status == "finished":
                deployment.status = "returned"
                await free_bookings(session, deployment, observation.observed_at)
    record_audit(
        session, at=now, action=f"cv.review.{body.decision}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="cv_observation", target_id=observation.id,
        after={"equipment_code": observation.equipment_code},
    )  # fmt: skip
    await session.flush()
    return observation_view(observation)
