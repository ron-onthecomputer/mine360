"""Deployment lifecycle (mock: packages/mocks/src/handlers/deployments.ts; spec §11.1).

Every command: permission + section scope, server-side order checks, separate events per time with
their source (INV-01/02), bookings that make double booking impossible (INV-06), audit, flush only
(the router commits with the Idempotency-Key, INV-09).
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date as date_type
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import Range
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import local_date, local_day_bounds, local_hhmm
from app.core.errors import FieldError, Problem, not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.core.scope import assert_section, can_see_section
from app.modules.cameras.models import Camera, CvObservation
from app.modules.equipment.models import Equipment
from app.modules.equipment.schemas import OperatingProfileOut
from app.modules.equipment.service import current_profile, profile_view
from app.modules.estimates import engine
from app.modules.estimates.schemas import DeploymentEstimates
from app.modules.field.models import Inspection
from app.modules.identity.models import Section, User
from app.modules.planning.queries import assert_fuel_allowed, current_grading
from app.modules.shifts.models import Shift
from app.modules.site.models import Geofence

from .models import (
    EVENT_KINDS,
    Booking,
    Deployment,
    DeploymentEvent,
    DeploymentSupport,
    OutputMeasurement,
    Pause,
)
from .schemas import (
    CancelDeploymentRequest,
    ChangeOperatorRequest,
    DepartDeploymentRequest,
    DeploymentEventOut,
    DeploymentOut,
    EndPauseRequest,
    EquipmentRef,
    FinishDeploymentRequest,
    FuelAddedRequest,
    OccurredAtRequest,
    OperatorPeriod,
    OperatorRef,
    PauseOut,
    RecordMeasurementRequest,
    ReleaseDeploymentRequest,
    StartPauseRequest,
    SupportRef,
    WorkArea,
)

FUTURE_TOLERANCE = timedelta(minutes=5)
_EXCLUSION_CONSTRAINT = "ex_deployment_bookings_no_overlap"


# --- views -------------------------------------------------------------------------------------


async def deployment_view(session: AsyncSession, deployment: Deployment) -> DeploymentOut:
    supports = (
        await session.execute(
            select(DeploymentSupport)
            .where(DeploymentSupport.deployment_id == deployment.id)
            .order_by(DeploymentSupport.position)
        )
    ).scalars()
    return DeploymentOut(
        id=deployment.id,
        shift_id=deployment.shift_id,
        section_id=deployment.section_id,
        primary_equipment=EquipmentRef(id=deployment.primary_equipment_id, code=deployment.primary_equipment_code),
        operator=OperatorRef(id=deployment.operator_id, name=deployment.operator_name),
        support_equipment=[SupportRef(id=s.equipment_id, code=s.code, role=s.role) for s in supports],
        support_unavailable_reason=deployment.support_unavailable_reason,
        status=deployment.status,
        planned_start_at=deployment.planned_start_at,
        planned_finish_at=deployment.planned_finish_at,
        one_way_distance_km=deployment.one_way_distance_km,
        planned_working_h=deployment.planned_working_h,
        planned_idle_h=deployment.planned_idle_h,
        fuel_at_release_l=deployment.fuel_at_release_l,
        fuel_check_method=deployment.fuel_check_method,
        departure_alert_after_min=deployment.departure_alert_after_min,
        low_fuel_warning_margin_l=deployment.low_fuel_warning_margin_l,
        cancel_reason=deployment.cancel_reason,
        work_area=WorkArea(id=deployment.work_area_id, name=deployment.work_area_name or "")
        if deployment.work_area_id
        else None,
        supervisor_expected_t=deployment.supervisor_expected_t,
        snapshot=OperatingProfileOut.model_validate(deployment.snapshot),
    )


def event_view(event: DeploymentEvent) -> DeploymentEventOut:
    return DeploymentEventOut(
        id=event.id,
        kind=event.kind,
        occurred_at=event.occurred_at,
        recorded_at=event.recorded_at,
        source=event.source,
        reported_by_name=event.reported_by_name,
        camera_observation_id=event.camera_observation_id,
        payload=event.payload,
    )


def pause_view(pause: Pause) -> PauseOut:
    return PauseOut(
        id=pause.id,
        deployment_id=pause.deployment_id,
        reason=pause.reason,
        engine_running=pause.engine_running,
        started_at=pause.started_at,
        ended_at=pause.ended_at,
    )


# --- lookups and scope -------------------------------------------------------------------------


def can_see_deployment(user: AuthUser, deployment: Deployment) -> bool:
    """Employees see their own deployments; section-scoped roles their sections; others all."""
    if user.role == "employee":
        return deployment.operator_id == user.id
    return can_see_section(user, deployment.section_id)


async def find_deployment(
    session: AsyncSession, user: AuthUser, deployment_id: str, *, lock: bool = False
) -> Deployment:
    statement = select(Deployment).where(Deployment.id == deployment_id, Deployment.site_id == user.site_id)
    if lock:
        statement = statement.with_for_update()
    deployment = (await session.execute(statement)).scalar_one_or_none()
    if deployment is None:
        raise not_found("Deployment")
    if not can_see_deployment(user, deployment):
        if user.role == "employee":
            raise Problem("FORBIDDEN", "This is not your deployment.")
        assert_section(user, deployment.section_id)
    return deployment


async def _for_action(session: AsyncSession, user: AuthUser, deployment_id: str) -> Deployment:
    """Acting on a deployment needs its section, even for viewers who can read it (INV-20)."""
    deployment = await find_deployment(session, user, deployment_id, lock=True)
    assert_section(user, deployment.section_id)
    return deployment


async def _events(session: AsyncSession, deployment_id: str, kind: str | None = None) -> list[DeploymentEvent]:
    statement = select(DeploymentEvent).where(DeploymentEvent.deployment_id == deployment_id)
    if kind is not None:
        statement = statement.where(DeploymentEvent.kind == kind)
    rows = (await session.execute(statement)).scalars().all()
    return sorted(rows, key=lambda e: (e.occurred_at, EVENT_KINDS.index(e.kind)))


async def _first_at(session: AsyncSession, deployment_id: str, kind: str) -> datetime | None:
    events = await _events(session, deployment_id, kind)
    return events[0].occurred_at if events else None


async def _last_at(session: AsyncSession, deployment_id: str, kind: str) -> datetime | None:
    events = await _events(session, deployment_id, kind)
    return events[-1].occurred_at if events else None


# --- rules -------------------------------------------------------------------------------------


def _sequence(detail: str, field: str | None = None) -> Problem:
    return Problem("SEQUENCE_VIOLATION", detail, [FieldError(field=field, message=detail)] if field else None)


def _assert_not_future(now: datetime, at: datetime, field: str) -> None:
    """Times reported by people may be late, never more than 5 minutes in the future."""
    if at > now + FUTURE_TOLERANCE:
        raise Problem("VALIDATION_ERROR", "That time is in the future.", [(field, "Cannot be in the future")])


def _require_status(deployment: Deployment, allowed: Sequence[str], action: str) -> None:
    if deployment.status not in allowed:
        raise _sequence(f"{deployment.primary_equipment_code} is {deployment.status}; you cannot {action} now.")


def _not_before(at: datetime, earlier: datetime | None, what: str, field: str = "occurred_at") -> None:
    """INV-07: impossible order is refused on the field."""
    if earlier is not None and at < earlier:
        raise _sequence(f"This cannot be before {what} ({local_hhmm(earlier)}).", field)


def _add_event(
    session: AsyncSession,
    deployment: Deployment,
    kind: str,
    occurred_at: datetime,
    user: AuthUser,
    now: datetime,
    payload: dict[str, Any] | None = None,
) -> DeploymentEvent:
    event = DeploymentEvent(
        id=new_id(),
        deployment_id=deployment.id,
        kind=kind,
        occurred_at=occurred_at,
        recorded_at=now,
        source="manual",
        reported_by_id=user.id,
        reported_by_name=user.name,
        camera_observation_id=None,
        payload=payload or {},
    )
    session.add(event)
    return event


def _audit(
    session: AsyncSession, user: AuthUser, deployment: Deployment, action: str, now: datetime, app: str | None,
    after: dict[str, Any] | None = None,
) -> None:  # fmt: skip
    record_audit(
        session, at=now, action=f"deployment.{action}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="deployment", target_id=deployment.id, after=after,
    )  # fmt: skip


async def free_bookings(session: AsyncSession, deployment: Deployment, at: datetime) -> None:
    """Return or cancel: close the bookings; machines with no other active booking are available."""
    bookings = (
        (await session.execute(select(Booking).where(Booking.deployment_id == deployment.id, Booking.active.is_(True))))
        .scalars()
        .all()
    )
    for booking in bookings:
        lower = booking.period.lower
        booking.period = Range(lower, max(at, lower) if lower else at, bounds="[)")
        booking.active = False
    await session.flush()
    for booking in bookings:
        if booking.resource_type != "equipment":
            continue
        still_booked = await session.scalar(
            select(Booking.id).where(
                Booking.resource_type == "equipment",
                Booking.resource_id == booking.resource_id,
                Booking.active.is_(True),
            )
        )
        if still_booked is None:
            await session.execute(
                update(Equipment).where(Equipment.id == booking.resource_id).values(status="available")
            )


# --- reads -------------------------------------------------------------------------------------


async def list_deployments(
    session: AsyncSession,
    user: AuthUser,
    params: PageParams,
    *,
    shift_id: str | None,
    section_id: str | None,
    status: str | None,
) -> tuple[list[DeploymentOut], str | None]:
    statement = select(Deployment).where(Deployment.site_id == user.site_id)
    if user.role == "employee":
        statement = statement.where(Deployment.operator_id == user.id)
    else:
        if section_id is not None:
            assert_section(user, section_id)
        if not user.site_wide:
            statement = statement.where(Deployment.section_id.in_(user.section_ids))
    if shift_id is not None:
        statement = statement.where(Deployment.shift_id == shift_id)
    if section_id is not None:
        statement = statement.where(Deployment.section_id == section_id)
    if status is not None:
        statement = statement.where(Deployment.status == status)
    rows, cursor = await paginate(
        session, statement, sort=Deployment.planned_start_at, id_column=Deployment.id, params=params, descending=False
    )
    return [await deployment_view(session, d) for d in rows], cursor


async def get_deployment(session: AsyncSession, user: AuthUser, deployment_id: str) -> DeploymentOut:
    return await deployment_view(session, await find_deployment(session, user, deployment_id))


async def timeline(session: AsyncSession, user: AuthUser, deployment_id: str) -> list[DeploymentEventOut]:
    deployment = await find_deployment(session, user, deployment_id)
    return [event_view(e) for e in await _events(session, deployment.id)]


def _periods(deployment: Deployment, events: Sequence[DeploymentEvent]) -> list[OperatorPeriod]:
    """ADD-76: each operator's period from the release and the operator_changed events. The original
    operator is the first change's "from" (or the deployment's operator when nobody changed)."""
    released = next((e.occurred_at for e in events if e.kind == "released"), deployment.planned_start_at)
    changes = [e for e in events if e.kind == "operator_changed"]
    first = (
        OperatorRef.model_validate(changes[0].payload["from"])
        if changes
        else OperatorRef(id=deployment.operator_id, name=deployment.operator_name)
    )
    periods = [OperatorPeriod(operator=first, from_=released, to=None, changed_by_name=None, reason=None)]
    for e in changes:
        periods[-1].to = e.occurred_at
        periods.append(
            OperatorPeriod(
                operator=OperatorRef.model_validate(e.payload["to"]), from_=e.occurred_at, to=None,
                changed_by_name=e.reported_by_name, reason=e.payload.get("reason"),
            )
        )  # fmt: skip
    return periods


async def operator_periods(session: AsyncSession, user: AuthUser, deployment_id: str) -> list[OperatorPeriod]:
    deployment = await find_deployment(session, user, deployment_id)
    return _periods(deployment, await _events(session, deployment.id))


async def change_operator(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: ChangeOperatorRequest, *, now: datetime,
    app: str | None,
) -> DeploymentOut:  # fmt: skip
    """ADD-76: a new operator takes over mid-shift. The original operator and the handover time stay
    (an operator_changed event); nothing earlier in the history is rewritten (INV-01/02)."""
    deployment = await _for_action(session, user, deployment_id)
    _require_status(deployment, ("released", "departed", "working", "paused"), "change the operator")
    _assert_not_future(now, body.occurred_at, "occurred_at")
    periods = _periods(deployment, await _events(session, deployment.id))
    _not_before(body.occurred_at, periods[-1].from_, "the last operator change" if len(periods) > 1 else "the release")
    operator = await session.get(User, body.operator_id)
    if operator is None or operator.role != "employee" or operator.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "No such operator.", [("operator_id", "No such operator")])
    if operator.id == deployment.operator_id:
        raise Problem(
            "VALIDATION_ERROR",
            "That is the current operator.",
            [("operator_id", f"{operator.name} already operates it")],
        )
    # INV-06: the new operator must not be booked on another active deployment.
    holder = (
        await session.execute(
            select(Deployment)
            .join(Booking, Booking.deployment_id == Deployment.id)
            .where(
                Booking.active.is_(True),
                Booking.resource_type == "operator",
                Booking.resource_id == operator.id,
                Deployment.id != deployment.id,
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if holder is not None:
        message = (
            f"{operator.name} is in deployment {holder.id} ({holder.primary_equipment_code}, {holder.status}) "
            "until it returns"
        )
        raise Problem("BOOKING_CONFLICT", message, [("operator_id", message)])
    old = (
        await session.execute(
            select(Booking).where(
                Booking.deployment_id == deployment.id,
                Booking.resource_type == "operator",
                Booking.active.is_(True),
            )
        )
    ).scalars()
    for booking in old:
        lower = booking.period.lower
        booking.period = Range(lower, max(body.occurred_at, lower) if lower else body.occurred_at, bounds="[)")
        booking.active = False
    await session.flush()
    session.add(
        Booking(
            id=new_id(), deployment_id=deployment.id, resource_type="operator", resource_id=operator.id,
            period=Range(body.occurred_at, None, bounds="[)"), active=True,
        )
    )  # fmt: skip
    payload = {
        "from": {"id": deployment.operator_id, "name": deployment.operator_name},
        "to": {"id": operator.id, "name": operator.name},
        "reason": body.reason,
    }
    _add_event(session, deployment, "operator_changed", body.occurred_at, user, now, payload)
    deployment.operator_id = operator.id
    deployment.operator_name = operator.name
    try:
        await session.flush()
    except IntegrityError as exc:
        if _EXCLUSION_CONSTRAINT not in str(exc.orig):
            raise
        await session.rollback()
        raise Problem(
            "BOOKING_CONFLICT",
            "Another release booked this operator a moment ago. Reload and try again.",
            [FieldError(field="operator_id", message="Booked by another release just now")],
        ) from None
    view = await deployment_view(session, deployment)
    _audit(session, user, deployment, "operator_change", now, app, payload)
    await session.flush()
    return view


async def estimates_for(session: AsyncSession, deployment: Deployment, now: datetime) -> DeploymentEstimates:
    """Gathers the facts and runs the pure engine (spec §12)."""
    events = await _events(session, deployment.id)
    pauses = (await session.execute(select(Pause).where(Pause.deployment_id == deployment.id))).scalars().all()
    camera = (
        await session.execute(
            select(Camera).where(
                Camera.site_id == deployment.site_id,
                Camera.purpose == "scoop_count",
                Camera.assigned_equipment_code == deployment.primary_equipment_code,
            )
        )
    ).scalar_one_or_none()
    accepted = 0
    if camera is not None:
        accepted = int(
            await session.scalar(
                select(func.count())
                .select_from(CvObservation)
                .where(
                    CvObservation.deployment_id == deployment.id,
                    CvObservation.kind == "scoop_cycle",
                    CvObservation.status == "accepted",
                )
            )
            or 0
        )
    measurement = await session.get(OutputMeasurement, deployment.id)
    facts = engine.Facts(
        snapshot=engine.Snapshot.from_dict(deployment.snapshot),
        plan=engine.Plan(
            one_way_distance_km=deployment.one_way_distance_km,
            planned_working_h=deployment.planned_working_h,
            planned_idle_h=deployment.planned_idle_h,
            fuel_at_release_l=deployment.fuel_at_release_l,
            fuel_check_method=deployment.fuel_check_method,
            low_fuel_warning_margin_l=deployment.low_fuel_warning_margin_l,
            status=deployment.status,
        ),
        events=[engine.Event(kind=e.kind, occurred_at=e.occurred_at, payload=e.payload) for e in events],
        pauses=[engine.PauseSpan(started_at=p.started_at, ended_at=p.ended_at) for p in pauses],
        camera=engine.CameraState(health=camera.health, simulated=camera.simulated) if camera else None,
        accepted_cycles=accepted,
        measurement=engine.MeasurementFacts(
            status=measurement.status,
            quantity=measurement.quantity,
            unit=measurement.unit,
            method=measurement.method,
            reason_if_missing=measurement.reason_if_missing,
            measured_by_name=measurement.measured_by_name,
        )
        if measurement
        else None,
    )
    return engine.compute_estimates(facts, now)


async def get_estimates(
    session: AsyncSession, user: AuthUser, deployment_id: str, now: datetime
) -> DeploymentEstimates:
    return await estimates_for(session, await find_deployment(session, user, deployment_id), now)


# --- release (INV-05, INV-06) --------------------------------------------------------------------


def _support_role(category: str) -> str:
    return {"loader": "loader", "tipper": "truck"}.get(category, category)


async def _booking_conflicts(
    session: AsyncSession, machine_fields: list[tuple[str, Equipment]], operator: User
) -> list[FieldError]:
    resource_ids = [m.id for _, m in machine_fields] + [operator.id]
    holders = (
        await session.execute(
            select(Booking.resource_type, Booking.resource_id, Deployment)
            .join(Deployment, Deployment.id == Booking.deployment_id)
            .where(Booking.active.is_(True), Booking.resource_id.in_(resource_ids))
        )
    ).all()
    section_names = {sid: name for sid, name in await session.execute(select(Section.id, Section.name))}

    def describe(d: Deployment) -> str:
        return f"in deployment {d.id} ({section_names.get(d.section_id, d.section_id)}, {d.status}) until it returns"

    held = {(kind, rid): d for kind, rid, d in holders}
    conflicts: list[FieldError] = []
    for field, machine in machine_fields:
        holder = held.get(("equipment", machine.id))
        if holder is not None:
            conflicts.append(FieldError(field=field, message=f"{machine.code} is {describe(holder)}"))
    holder = held.get(("operator", operator.id))
    if holder is not None:
        conflicts.append(FieldError(field="operator_id", message=f"{operator.name} is {describe(holder)}"))
    return conflicts


async def _prestart_problem(session: AsyncSession, machine: Equipment, now: datetime) -> str | None:
    """ADD-07: the machine needs a passed pre-start inspection today; the latest one counts."""
    start, end = local_day_bounds(local_date(now))
    latest = (
        await session.execute(
            select(Inspection)
            .where(
                Inspection.equipment_id == machine.id, Inspection.inspected_at >= start, Inspection.inspected_at < end
            )
            .order_by(Inspection.inspected_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if latest is None:
        return f"{machine.code} has no pre-start inspection today"
    if latest.result != "pass":
        return f"{machine.code} failed its pre-start check at {local_hhmm(latest.inspected_at)}: inspect it again"
    return None


async def release(
    session: AsyncSession, user: AuthUser, body: ReleaseDeploymentRequest, *, now: datetime, app: str | None
) -> DeploymentOut:
    assert_section(user, body.section_id)

    invalid: list[FieldError] = []
    shift = await session.get(Shift, body.shift_id)
    if shift is None or shift.site_id != user.site_id:
        invalid.append(FieldError(field="shift_id", message="No such shift"))
    elif body.section_id not in shift.section_ids:
        invalid.append(FieldError(field="section_id", message="This section is not in the shift"))

    primary = await session.get(Equipment, body.primary_equipment_id)
    if primary is None or primary.site_id != user.site_id:
        primary = None
        invalid.append(FieldError(field="primary_equipment_id", message="No such machine"))

    if primary is not None:
        blocked = await _prestart_problem(session, primary, now)
        if blocked is not None:
            invalid.append(FieldError(field="primary_equipment_id", message=blocked))

    work_area: Geofence | None = None
    # ADD-43: release waits for the ore grading of its work area, so a work area is required.
    if not body.work_area_id:
        invalid.append(FieldError(field="work_area_id", message="Choose the work area"))
    else:
        work_area = await session.get(Geofence, body.work_area_id)
        if work_area is None or work_area.kind != "work_area" or work_area.site_id != user.site_id:
            work_area = None
            invalid.append(FieldError(field="work_area_id", message="Choose one of the site's work areas"))

    supports: list[Equipment] = []
    for i, equipment_id in enumerate(body.support_equipment_ids):
        field = f"support_equipment_ids[{i}]"
        machine = await session.get(Equipment, equipment_id)
        if machine is None or machine.site_id != user.site_id:
            invalid.append(FieldError(field=field, message="No such machine"))
        elif equipment_id == body.primary_equipment_id:
            invalid.append(FieldError(field=field, message="Already the main machine"))
        elif body.support_equipment_ids.index(equipment_id) != i:
            invalid.append(FieldError(field=field, message="Listed twice"))
        elif (blocked := await _prestart_problem(session, machine, now)) is not None:
            # ADD-07: support machines (loader, tippers) need their own passed pre-start check too.
            invalid.append(FieldError(field=field, message=blocked))
        else:
            supports.append(machine)

    operator = await session.get(User, body.operator_id)
    if operator is None or operator.role != "employee" or operator.site_id != user.site_id:
        operator = None
        invalid.append(FieldError(field="operator_id", message="No such operator"))
    if body.planned_finish_at <= body.planned_start_at:
        invalid.append(FieldError(field="planned_finish_at", message="Finish must be after start"))

    profile = await current_profile(session, primary.id, now) if primary else None
    if primary is not None and profile is None:
        invalid.append(FieldError(field="primary_equipment_id", message=f"No operating figures for {primary.code}"))
    if profile is not None and body.fuel_at_release_l > profile.tank_capacity_l:
        tank = int(profile.tank_capacity_l) if profile.tank_capacity_l.is_integer() else profile.tank_capacity_l
        invalid.append(FieldError(field="fuel_at_release_l", message=f"More than the {tank} L tank"))
    if invalid or primary is None or operator is None or profile is None or shift is None:
        raise Problem("VALIDATION_ERROR", "Check the highlighted fields.", invalid)

    # ADD-43: no release to a work area the geologist has not graded for that day.
    release_day = local_date(body.planned_start_at)
    if work_area is not None and await current_grading(session, user.site_id, work_area.id, release_day) is None:
        message = (
            f"{work_area.name} has no ore grading for {release_day.isoformat()}: enter the geologist's grading first"
        )
        raise Problem("ORE_GRADE_REQUIRED", message, [("work_area_id", message)])

    # INV-06: a machine or operator in an active deployment cannot be booked again.
    # Supports keep their request order (unknown and duplicate ids were refused above).
    support_fields = [(f"support_equipment_ids[{i}]", m) for i, m in enumerate(supports)]
    conflicts = await _booking_conflicts(session, [("primary_equipment_id", primary), *support_fields], operator)
    if conflicts:
        raise Problem("BOOKING_CONFLICT", "; ".join(c.message for c in conflicts), conflicts)

    deployment = Deployment(
        id=new_id(),
        tenant_id=user.tenant_id,
        site_id=user.site_id,
        shift_id=shift.id,
        section_id=body.section_id,
        primary_equipment_id=primary.id,
        primary_equipment_code=primary.code,
        operator_id=operator.id,
        operator_name=operator.name,
        support_unavailable_reason=body.support_unavailable_reason,
        status="released",
        planned_start_at=body.planned_start_at,
        planned_finish_at=body.planned_finish_at,
        one_way_distance_km=body.one_way_distance_km,
        planned_working_h=body.planned_working_h,
        planned_idle_h=body.planned_idle_h,
        fuel_at_release_l=body.fuel_at_release_l,
        fuel_check_method=body.fuel_check_method,
        departure_alert_after_min=body.departure_alert_after_min,
        low_fuel_warning_margin_l=body.low_fuel_warning_margin_l,
        cancel_reason=None,
        work_area_id=work_area.id if work_area else None,
        work_area_name=work_area.name if work_area else None,
        supervisor_expected_t=body.expected_output_t,
        operating_profile_id=profile.id,
        # INV-05: a frozen copy; later profile changes never touch it.
        snapshot=profile_view(profile).model_dump(mode="json"),
        released_by_id=user.id,
        created_at=now,
    )
    session.add(deployment)
    await session.flush()
    for position, machine in enumerate(supports):
        session.add(
            DeploymentSupport(
                deployment_id=deployment.id,
                equipment_id=machine.id,
                code=machine.code,
                role=_support_role(machine.category),
                position=position,
            )
        )
    period: Range[datetime] = Range(body.planned_start_at, None, bounds="[)")
    resources = [("equipment", primary.id), *(("equipment", m.id) for m in supports), ("operator", operator.id)]
    for resource_type, resource_id in resources:
        session.add(
            Booking(
                id=new_id(),
                deployment_id=deployment.id,
                resource_type=resource_type,
                resource_id=resource_id,
                period=period,
                active=True,
            )
        )
    try:
        await session.flush()
    except IntegrityError as exc:
        if _EXCLUSION_CONSTRAINT not in str(exc.orig):
            raise
        # A concurrent release booked the same machine or operator first.
        await session.rollback()
        raise Problem(
            "BOOKING_CONFLICT",
            "Another release booked this machine or operator a moment ago. Reload and try again.",
            [FieldError(field="primary_equipment_id", message="Booked by another release just now")],
        ) from None
    for machine in [primary, *supports]:
        machine.status = "deployed"
    _add_event(session, deployment, "released", now, user, now)
    view = await deployment_view(session, deployment)
    _audit(session, user, deployment, "release", now, app, view.model_dump(mode="json", exclude={"snapshot"}))
    await session.flush()
    return view


# --- lifecycle commands --------------------------------------------------------------------------


async def cancel(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: CancelDeploymentRequest, *, now: datetime,
    app: str | None,
) -> DeploymentOut:  # fmt: skip
    deployment = await _for_action(session, user, deployment_id)
    # INV-08: only an undeparted release can be cancelled.
    if deployment.status != "released":
        raise _sequence(
            "This deployment is already cancelled."
            if deployment.status == "cancelled"
            else f"{deployment.primary_equipment_code} has already departed; it cannot be cancelled."
        )
    deployment.status = "cancelled"
    deployment.cancel_reason = body.reason
    _add_event(session, deployment, "cancelled", now, user, now, {"reason": body.reason})
    await free_bookings(session, deployment, now)
    _audit(session, user, deployment, "cancel", now, app, {"reason": body.reason})
    await session.flush()
    return await deployment_view(session, deployment)


async def depart(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: DepartDeploymentRequest, *, now: datetime,
    app: str | None,
) -> DeploymentOut:  # fmt: skip
    deployment = await _for_action(session, user, deployment_id)
    _assert_not_future(now, body.occurred_at, "occurred_at")
    departures = await _events(session, deployment.id, "departed")
    # INV-02: a manual departure may be added beside a camera/GPS one, but only once.
    if deployment.status == "departed" and any(e.source == "manual" for e in departures):
        raise _sequence("A manual departure is already recorded for this deployment.")
    _require_status(deployment, ("released", "departed"), "record a departure")
    _not_before(body.occurred_at, await _first_at(session, deployment.id, "released"), "the release")
    _add_event(session, deployment, "departed", body.occurred_at, user, now, {"note": body.note} if body.note else {})
    deployment.status = "departed"
    _audit(session, user, deployment, "depart", now, app)
    await session.flush()
    return await deployment_view(session, deployment)


async def start(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: OccurredAtRequest, *, now: datetime,
    app: str | None,
) -> DeploymentOut:  # fmt: skip
    deployment = await _for_action(session, user, deployment_id)
    _assert_not_future(now, body.occurred_at, "occurred_at")
    if deployment.status == "released":
        raise _sequence("Record the departure before work starts.", "occurred_at")
    _require_status(deployment, ("departed",), "start work")
    # INV-07: work cannot start before departure.
    _not_before(body.occurred_at, await _first_at(session, deployment.id, "departed"), "the departure")
    _add_event(session, deployment, "work_started", body.occurred_at, user, now)
    deployment.status = "working"
    _audit(session, user, deployment, "start", now, app)
    await session.flush()
    return await deployment_view(session, deployment)


async def start_pause(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: StartPauseRequest, *, now: datetime,
    app: str | None,
) -> PauseOut:  # fmt: skip
    deployment = await _for_action(session, user, deployment_id)
    _assert_not_future(now, body.started_at, "started_at")
    _require_status(deployment, ("working",), "pause")
    _not_before(body.started_at, await _first_at(session, deployment.id, "work_started"), "work start", "started_at")
    _not_before(body.started_at, await _last_at(session, deployment.id, "resumed"), "the last resume", "started_at")
    # INV-12: reason and engine state are required (validated by the request model).
    pause = Pause(
        id=new_id(),
        deployment_id=deployment.id,
        reason=body.reason,
        engine_running=body.engine_running,
        started_at=body.started_at,
        ended_at=None,
    )
    session.add(pause)
    _add_event(
        session, deployment, "paused", body.started_at, user, now,
        {"pause_id": pause.id, "reason": pause.reason, "engine_running": pause.engine_running},
    )  # fmt: skip
    deployment.status = "paused"
    _audit(session, user, deployment, "pause", now, app, {"pause_id": pause.id, "reason": pause.reason})
    await session.flush()
    return pause_view(pause)


async def end_pause(
    session: AsyncSession, user: AuthUser, deployment_id: str, pause_id: str, body: EndPauseRequest, *,
    now: datetime, app: str | None,
) -> PauseOut:  # fmt: skip
    deployment = await _for_action(session, user, deployment_id)
    _assert_not_future(now, body.ended_at, "ended_at")
    pause = await session.get(Pause, pause_id)
    if pause is None or pause.deployment_id != deployment.id:
        raise not_found("Pause")
    if pause.ended_at is not None:
        raise _sequence("This pause has already ended.")
    _require_status(deployment, ("paused",), "resume")
    _not_before(body.ended_at, pause.started_at, "the start of the pause", "ended_at")
    pause.ended_at = body.ended_at
    _add_event(session, deployment, "resumed", body.ended_at, user, now, {"pause_id": pause.id})
    deployment.status = "working"
    _audit(session, user, deployment, "resume", now, app, {"pause_id": pause.id})
    await session.flush()
    return pause_view(pause)


async def _topped_up(session: AsyncSession, equipment_id: str, day: date_type) -> float:
    """Litres recorded as added in the field to a machine on a date (fuel_added events)."""
    start, end = local_day_bounds(day)
    payloads = (
        await session.execute(
            select(DeploymentEvent.payload)
            .join(Deployment, Deployment.id == DeploymentEvent.deployment_id)
            .where(
                Deployment.primary_equipment_id == equipment_id,
                DeploymentEvent.kind == "fuel_added",
                DeploymentEvent.occurred_at >= start,
                DeploymentEvent.occurred_at < end,
            )
        )
    ).scalars()
    return sum(float(p.get("litres") or 0) for p in payloads)


async def fuel_added(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: FuelAddedRequest, *, now: datetime,
    app: str | None,
) -> DeploymentOut:  # fmt: skip
    deployment = await _for_action(session, user, deployment_id)
    _assert_not_future(now, body.occurred_at, "occurred_at")
    _require_status(deployment, ("departed", "working", "paused", "finished"), "record fuel added")
    _not_before(body.occurred_at, await _first_at(session, deployment.id, "departed"), "the departure")
    # ADD-58 (CQ-71): a top-up during a job is only recorded within the machine's plan for the day plus
    # what the Boss approved; beyond it, a fuel request goes to the Boss first.
    day = local_date(body.occurred_at)
    await assert_fuel_allowed(
        session, user.site_id, deployment.primary_equipment_id, deployment.primary_equipment_code, day,
        body.litres, await _topped_up(session, deployment.primary_equipment_id, day),
    )  # fmt: skip
    # A field note, never a ledger line (INV-18): the issue itself is recorded in the fuel ledger.
    _add_event(
        session, deployment, "fuel_added", body.occurred_at, user, now, {"litres": body.litres, "note": body.note}
    )
    _audit(session, user, deployment, "fuel_added", now, app, {"litres": body.litres})
    await session.flush()
    return await deployment_view(session, deployment)


def _check_measurement(body: FinishDeploymentRequest | RecordMeasurementRequest) -> dict[str, Any]:
    """INV-10: either (quantity + unit + method) or (status + reason)."""
    m = body.measurement
    errors: list[FieldError] = []

    def blank(value: str | None) -> bool:
        return value is None or not value.strip()

    if m is None or m.status is None:
        errors.append(FieldError(field="measurement.status", message="Say whether the output was measured"))
    elif m.status == "measured":
        if m.quantity is None:
            errors.append(FieldError(field="measurement.quantity", message="Enter the measured quantity"))
        if m.unit is None:
            errors.append(FieldError(field="measurement.unit", message="Choose a unit"))
        if blank(m.method):
            errors.append(FieldError(field="measurement.method", message="Say how it was measured"))
    elif blank(m.reason_if_missing):
        errors.append(FieldError(field="measurement.reason_if_missing", message="Explain why there is no measurement"))
    if errors or m is None:
        raise Problem(
            "MEASUREMENT_REQUIRED_OR_REASON",
            "Give the measured quantity with unit and method, or a reason it was not measured.",
            errors,
        )
    if m.status == "measured":
        return {"status": "measured", "quantity": m.quantity, "unit": m.unit, "method": (m.method or "").strip(),
                "reason_if_missing": None}  # fmt: skip
    return {"status": m.status, "quantity": None, "unit": None, "method": None,
            "reason_if_missing": (m.reason_if_missing or "").strip()}  # fmt: skip


async def finish(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: FinishDeploymentRequest, *, now: datetime,
    app: str | None,
) -> DeploymentOut:  # fmt: skip
    deployment = await _for_action(session, user, deployment_id)
    measurement = _check_measurement(body)
    _assert_not_future(now, body.occurred_at, "occurred_at")
    if deployment.status == "paused":
        raise _sequence("End the pause before finishing.")
    _require_status(deployment, ("working",), "finish")
    _not_before(body.occurred_at, await _first_at(session, deployment.id, "work_started"), "work start")
    _not_before(body.occurred_at, await _last_at(session, deployment.id, "resumed"), "the last resume")
    stored = {**measurement, "measured_by_name": user.name if measurement["status"] == "measured" else None}
    session.add(OutputMeasurement(deployment_id=deployment.id, recorded_at=now, **stored))
    _add_event(session, deployment, "finished", body.occurred_at, user, now, {"measurement": stored})
    deployment.status = "finished"
    _audit(session, user, deployment, "finish", now, app, {"measurement": stored})
    await session.flush()
    return await deployment_view(session, deployment)


async def record_measurement(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: RecordMeasurementRequest, *, now: datetime,
    app: str | None,
) -> DeploymentOut:  # fmt: skip
    """ADD-08: fills a "not yet available" measurement, once. Later changes are corrections (INV-21)."""
    deployment = await _for_action(session, user, deployment_id)
    measurement = _check_measurement(body)
    if measurement["status"] == "not_yet_available":
        detail = "Enter the measurement, or say it cannot be measured."
        raise Problem("MEASUREMENT_REQUIRED_OR_REASON", detail, [("measurement.status", "Already recorded")])
    _require_status(deployment, ("finished", "returned"), "record the output")
    row = await session.get(OutputMeasurement, deployment.id, with_for_update=True)
    if row is None or row.status != "not_yet_available":
        raise _sequence("The output is already recorded. Request a correction to change it.")
    for name, value in measurement.items():
        setattr(row, name, value)
    row.measured_by_name = user.name if measurement["status"] == "measured" else None
    row.recorded_at = now
    _audit(session, user, deployment, "measurement", now, app, {"measurement": measurement})
    await session.flush()
    return await deployment_view(session, deployment)


async def return_to_base(
    session: AsyncSession, user: AuthUser, deployment_id: str, body: OccurredAtRequest, *, now: datetime,
    app: str | None,
) -> DeploymentOut:  # fmt: skip
    deployment = await _for_action(session, user, deployment_id)
    _assert_not_future(now, body.occurred_at, "occurred_at")
    if deployment.status in ("departed", "working", "paused"):
        raise _sequence("Record the finish before the return.", "occurred_at")
    _require_status(deployment, ("finished",), "record the return")
    # INV-07: return cannot be before finish.
    _not_before(body.occurred_at, await _first_at(session, deployment.id, "finished"), "the finish")
    _add_event(session, deployment, "returned", body.occurred_at, user, now)
    deployment.status = "returned"
    await free_bookings(session, deployment, body.occurred_at)
    _audit(session, user, deployment, "return", now, app)
    await session.flush()
    return await deployment_view(session, deployment)
