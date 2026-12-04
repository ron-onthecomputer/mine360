"""Mirrors packages/schemas/src/platform.ts (CONTRACT-PROPOSAL CQ-30)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.core.permissions import Role
from app.core.types import UtcDateTime


class PlatformDevice(BaseModel):
    id: str
    kind: str
    name: str
    last_seen_at: UtcDateTime | None
    status: str
    # INV-25: true when the device's data comes from a simulator.
    simulated: bool = False


class ApiHealth(BaseModel):
    p95_ms: float = Field(ge=0)
    error_rate: float = Field(ge=0)


class DbHealth(BaseModel):
    ok: bool
    disk_pct: float = Field(ge=0, le=100)


class PlatformHealth(BaseModel):
    api: ApiHealth
    db: DbHealth
    ingest_lag_s: float = Field(ge=0)
    ws_connections: int = Field(ge=0)
    last_backup_at: UtcDateTime | None
    devices: list[PlatformDevice]


class TenantSite(BaseModel):
    id: str
    name: str


class TenantOut(BaseModel):
    id: str
    name: str
    status: Literal["active", "trial", "suspended"]
    sites: list[TenantSite]
    user_count: int
    created_at: UtcDateTime


class PlatformUser(BaseModel):
    """No phone numbers or emails: the platform team does not need them."""

    id: str
    name: str
    role: Role
    tenant_id: str
    status: Literal["active", "disabled"]
    last_sign_in_at: UtcDateTime | None


class AuditEntry(BaseModel):
    id: str
    occurred_at: UtcDateTime
    tenant_id: str
    actor_name: str
    actor_role: Role | None
    action: str
    target_type: str
    target_id: str
    summary: str


class FeatureFlagOut(BaseModel):
    key: str
    name: str
    description: str
    enabled: bool
    scope: Literal["global", "tenant"]
    tenant_id: str | None
    updated_at: UtcDateTime
    updated_by_name: str
