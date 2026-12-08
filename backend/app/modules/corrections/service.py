"""Corrections (INV-21; mock: handlers/corrections.ts).

A correction is a request: the original record is never edited. Once another person accepts it,
reads of that record apply it ("current value"), and the full history stays visible.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.clock import ensure_utc, to_iso_utc
from app.core.errors import Problem, not_found
from app.core.ids import new_id
from app.core.pagination import PageParams, paginate
from app.core.scope import assert_section, can_see_section
from app.modules.corrections.models import Correction
from app.modules.corrections.schemas import CorrectionDecisionRequest, CorrectionOut, CreateCorrectionRequest
from app.modules.deployments.models import Deployment, DeploymentEvent
from app.modules.fuel.models import FuelMovement
from app.modules.production.models import MaterialRecord

FieldKind = Literal["number", "text", "time"]

# Correctable fields per record type and their value kind (everything else is refused).
CORRECTABLE: dict[str, dict[str, FieldKind]] = {
    "deployment": {
        "one_way_distance_km": "number",
        "planned_working_h": "number",
        "planned_idle_h": "number",
        "fuel_at_release_l": "number",
        "fuel_check_method": "text",
        "support_unavailable_reason": "text",
        "supervisor_expected_t": "number",
    },
    "deployment_event": {"occurred_at": "time"},
    "material_record": {
        "quantity": "number",
        "method": "text",
        "occurred_at": "time",
        "reporting_period": "text",
        "from_section": "text",
        "to_section": "text",
    },
    "fuel_movement": {"litres": "number", "occurred_at": "time", "evidence": "text"},
    # ADD-29: costs are append-only; their corrections are applied when read (finance.service).
    "cost_entry": {"amount": "number", "description": "text"},
}
# Record types whose reads apply accepted corrections. Deployment figures stay as released: the
# estimates use the frozen snapshot and plan (INV-05); their corrections are a decided history.
APPLIED_ON_READ = ("material_record", "fuel_movement")


@dataclass(frozen=True)
class Target:
    record: Any
    section_id: str | None
    site_id: str


async def find_target(session: AsyncSession, target_type: str, target_id: str) -> Target | None:
    if target_type == "deployment":
        deployment = await session.get(Deployment, target_id)
        return Target(deployment, deployment.section_id, deployment.site_id) if deployment else None
    if target_type == "deployment_event":
        event = await session.get(DeploymentEvent, target_id)
        if event is None:
            return None
        parent = await session.get(Deployment, event.deployment_id)
        return Target(event, parent.section_id if parent else None, parent.site_id if parent else "")
    if target_type == "material_record":
        record = await session.get(MaterialRecord, target_id)
        return Target(record, None, record.site_id) if record else None
    if target_type == "fuel_movement":
        movement = await session.get(FuelMovement, target_id)
        return Target(movement, None, movement.site_id) if movement else None
    if target_type == "cost_entry":
        from app.modules.finance.models import CostEntry  # local: finance reads corrections

        cost = await session.get(CostEntry, target_id)
        return Target(cost, None, cost.site_id) if cost else None
    return None


EVENT_LABELS = {
    "released": "Released", "departed": "Departed", "work_started": "Work started", "paused": "Paused",
    "resumed": "Resumed", "fuel_added": "Fuel added", "finished": "Finished", "returned": "Returned",
    "cancelled": "Cancelled",
}  # fmt: skip
STAGE_LABELS = {
    "excavated": "Excavated", "loaded_to_tipper": "Loaded to tippers", "stockpiled": "Stockpiled",
    "plant_fed": "Plant fed", "processed": "Processed",
    "gold_recovered": "Gold recovered",
}  # fmt: skip


async def target_label(session: AsyncSession, target_type: str, record: Any) -> str | None:
    """ADD-09: what the correction is about, in words."""
    if isinstance(record, DeploymentEvent):
        parent = await session.get(Deployment, record.deployment_id)
        code = parent.primary_equipment_code if parent else "Deployment"
        return f"{code} · {EVENT_LABELS.get(record.kind, record.kind)}"
    if isinstance(record, Deployment):
        return f"{record.primary_equipment_code} deployment"
    if isinstance(record, MaterialRecord):
        return f"{STAGE_LABELS.get(record.stage, record.stage)} · {record.quantity:g} {record.unit}"
    if isinstance(record, FuelMovement):
        what = {"delivery": "Fuel delivery", "issue": "Fuel issue", "count_adjustment": "Fuel count"}.get(record.kind)
        return f"{what or 'Fuel'} · {record.equipment_code}" if record.equipment_code else what
    if type(record).__name__ == "CostEntry":
        return f"Cost · {record.description[:60]}"
    return None


def _json_value(value: Any) -> Any:
    if isinstance(value, datetime):
        return to_iso_utc(value)
    if isinstance(value, Decimal):
        return float(value)
    return value


def _check_value(kind: FieldKind, value: Any) -> Any:
    if value is None:
        if kind == "time":
            raise Problem("VALIDATION_ERROR", "A time is required.", [("new_value", "Enter a time")])
        return None
    if kind == "number":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise Problem("VALIDATION_ERROR", "Enter a number.", [("new_value", "Must be a number")])
        if value < 0:
            raise Problem("VALIDATION_ERROR", "Cannot be negative.", [("new_value", "Cannot be negative")])
        return value
    if not isinstance(value, str):
        raise Problem("VALIDATION_ERROR", "Enter text.", [("new_value", "Must be text")])
    if kind == "time":
        try:
            return to_iso_utc(ensure_utc(datetime.fromisoformat(value.replace("Z", "+00:00"))))
        except ValueError as exc:
            raise Problem("VALIDATION_ERROR", "Enter an ISO 8601 time.", [("new_value", "Invalid time")]) from exc
    return value.strip()


def view(row: Correction, user: AuthUser) -> CorrectionOut:
    return CorrectionOut(
        id=row.id,
        target_type=row.target_type,
        target_id=row.target_id,
        target_label=row.target_label,
        field=row.field,
        old_value=row.old_value,
        new_value=row.new_value,
        reason=row.reason,
        requested_by_name=row.requested_by_name,
        requested_at=row.requested_at,
        decision=row.decision,
        decided_by_name=row.decided_by_name,
        decision_note=row.decision_note,
        requested_by_me=row.requested_by_id == user.id,
    )


def _can_see(user: AuthUser, row: Correction) -> bool:
    if row.requested_by_id == user.id:
        return True
    if not user.has("correction.decide"):
        return False
    # Site-wide deciders (ADD-37: the Site manager) see every section; anyone else only their own.
    return row.section_id is None or can_see_section(user, row.section_id)


async def list_corrections(
    session: AsyncSession,
    user: AuthUser,
    params: PageParams,
    *,
    decision: str | None,
    target_type: str | None,
    target_id: str | None,
) -> tuple[list[CorrectionOut], str | None]:
    statement = select(Correction).where(Correction.site_id == user.site_id)
    if not user.has("correction.decide"):
        statement = statement.where(Correction.requested_by_id == user.id)
    elif not user.site_wide:
        statement = statement.where(
            (Correction.requested_by_id == user.id)
            | Correction.section_id.is_(None)
            | Correction.section_id.in_(user.section_ids)
        )
    if decision is not None:
        statement = statement.where(Correction.decision == decision)
    if target_type is not None:
        statement = statement.where(Correction.target_type == target_type)
    if target_id is not None:
        statement = statement.where(Correction.target_id == target_id)
    rows, cursor = await paginate(
        session, statement, sort=Correction.requested_at, id_column=Correction.id, params=params
    )
    return [view(r, user) for r in rows if _can_see(user, r)], cursor


async def create_correction(
    session: AsyncSession, user: AuthUser, body: CreateCorrectionRequest, *, now: datetime, app: str | None
) -> CorrectionOut:
    fields = CORRECTABLE.get(body.target_type)
    if fields is None:
        raise Problem(
            "VALIDATION_ERROR",
            "This kind of record cannot be corrected here.",
            [("target_type", f"One of: {', '.join(CORRECTABLE)}")],
        )
    target = await find_target(session, body.target_type, body.target_id)
    if target is None or target.site_id != user.site_id:
        raise Problem("VALIDATION_ERROR", "Record not found.", [("target_id", "No such record")])
    if target.section_id:
        assert_section(user, target.section_id)
    kind = fields.get(body.field)
    if kind is None:
        raise Problem("VALIDATION_ERROR", "That field cannot be corrected.", [("field", "Not a correctable field")])
    new_value = _check_value(kind, body.new_value)
    current = await current_values(session, body.target_type, body.target_id)
    old_value = current.get(body.field, _json_value(getattr(target.record, body.field)))
    row = Correction(
        id=new_id(), tenant_id=user.tenant_id, site_id=user.site_id, target_type=body.target_type,
        target_id=body.target_id, section_id=target.section_id, field=body.field,
        target_label=await target_label(session, body.target_type, target.record), old_value=old_value,
        new_value=new_value, reason=body.reason, requested_by_id=user.id, requested_by_name=user.name,
        requested_at=now, decision="pending",
    )  # fmt: skip
    session.add(row)
    try:
        await session.flush()
    except IntegrityError as exc:
        if "uq_corrections_pending_field" not in str(exc.orig):
            raise
        await session.rollback()
        raise Problem("SEQUENCE_VIOLATION", "A correction for this field is already waiting for a decision.") from None
    record_audit(
        session, at=now, action="correction.request", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type=body.target_type, target_id=body.target_id,
        before={body.field: old_value}, after={body.field: new_value, "reason": body.reason},
    )  # fmt: skip
    await session.flush()
    return view(row, user)


async def decide_correction(
    session: AsyncSession,
    user: AuthUser,
    correction_id: str,
    body: CorrectionDecisionRequest,
    *,
    now: datetime,
    app: str | None,
) -> CorrectionOut:
    row = (
        await session.execute(
            select(Correction)
            .where(Correction.id == correction_id, Correction.site_id == user.site_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        raise not_found("Correction")
    if row.section_id:
        assert_section(user, row.section_id)
    # INV-21: a requester cannot approve (or reject) their own request.
    if row.requested_by_id == user.id:
        raise Problem("FORBIDDEN", "You cannot decide your own correction request. Another approver must decide it.")
    if row.decision != "pending":
        raise Problem("SEQUENCE_VIOLATION", f"This correction was already {row.decision}.")
    row.decision = body.decision
    row.decided_by_id = user.id
    row.decided_by_name = user.name
    row.decided_at = now
    row.decision_note = body.note
    record_audit(
        session, at=now, action=f"correction.{body.decision}", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type=row.target_type, target_id=row.target_id,
        after={"correction_id": row.id, "field": row.field, "new_value": row.new_value, "note": body.note},
    )  # fmt: skip
    await session.flush()
    return view(row, user)


# --- the "current value" read path ---------------------------------------------------------------


async def current_values(session: AsyncSession, target_type: str, target_id: str) -> dict[str, Any]:
    """Accepted corrections of one record, latest decision per field."""
    return (await _accepted(session, target_type, [target_id])).get(target_id, {})


async def _accepted(session: AsyncSession, target_type: str, ids: Sequence[str]) -> dict[str, dict[str, Any]]:
    if not ids:
        return {}
    rows = (
        await session.execute(
            select(Correction)
            .where(
                Correction.target_type == target_type,
                Correction.target_id.in_(list(ids)),
                Correction.decision == "accepted",
            )
            .order_by(Correction.decided_at.asc())
        )
    ).scalars()
    overrides: dict[str, dict[str, Any]] = {}
    for row in rows:
        overrides.setdefault(row.target_id, {})[row.field] = row.new_value
    return overrides


async def apply_accepted[M: BaseModel](session: AsyncSession, target_type: str, views: Sequence[M]) -> list[M]:
    """Returns the views with accepted corrections applied (the stored rows never change)."""
    if target_type not in APPLIED_ON_READ:
        return list(views)
    overrides = await _accepted(session, target_type, [str(getattr(v, "id")) for v in views])  # noqa: B009
    result: list[M] = []
    for item in views:
        changes = overrides.get(str(getattr(item, "id")))  # noqa: B009
        result.append(item.model_validate({**item.model_dump(mode="json"), **changes}) if changes else item)
    return result
