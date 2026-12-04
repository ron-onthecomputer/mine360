"""Permission vocabulary, default grants and the require_permission dependency (INV-20).

The vocabulary mirrors packages/schemas/src/permissions.ts (CONTRACT-PROPOSAL) and the default
grants mirror ROLE_PERMISSIONS in packages/mocks/src/auth.ts. Site settings (CQ-43, Phase 3) can
override a role's grants; effective_permissions() is the single place that resolves them.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Final, Literal, get_args

Role = Literal["boss", "project_manager", "supervisor", "employee", "storekeeper", "cashier", "platform_admin"]
ROLES: Final[tuple[str, ...]] = get_args(Role)

Permission = Literal[
    "overview.view",
    "map.view",
    "shift.view",
    "shift.plan",
    "shift.target",  # ADD-15 (CQ-49)
    "equipment.view",
    "equipment.register.edit",
    "equipment.operating_profile.edit",
    "deployment.view",
    "deployment.release",
    "deployment.actions",
    "attendance.view",
    "attendance.mark",
    "clock.self",
    "camera.view",
    "camera.review",
    "fuel.view",
    "fuel.issue",
    "fuel.count",
    "fuel.request",  # CQ-32
    "fuel.request.decide",  # CQ-32
    "cash.view",
    "cash.request",
    "cash.approve",
    "cash.release",
    "receipt.upload",
    "receipt.verify",
    "production.view",
    "production.record",
    "correction.request",
    "correction.decide",
    "field_report.create",
    "request.create",  # CQ-33
    "request.escalate",  # ADD-11 (CQ-48)
    "request.decide",  # CQ-33
    "inspection.record",  # CQ-34
    "checklist.self",  # CQ-35
    "shift.close",  # CQ-37
    "problem.resolve",  # CQ-41
    "people.view",
    "report.view",
    "report.export",
    "settings.manage",
    "user.manage",  # ADD-22 (CQ-50): every tenant account
    "user.manage.crew",  # ADD-22: employees of own sections only
    "chat.use",  # ADD-33
    "equipment.add",  # ADD-23 (CQ-52): register a new machine
    "task.assign",  # ADD-35 (CQ-53): give crew tasks for the shift
    "cost.record",  # ADD-29 (CQ-62): record daily project costs
    "income.record",  # ADD-30 (CQ-63): record gold sold
    "platform.health",
    "platform.devices",
    "platform.tenants",
    "platform.audit",
    "platform.flags",
]
PERMISSIONS: Final[tuple[str, ...]] = get_args(Permission)
_KNOWN = frozenset(PERMISSIONS)

# Roles whose permissions apply to the whole site; everyone else is limited to their sections
# (403 SECTION_FORBIDDEN) or to their own records (packages/schemas SITE_WIDE_ROLES).
SITE_WIDE_ROLES: Final[frozenset[str]] = frozenset({"boss", "project_manager", "storekeeper", "cashier"})

ROLE_PERMISSIONS: Final[Mapping[str, tuple[str, ...]]] = {
    "boss": (
        "overview.view", "map.view", "shift.view", "equipment.view", "deployment.view", "attendance.view",
        "camera.view", "fuel.view", "cash.view", "cash.approve", "production.view", "correction.decide",
        "people.view", "report.view", "report.export",
        "chat.use",
    ),
    "project_manager": (
        "overview.view", "map.view", "shift.view", "shift.target", "equipment.view", "equipment.register.edit",
        "equipment.add", "cost.record", "income.record",
        "equipment.operating_profile.edit", "deployment.view", "deployment.release", "deployment.actions",
        "attendance.view", "attendance.mark", "camera.view", "camera.review", "fuel.view", "fuel.issue",
        "fuel.count", "cash.view", "cash.request", "cash.approve", "receipt.upload", "production.view",
        "production.record", "correction.request", "correction.decide", "field_report.create", "people.view",
        "report.view", "report.export", "settings.manage", "fuel.request.decide", "request.create",
        "request.decide", "inspection.record", "problem.resolve", "receipt.verify",
        "user.manage", "chat.use",
    ),
    # SCP-10: supervisors request fuel and confirm receipt; they never hold fuel.issue.
    "supervisor": (
        "overview.view", "map.view", "shift.view", "shift.plan", "equipment.view", "equipment.operating_profile.edit",
        "deployment.view", "deployment.release", "deployment.actions", "attendance.view", "attendance.mark",
        "clock.self", "camera.view", "fuel.view", "cash.view", "cash.request", "receipt.upload",
        "production.view", "production.record", "correction.request", "correction.decide", "field_report.create",
        "fuel.request", "request.create", "request.escalate", "inspection.record", "shift.close", "problem.resolve",
        "user.manage.crew", "chat.use", "equipment.add", "task.assign",
    ),
    "employee": (
        "deployment.view", "clock.self", "cash.view", "cash.request", "receipt.upload", "correction.request",
        "field_report.create", "request.create", "checklist.self",
        "chat.use",
    ),
    "storekeeper": (
        "equipment.view", "deployment.view", "fuel.view", "fuel.issue", "fuel.count", "field_report.create",
        "chat.use",
    ),
    "cashier": ("cash.view", "cash.release", "receipt.verify", "report.view", "chat.use"),
    "platform_admin": (
        "camera.view", "platform.health", "platform.devices", "platform.tenants", "platform.audit", "platform.flags",
    ),
}  # fmt: skip


def is_known_permission(value: str) -> bool:
    return value in _KNOWN


def effective_permissions(role: str, overrides: Mapping[str, Iterable[str]] | None = None) -> tuple[str, ...]:
    """A role's permissions now: the site's override for the role if any, else the defaults."""
    if overrides is not None and role in overrides:
        granted = set(overrides[role])
    else:
        granted = set(ROLE_PERMISSIONS.get(role, ()))
    # Keep the vocabulary order, so Me.permissions is stable.
    return tuple(p for p in PERMISSIONS if p in granted)
