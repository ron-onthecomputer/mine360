"""GET /sections, GET /geofences, GET /settings, PUT /settings/operating-rules, PUT /settings/roles/{role}."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.core.auth import AuthUser, CurrentUser, require_permission
from app.core.client_app import client_app
from app.core.deps import ClockDep, SessionDep
from app.core.idempotency import IdempotencyDep
from app.core.pagination import Page, PageParamsDep
from app.core.permissions import Role
from app.modules.site import service
from app.modules.site.schemas import (
    AcknowledgeSafetyRulesRequest,
    GeofenceOut,
    SafetyRulesOut,
    SectionOut,
    SiteSettingsOut,
    UpdateOperatingRulesRequest,
    UpdateRolePermissionsRequest,
    UpdateSafetyRulesRequest,
)

router = APIRouter(tags=["site"])

SettingsReader = Annotated[AuthUser, Depends(require_permission("settings.manage", "deployment.release"))]
SettingsManager = Annotated[AuthUser, Depends(require_permission("settings.manage"))]


@router.get("/sections", response_model=Page[SectionOut], summary="Sections of the site")
async def list_sections(user: CurrentUser, session: SessionDep, params: PageParamsDep) -> Page[SectionOut]:
    items, cursor = await service.list_sections(session, user, params)
    return Page[SectionOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/geofences", response_model=Page[GeofenceOut], summary="Geofences of the site")
async def list_geofences(user: CurrentUser, session: SessionDep, params: PageParamsDep) -> Page[GeofenceOut]:
    items, cursor = await service.list_geofences(session, user, params)
    return Page[GeofenceOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/safety-rules", response_model=SafetyRulesOut, summary="Site safety rules (ADD-12)")
async def get_safety_rules(user: CurrentUser, session: SessionDep) -> SafetyRulesOut:
    return await service.get_safety_rules(session, user)


@router.put("/safety-rules", response_model=SafetyRulesOut, summary="Change the safety rules (new version)")
async def update_safety_rules(
    body: UpdateSafetyRulesRequest,
    request: Request,
    user: SettingsManager,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> SafetyRulesOut:
    result = await service.update_safety_rules(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.post("/safety-rules/acknowledge", response_model=SafetyRulesOut, summary="I have read the rules")
async def acknowledge_safety_rules(
    body: AcknowledgeSafetyRulesRequest,
    request: Request,
    user: CurrentUser,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> SafetyRulesOut:
    result = await service.acknowledge_safety_rules(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.get("/settings", response_model=SiteSettingsOut, summary="Operating rules and role permissions")
async def get_settings(user: SettingsReader, session: SessionDep) -> SiteSettingsOut:
    # Supervisors read the release defaults; only the PM changes settings.
    return await service.get_settings(session, user)


@router.put("/settings/operating-rules", response_model=SiteSettingsOut, summary="Change the operating rules")
async def update_operating_rules(
    body: UpdateOperatingRulesRequest,
    request: Request,
    user: SettingsManager,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> SiteSettingsOut:
    result = await service.update_operating_rules(session, user, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)


@router.put("/settings/roles/{role}", response_model=SiteSettingsOut, summary="Change a role's permissions")
async def update_role_permissions(
    role: Role,
    body: UpdateRolePermissionsRequest,
    request: Request,
    user: SettingsManager,
    session: SessionDep,
    clock: ClockDep,
    idem: IdempotencyDep,
) -> SiteSettingsOut:
    result = await service.update_role_permissions(session, user, role, body, now=clock.now(), app=client_app(request))
    return await idem.commit(session, result)
