"""Read-only views for our platform team (reference: handlers/platform.ts, handlers/misc.ts).

Only `platform.*` permissions reach these; a platform admin holds no business permissions, so
client business endpoints answer 403 (role-scope: "No client business data").
"""

from __future__ import annotations

import shutil
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import AuditLog
from app.core.metrics import RequestMetrics
from app.core.pagination import PageParams, paginate
from app.modules.cameras.models import Camera
from app.modules.identity.models import RefreshToken, Site, Tenant, User
from app.modules.platform.models import FeatureFlag, PlatformState
from app.modules.platform.schemas import (
    ApiHealth,
    AuditEntry,
    DbHealth,
    FeatureFlagOut,
    PlatformDevice,
    PlatformHealth,
    PlatformUser,
    TenantOut,
    TenantSite,
)
from app.modules.telematics.models import GpsTracker

# ADD-37: Site managers work from phones in Management; "supervisor" stays for sign-ins before it.
PHONE_APPS = ("employee", "supervisor", "management")
PHONE_ACTIVE_WITHIN = timedelta(hours=1)


# --- health ----------------------------------------------------------------------------------------


def disk_used_pct(path: Path) -> float:
    """How full the disk holding `path` is (the nearest existing parent)."""
    probe = path
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    usage = shutil.disk_usage(probe)
    return round(usage.used / usage.total * 100, 1) if usage.total else 0.0


async def _last_sign_ins(session: AsyncSession, user_ids: list[str] | None = None) -> dict[str, datetime]:
    """Each user's latest sign-in: the start of their newest refresh-token family."""
    families = select(
        RefreshToken.user_id.label("user_id"), func.min(RefreshToken.issued_at).label("started")
    ).group_by(RefreshToken.user_id, RefreshToken.family_id)
    if user_ids is not None:
        families = families.where(RefreshToken.user_id.in_(user_ids))
    sub = families.subquery()
    rows = (await session.execute(select(sub.c.user_id, func.max(sub.c.started)).group_by(sub.c.user_id))).all()
    return {user_id: started for user_id, started in rows}


async def devices(session: AsyncSession, now: datetime) -> list[PlatformDevice]:
    out: list[PlatformDevice] = []
    for tracker in (await session.execute(select(GpsTracker).order_by(GpsTracker.name))).scalars():
        out.append(
            PlatformDevice(
                id=tracker.id, kind="gps_tracker", name=tracker.name, last_seen_at=tracker.last_seen_at,
                status=tracker.status, simulated=tracker.simulated,
            )
        )  # fmt: skip
    phones = (
        await session.execute(
            select(User.id, User.name, User.role, func.max(RefreshToken.issued_at))
            .join(RefreshToken, RefreshToken.user_id == User.id)
            .where(RefreshToken.client_app.in_(PHONE_APPS))
            .group_by(User.id, User.name, User.role)
            .order_by(User.name)
        )
    ).all()
    for user_id, name, role, last_seen in phones:
        label = "manager" if role == "site_manager" else role.replace("_", " ")
        out.append(
            PlatformDevice(
                id=f"phn_{user_id}", kind="phone", name=f"{name} ({label} phone)", last_seen_at=last_seen,
                status="ok" if now - last_seen <= PHONE_ACTIVE_WITHIN else "stale", simulated=False,
            )
        )  # fmt: skip
    for camera in (await session.execute(select(Camera).order_by(Camera.name))).scalars():
        out.append(
            PlatformDevice(
                id=camera.id, kind="camera", name=camera.name, last_seen_at=camera.last_frame_at,
                status=camera.health, simulated=camera.simulated,
            )
        )  # fmt: skip
    return out


async def health(
    session: AsyncSession,
    *,
    now: datetime,
    metrics: RequestMetrics,
    ws_connections: int,
    disk_path: Path,
) -> PlatformHealth:
    api = metrics.summary()
    db_ok = True
    try:
        newest = await session.scalar(select(func.max(GpsTracker.last_seen_at)).where(GpsTracker.status == "ok"))
        state = await session.get(PlatformState, 1)
    except Exception:
        db_ok, newest, state = False, None, None
    return PlatformHealth(
        api=ApiHealth(p95_ms=api.p95_ms, error_rate=api.error_rate),
        db=DbHealth(ok=db_ok, disk_pct=disk_used_pct(disk_path)),
        # How far behind the newest tracker fix is (0 when no tracker reports).
        ingest_lag_s=max(0.0, round((now - newest).total_seconds(), 1)) if newest else 0.0,
        ws_connections=ws_connections,
        last_backup_at=state.last_backup_at if state else None,
        devices=await devices(session, now) if db_ok else [],
    )


# --- tenants and users -------------------------------------------------------------------------------


async def tenants(session: AsyncSession) -> list[TenantOut]:
    sites: dict[str, list[TenantSite]] = defaultdict(list)
    for site in (await session.execute(select(Site).order_by(Site.name))).scalars():
        sites[site.tenant_id].append(TenantSite(id=site.id, name=site.name))
    counts = {
        k: v for k, v in (await session.execute(select(User.tenant_id, func.count()).group_by(User.tenant_id))).all()
    }
    return [
        TenantOut(
            id=t.id,
            name=t.name,
            status=t.status,
            sites=sites[t.id],
            user_count=int(counts.get(t.id, 0)),
            created_at=t.created_at,
        )
        for t in (await session.execute(select(Tenant).order_by(Tenant.created_at))).scalars()
    ]


async def users(session: AsyncSession, tenant_id: str | None) -> list[PlatformUser]:
    statement = select(User).order_by(User.tenant_id, User.name)
    if tenant_id is not None:
        statement = statement.where(User.tenant_id == tenant_id)
    rows = (await session.execute(statement)).scalars().all()
    signed_in = await _last_sign_ins(session, [u.id for u in rows])
    return [
        PlatformUser(
            id=u.id,
            name=u.name,
            role=u.role,
            tenant_id=u.tenant_id,
            status="active" if u.active else "disabled",
            last_sign_in_at=signed_in.get(u.id),
        )
        for u in rows
    ]


# --- audit -----------------------------------------------------------------------------------------------


def _scalar(value: Any) -> str | None:
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, (str, int, float)):
        return str(value)
    if isinstance(value, dict) and {"amount", "currency"} <= value.keys():
        return f"{value['amount']} {value['currency']}"
    return None


def summarize(entry: AuditLog) -> str:
    """One readable line: what was done, to what, with the key figures recorded."""
    given = (entry.after or {}).get("summary")
    if isinstance(given, str) and given:
        return given[:300]
    label = entry.action.replace(".", " ").replace("_", " ")
    target = (
        f" {entry.target_type.replace('_', ' ')} {entry.target_id}" if entry.target_type and entry.target_id else ""
    )
    details = [f"{k.replace('_', ' ')} {text}" for k, v in (entry.after or {}).items() if (text := _scalar(v))]
    summary = f"{label}{target}"
    if details:
        summary += f" ({', '.join(details[:4])})"
    return summary[:300]


async def audit(
    session: AsyncSession, params: PageParams, *, tenant_id: str | None, q: str | None
) -> tuple[list[AuditEntry], str | None]:
    statement = select(AuditLog).where(AuditLog.tenant_id.is_not(None))
    if tenant_id is not None:
        statement = statement.where(AuditLog.tenant_id == tenant_id)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        statement = statement.where(
            or_(
                AuditLog.actor_name.ilike(pattern),
                AuditLog.action.ilike(pattern),
                AuditLog.target_type.ilike(pattern),
                AuditLog.target_id.ilike(pattern),
            )
        )
    rows, cursor = await paginate(session, statement, sort=AuditLog.at, id_column=AuditLog.id, params=params)
    actor_ids = list({r.actor_id for r in rows if r.actor_id})
    roles: dict[str, str] = {}
    if actor_ids:
        roles = {
            k: v for k, v in (await session.execute(select(User.id, User.role).where(User.id.in_(actor_ids)))).all()
        }
    return [
        AuditEntry(
            id=f"aud_{r.id}",
            occurred_at=r.at,
            tenant_id=r.tenant_id or "",
            actor_name=r.actor_name or "System",
            actor_role=roles.get(r.actor_id) if r.actor_id else None,
            action=r.action,
            target_type=r.target_type or "session",
            target_id=r.target_id or r.actor_id or f"aud_{r.id}",
            summary=summarize(r),
        )
        for r in rows
    ], cursor


# --- feature flags ----------------------------------------------------------------------------------------


async def feature_flags(session: AsyncSession) -> list[FeatureFlagOut]:
    rows = (await session.execute(select(FeatureFlag).order_by(FeatureFlag.scope, FeatureFlag.key))).scalars()
    return [
        FeatureFlagOut(
            key=f.key,
            name=f.name,
            description=f.description,
            enabled=f.enabled,
            scope=f.scope,
            tenant_id=f.tenant_id,
            updated_at=f.updated_at,
            updated_by_name=f.updated_by_name,
        )
        for f in rows
    ]


async def record_backup(session: AsyncSession, at: datetime) -> None:
    """Called by the backup job (scripts) after a successful pg_dump."""
    state = await session.get(PlatformState, 1)
    if state is None:
        session.add(PlatformState(id=1, last_backup_at=at, updated_at=at))
    else:
        state.last_backup_at = at
        state.updated_at = at
    await session.commit()
