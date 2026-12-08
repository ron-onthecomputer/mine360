"""Wire models mirroring packages/schemas (shifts.ts Section, telematics.ts Geofence, people-settings.ts)."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field

from app.core.permissions import Permission, Role
from app.core.types import UtcDateTime

GeofenceKind = Literal["base_camp", "work_area", "wash_plant", "fuel_bay", "stockpile", "no_go"]


SafetyRule = Annotated[str, Field(min_length=3, max_length=300)]


class SafetyRulesOut(BaseModel):
    """ADD-12: the rules, their version and the caller's latest acknowledged version."""

    version: int
    rules: list[str]
    updated_by_name: str | None
    updated_at: UtcDateTime | None
    acknowledged_version: int | None
    acknowledged_at: UtcDateTime | None


class UpdateSafetyRulesRequest(BaseModel):
    rules: Annotated[list[SafetyRule], Field(min_length=1, max_length=40)]
    version: int


class AcknowledgeSafetyRulesRequest(BaseModel):
    version: int


class SectionOut(BaseModel):
    # CONTRACT-PROPOSAL: GET /sections (names for the section ids used everywhere).
    id: str
    name: str
    supervisor_name: str | None = None
    # CQ-55: who takes over a handover is chosen by id (ADD-20).
    supervisor_id: str | None = None


class GeofenceOut(BaseModel):
    id: str
    name: str
    kind: GeofenceKind
    geojson: dict[str, Any]


class OperatingRules(BaseModel):
    """CONTRACT-PROPOSAL (CQ-43)."""

    default_departure_alert_after_min: Annotated[int, Field(ge=0, le=240)]
    default_low_fuel_warning_margin_l: Annotated[float, Field(ge=0, le=500)]
    pause_delay_after_min: Annotated[int, Field(ge=5, le=480)]
    slow_cycle_threshold_pct: Annotated[int, Field(ge=5, le=300)]
    pm_may_record_fuel_issue: bool
    # CQ-68 (E6): the site's base tonnes per litre of fuel; null = not set.
    baseline_t_per_l: Annotated[float, Field(gt=0, le=100)] | None = None


class LockedReason(BaseModel):
    permission: Permission
    reason: str


class RolePermissionsOut(BaseModel):
    role: Role
    permissions: list[Permission]
    editable: list[Permission]
    locked_reasons: list[LockedReason]


class SiteSettingsOut(BaseModel):
    operating_rules: OperatingRules
    roles: list[RolePermissionsOut]
    version: Annotated[int, Field(ge=0)]
    updated_by_name: str | None = None
    updated_at: UtcDateTime | None = None


class UpdateOperatingRulesRequest(OperatingRules):
    version: Annotated[int, Field(ge=0)]


class UpdateRolePermissionsRequest(BaseModel):
    permissions: list[Permission]
    version: Annotated[int, Field(ge=0)]
