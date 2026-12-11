"""Permission vocabulary, default grants and the require_permission dependency (INV-20).

The vocabulary mirrors packages/schemas/src/permissions.ts (CONTRACT-PROPOSAL) and the default
grants mirror ROLE_PERMISSIONS in packages/mocks/src/auth.ts. Site settings (CQ-43, Phase 3) can
override a role's grants; effective_permissions() is the single place that resolves them.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Final, Literal, get_args

# ADD-37 (CQ-65): "site_manager" replaces "project_manager" and "supervisor".
# additions.md §L (CQ-85): the cook records meals in the Employee app.
Role = Literal["boss", "site_manager", "employee", "storekeeper", "cashier", "guard", "cook", "platform_admin"]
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
    "budget.plan",  # ADD-38 (CQ-67)
    "budget.approve",  # ADD-38 (CQ-67)
    "receipt.upload",
    "receipt.verify",
    "production.view",
    "production.record",
    "trip.count",  # ADD-49 (CQ-69)
    "executive.view",  # ADD-59 (CQ-70)
    "delivery.record",  # ADD-65 (CQ-73)
    "delivery.receive",  # ADD-65 (CQ-73)
    "kitchen.manage",  # ADD-71/72 (CQ-77)
    "pay.manage",  # ADD-73/74 (CQ-78)
    "pay.approve",  # ADD-74 (CQ-78)
    "pay.pay",  # additions.md §L (CQ-83): the cashier pays salaries from site cash
    "kitchen.stores",  # additions.md §L (CQ-85): receive and issue kitchen store stock (storekeeper)
    "kitchen.cook",  # additions.md §L (CQ-85): confirm receipt into the kitchen, record use and meals (cook)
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
SITE_WIDE_ROLES: Final[frozenset[str]] = frozenset({"boss", "site_manager", "storekeeper", "cashier", "guard", "cook"})

ROLE_PERMISSIONS: Final[Mapping[str, tuple[str, ...]]] = {
    "boss": (
        "overview.view", "map.view", "shift.view", "equipment.view", "deployment.view", "attendance.view",
        "camera.view", "fuel.view", "fuel.request.decide", "cash.view", "cash.approve", "budget.approve",
        "production.view", "correction.decide", "people.view", "report.view", "report.export",
        "chat.use", "executive.view", "pay.approve",
    ),
    # ADD-37: the Site manager does what the Project Manager and the section supervisor did, site-wide.
    # Crew requests go straight to the Site manager (no request.escalate); a requester never decides
    # their own request (INV-21). ADD-38/39: the Site manager plans the budget; cash over it is the Boss's.
    "site_manager": (
        "overview.view", "map.view", "shift.view", "shift.plan", "shift.target", "shift.close",
        "equipment.view", "equipment.register.edit", "equipment.add", "equipment.operating_profile.edit",
        "deployment.view", "deployment.release", "deployment.actions", "attendance.view", "attendance.mark",
        "clock.self", "camera.view", "camera.review", "fuel.view", "fuel.issue", "fuel.count", "fuel.request",
        "cash.view", "cash.request", "budget.plan", "receipt.upload", "receipt.verify",
        "production.view", "production.record", "correction.request", "correction.decide", "field_report.create",
        "people.view", "report.view", "report.export", "settings.manage", "request.create", "request.decide",
        "inspection.record", "problem.resolve", "user.manage", "chat.use", "task.assign", "cost.record",
        "income.record", "delivery.record", "delivery.receive", "kitchen.manage",
        "pay.manage",
    ),
    "employee": (
        "deployment.view", "clock.self", "cash.view", "cash.request", "receipt.upload", "correction.request",
        "field_report.create", "request.create", "checklist.self",
        "chat.use",
    ),
    "storekeeper": (
        "equipment.view", "deployment.view", "fuel.view", "fuel.issue", "fuel.count", "kitchen.stores",
        "field_report.create", "chat.use",
    ),
    "cashier": (
        "fuel.view", "cash.view", "cash.release", "receipt.verify", "delivery.record", "pay.pay", "report.view",
        "chat.use",
    ),
    # ADD-49: the gate guard only counts tipper trips per stockpile.
    "guard": ("trip.count",),
    # additions.md §L: the cook plans meal needs, confirms what reaches the kitchen and records use.
    "cook": ("kitchen.cook", "chat.use"),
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
