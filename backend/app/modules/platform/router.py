"""GET /platform/health, /platform/tenants, /platform/users, /platform/audit, /platform/feature-flags."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.core.auth import AuthUser, require_permission
from app.core.deps import BroadcasterDep, ClockDep, SessionDep, SettingsDep
from app.core.pagination import Page, PageParamsDep, paginate_list
from app.modules.platform import service
from app.modules.platform.schemas import AuditEntry, FeatureFlagOut, PlatformHealth, PlatformUser, TenantOut

router = APIRouter(prefix="/platform", tags=["platform"])

HealthViewer = Annotated[AuthUser, Depends(require_permission("platform.health"))]
TenantViewer = Annotated[AuthUser, Depends(require_permission("platform.tenants"))]
AuditViewer = Annotated[AuthUser, Depends(require_permission("platform.audit"))]
FlagViewer = Annotated[AuthUser, Depends(require_permission("platform.flags"))]


@router.get("/health", response_model=PlatformHealth, summary="API, database, devices and backups")
async def platform_health(
    request: Request,
    user: HealthViewer,
    session: SessionDep,
    clock: ClockDep,
    settings: SettingsDep,
    broadcaster: BroadcasterDep,
) -> PlatformHealth:
    return await service.health(
        session,
        now=clock.now(),
        metrics=request.app.state.metrics,
        ws_connections=broadcaster.connections,
        disk_path=settings.upload_dir,
    )


@router.get("/tenants", response_model=Page[TenantOut], summary="Tenants and their sites")
async def platform_tenants(user: TenantViewer, session: SessionDep, params: PageParamsDep) -> Page[TenantOut]:
    items, cursor = paginate_list(await service.tenants(session), params)
    return Page[TenantOut](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/users", response_model=Page[PlatformUser], summary="Users (no phones or emails)")
async def platform_users(
    user: TenantViewer, session: SessionDep, params: PageParamsDep, tenant_id: str | None = None
) -> Page[PlatformUser]:
    items, cursor = paginate_list(await service.users(session, tenant_id), params)
    return Page[PlatformUser](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/audit", response_model=Page[AuditEntry], summary="Audit log, newest first")
async def platform_audit(
    user: AuditViewer,
    session: SessionDep,
    params: PageParamsDep,
    tenant_id: str | None = None,
    q: str | None = None,
) -> Page[AuditEntry]:
    items, cursor = await service.audit(session, params, tenant_id=tenant_id, q=q)
    return Page[AuditEntry](items=items, next_cursor=cursor, limit_applied=params.limit)


@router.get("/feature-flags", response_model=Page[FeatureFlagOut], summary="Feature flags (read-only)")
async def platform_feature_flags(user: FlagViewer, session: SessionDep, params: PageParamsDep) -> Page[FeatureFlagOut]:
    items, cursor = paginate_list(await service.feature_flags(session), params)
    return Page[FeatureFlagOut](items=items, next_cursor=cursor, limit_applied=params.limit)
