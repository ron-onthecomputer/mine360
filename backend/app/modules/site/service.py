"""Sections, geofences and site settings (CQ-43), mirroring packages/mocks handlers/operations.ts."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import AuthUser
from app.core.errors import FieldError, Problem, not_found
from app.core.pagination import PageParams, paginate
from app.core.permissions import PERMISSIONS, ROLE_PERMISSIONS, ROLES
from app.modules.identity.models import Section, User
from app.modules.site.models import Geofence, SafetyRuleAck, SafetyRules, SiteSettings
from app.modules.site.schemas import (
    AcknowledgeSafetyRulesRequest,
    GeofenceOut,
    LockedReason,
    OperatingRules,
    RolePermissionsOut,
    SafetyRulesOut,
    SectionOut,
    SiteSettingsOut,
    UpdateOperatingRulesRequest,
    UpdateRolePermissionsRequest,
    UpdateSafetyRulesRequest,
)

# Platform admins are managed by our team in the Admin app, never by a tenant.
TENANT_ROLES: tuple[str, ...] = tuple(r for r in ROLES if r != "platform_admin")
TENANT_PERMISSIONS: tuple[str, ...] = tuple(p for p in PERMISSIONS if not p.startswith("platform."))

DEFAULT_RULES = OperatingRules(
    default_departure_alert_after_min=15,
    default_low_fuel_warning_margin_l=10,
    pause_delay_after_min=30,
    slow_cycle_threshold_pct=25,
    pm_may_record_fuel_issue=True,
)


@dataclass(frozen=True)
class Lock:
    permission: str
    reason: str
    keep: bool  # True: the role must keep it; False: the role may never have it


# Permissions that never change for a role, with the reason shown in Settings.
LOCKED: dict[str, tuple[Lock, ...]] = {
    # SCP-10
    "supervisor": (
        Lock("fuel.issue", "Supervisors never issue fuel: they request it (client rule SCP-10).", False),
        # ADD-11
        Lock("request.decide", "Supervisors escalate requests; the Project Manager decides (ADD-11).", False),
        # ADD-22
        Lock("user.manage", "Supervisors manage employee accounts of their own sections only (ADD-22).", False),
    ),
    "project_manager": (
        Lock("settings.manage", "The Project Manager always keeps access to Settings.", True),
        Lock("user.manage", "The Project Manager always manages the accounts (ADD-22).", True),
        # ADD-15
        Lock("shift.plan", "Section supervisors plan shifts; the Project Manager sets the targets (ADD-15).", False),
    ),
    "employee": (
        Lock("fuel.issue", "Only the Fuel Controller or the Project Manager issues fuel.", False),
        Lock("user.manage", "Employees do not manage accounts.", False),
        Lock("user.manage.crew", "Employees do not manage accounts.", False),
    ),
}


# --- safety rules (ADD-12) -----------------------------------------------------------------


async def _rules_view(session: AsyncSession, user: AuthUser, row: SafetyRules | None) -> SafetyRulesOut:
    ack = (
        await session.execute(
            select(SafetyRuleAck)
            .where(SafetyRuleAck.user_id == user.id, SafetyRuleAck.site_id == user.site_id)
            .order_by(SafetyRuleAck.version.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    return SafetyRulesOut(
        version=row.version if row else 0, rules=list(row.rules) if row else [],
        updated_by_name=row.updated_by_name if row else None, updated_at=row.updated_at if row else None,
        acknowledged_version=ack.version if ack else None, acknowledged_at=ack.acknowledged_at if ack else None,
    )  # fmt: skip


async def get_safety_rules(session: AsyncSession, user: AuthUser) -> SafetyRulesOut:
    return await _rules_view(session, user, await session.get(SafetyRules, user.site_id))


async def update_safety_rules(
    session: AsyncSession, user: AuthUser, body: UpdateSafetyRulesRequest, *, now: datetime, app: str | None
) -> SafetyRulesOut:
    row = await session.get(SafetyRules, user.site_id, with_for_update=True)
    current = row.version if row else 0
    if body.version != current:
        who = row.updated_by_name if row and row.updated_by_name else "another user"
        raise Problem("VERSION_CONFLICT", f"Someone changed the safety rules since you opened them ({who}).")
    rules = [r.strip() for r in body.rules if r.strip()]
    before = list(row.rules) if row else []
    if row is None:
        row = SafetyRules(site_id=user.site_id, tenant_id=user.tenant_id, version=0, rules=[])
        session.add(row)
    # Every change is a new version: everyone acknowledges the new rules again.
    row.version = current + 1
    row.rules = rules
    row.updated_by_name = user.name
    row.updated_at = now
    record_audit(
        session, at=now, action="safety_rules.update", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="safety_rules", target_id=user.site_id,
        before={"rules": before}, after={"rules": rules, "version": row.version},
    )  # fmt: skip
    await session.flush()
    return await _rules_view(session, user, row)


async def acknowledge_safety_rules(
    session: AsyncSession, user: AuthUser, body: AcknowledgeSafetyRulesRequest, *, now: datetime, app: str | None
) -> SafetyRulesOut:
    row = await session.get(SafetyRules, user.site_id)
    if row is None or body.version != row.version:
        raise Problem("VERSION_CONFLICT", "The safety rules changed. Read the new rules and confirm again.")
    if await session.get(SafetyRuleAck, (user.id, user.site_id, row.version)) is None:
        session.add(SafetyRuleAck(user_id=user.id, site_id=user.site_id, version=row.version, acknowledged_at=now))
        record_audit(
            session, at=now, action="safety_rules.acknowledge", tenant_id=user.tenant_id, actor_id=user.id,
            actor_name=user.name, app=app, target_type="safety_rules", target_id=user.site_id,
            after={"version": row.version},
        )  # fmt: skip
        await session.flush()
    return await _rules_view(session, user, row)


# --- sections and geofences ----------------------------------------------------------------


async def list_sections(
    session: AsyncSession, user: AuthUser, params: PageParams
) -> tuple[list[SectionOut], str | None]:
    statement = select(Section).where(Section.site_id == user.site_id)
    rows, cursor = await paginate(
        session, statement, sort=Section.name, id_column=Section.id, params=params, descending=False
    )
    supervisor_ids = {s.supervisor_id for s in rows if s.supervisor_id}
    names: dict[str, str] = {}
    if supervisor_ids:
        rows_ = await session.execute(select(User.id, User.name).where(User.id.in_(supervisor_ids)))
        names = {user_id: name for user_id, name in rows_}
    items = [
        SectionOut(
            id=s.id,
            name=s.name,
            supervisor_name=names.get(s.supervisor_id) if s.supervisor_id else None,
            supervisor_id=s.supervisor_id,
        )
        for s in rows
    ]
    return items, cursor


async def list_geofences(
    session: AsyncSession, user: AuthUser, params: PageParams
) -> tuple[list[GeofenceOut], str | None]:
    statement = select(Geofence).where(Geofence.site_id == user.site_id)
    rows, cursor = await paginate(
        session, statement, sort=Geofence.id, id_column=Geofence.id, params=params, descending=False
    )
    return [GeofenceOut(id=g.id, name=g.name, kind=g.kind, geojson=g.geojson) for g in rows], cursor


async def geofences_of_kind(session: AsyncSession, site_id: str, kind: str) -> Sequence[Geofence]:
    return (
        (await session.execute(select(Geofence).where(Geofence.site_id == site_id, Geofence.kind == kind)))
        .scalars()
        .all()
    )


# --- settings --------------------------------------------------------------------------------


def default_settings(site_id: str, tenant_id: str) -> SiteSettings:
    return SiteSettings(
        site_id=site_id,
        tenant_id=tenant_id,
        **DEFAULT_RULES.model_dump(),
        role_permissions={role: list(ROLE_PERMISSIONS[role]) for role in ROLES},
        version=1,
        updated_by_name=None,
        updated_at=None,
    )


async def settings_row(
    session: AsyncSession, site_id: str, tenant_id: str, *, for_update: bool = False
) -> SiteSettings:
    statement = select(SiteSettings).where(SiteSettings.site_id == site_id)
    if for_update:
        statement = statement.with_for_update()
    row = (await session.execute(statement)).scalar_one_or_none()
    if row is None:
        row = default_settings(site_id, tenant_id)
        session.add(row)
        await session.flush()
    return row


def operating_rules(row: SiteSettings) -> OperatingRules:
    return OperatingRules(
        default_departure_alert_after_min=row.default_departure_alert_after_min,
        default_low_fuel_warning_margin_l=row.default_low_fuel_warning_margin_l,
        pause_delay_after_min=row.pause_delay_after_min,
        slow_cycle_threshold_pct=row.slow_cycle_threshold_pct,
        pm_may_record_fuel_issue=row.pm_may_record_fuel_issue,
    )


def settings_view(row: SiteSettings) -> SiteSettingsOut:
    roles: list[RolePermissionsOut] = []
    for role in TENANT_ROLES:
        locks = LOCKED.get(role, ())
        locked = {lock.permission for lock in locks}
        granted = set(row.role_permissions.get(role, ROLE_PERMISSIONS[role]))
        roles.append(
            RolePermissionsOut(
                role=role,
                permissions=[p for p in PERMISSIONS if p in granted],
                editable=[p for p in TENANT_PERMISSIONS if p not in locked],
                locked_reasons=[LockedReason(permission=lock.permission, reason=lock.reason) for lock in locks],
            )
        )
    return SiteSettingsOut(
        operating_rules=operating_rules(row),
        roles=roles,
        version=row.version,
        updated_by_name=row.updated_by_name,
        updated_at=row.updated_at,
    )


async def get_settings(session: AsyncSession, user: AuthUser) -> SiteSettingsOut:
    return settings_view(await settings_row(session, user.site_id, user.tenant_id))


def _check_version(row: SiteSettings, version: int) -> None:
    if version != row.version:
        # CONTRACT-PROPOSAL (CQ-43): an edit based on an old version.
        raise Problem(
            "VERSION_CONFLICT",
            f"Someone changed the settings since you opened them ({row.updated_by_name or 'another user'}). "
            "Reload and try again.",
        )


async def update_operating_rules(
    session: AsyncSession, user: AuthUser, body: UpdateOperatingRulesRequest, *, now: datetime, app: str | None
) -> SiteSettingsOut:
    row = await settings_row(session, user.site_id, user.tenant_id, for_update=True)
    _check_version(row, body.version)
    before = operating_rules(row).model_dump()
    rules = OperatingRules.model_validate(body.model_dump(exclude={"version"}))
    for field, value in rules.model_dump().items():
        setattr(row, field, value)
    row.version += 1
    row.updated_by_name = user.name
    row.updated_at = now
    record_audit(
        session, at=now, action="settings.operating_rules", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="site_settings", target_id=row.site_id,
        before=before, after=rules.model_dump(),
    )  # fmt: skip
    await session.flush()
    return settings_view(row)


async def update_role_permissions(
    session: AsyncSession,
    user: AuthUser,
    role: str,
    body: UpdateRolePermissionsRequest,
    *,
    now: datetime,
    app: str | None,
) -> SiteSettingsOut:
    if role not in TENANT_ROLES:
        raise not_found("Role")
    row = await settings_row(session, user.site_id, user.tenant_id, for_update=True)
    _check_version(row, body.version)
    wanted = list(dict.fromkeys(body.permissions))
    errors: list[FieldError] = []
    for permission in wanted:
        if permission.startswith("platform."):
            errors.append(FieldError(field="permissions", message=f"{permission} is for the Mine360 team only"))
    for lock in LOCKED.get(role, ()):
        if lock.keep and lock.permission not in wanted:
            errors.append(FieldError(field="permissions", message=lock.reason))
        if not lock.keep and lock.permission in wanted:
            errors.append(FieldError(field="permissions", message=lock.reason))
    if errors:
        raise Problem("VALIDATION_ERROR", " ".join(e.message for e in errors), errors)

    before = list(row.role_permissions.get(role, ROLE_PERMISSIONS[role]))
    row.role_permissions = {**row.role_permissions, role: [p for p in PERMISSIONS if p in set(wanted)]}
    row.version += 1
    row.updated_by_name = user.name
    row.updated_at = now
    record_audit(
        session, at=now, action="settings.role_permissions", tenant_id=user.tenant_id, actor_id=user.id,
        actor_name=user.name, app=app, target_type="role", target_id=role,
        before={"permissions": before}, after={"permissions": row.role_permissions[role]},
    )  # fmt: skip
    await session.flush()
    return settings_view(row)
