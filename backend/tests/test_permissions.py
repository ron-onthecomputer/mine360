"""Permissions and section scope (INV-20, SCP-10), kept in step with the frontend vocabulary."""

from __future__ import annotations

import re

from httpx import AsyncClient

from app.core.auth import AuthUser
from app.core.config import BACKEND_DIR
from app.core.errors import Problem
from app.core.permissions import PERMISSIONS, ROLE_PERMISSIONS, ROLES, SITE_WIDE_ROLES, effective_permissions
from app.core.scope import visible_sections
from tests.conftest import sign_in
from tests.factories import World

REPO = BACKEND_DIR.parent


def _ts_block(text: str, start: str, end: str) -> str:
    begin = text.index(start) + len(start)
    return text[begin : text.index(end, begin)]


def _strings(block: str) -> list[str]:
    return re.findall(r'"([a-z_.]+)"', re.sub(r"//.*", "", block))


def test_vocabulary_matches_packages_schemas() -> None:
    source = (REPO / "packages/schemas/src/permissions.ts").read_text(encoding="utf-8")

    assert _strings(_ts_block(source, "export const PERMISSIONS = [", "] as const")) == list(PERMISSIONS)


def test_default_grants_match_the_mock_api() -> None:
    source = (REPO / "packages/mocks/src/auth.ts").read_text(encoding="utf-8")
    block = _ts_block(source, "export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {", "\n};")
    for role in ROLES:
        grants = _strings(_ts_block(block, f"  {role}: [", "],"))
        assert set(grants) == set(ROLE_PERMISSIONS[role]), role


def test_site_wide_roles_match_packages_schemas() -> None:
    source = (REPO / "packages/schemas/src/permissions.ts").read_text(encoding="utf-8")
    block = _ts_block(source, "export const SITE_WIDE_ROLES: readonly Role[] = [", "];")

    assert set(_strings(block)) == SITE_WIDE_ROLES


def test_employees_never_issue_fuel() -> None:
    """SCP-10: only the Fuel Controller (storekeeper) or the Site manager records a fuel issue."""
    assert "fuel.issue" not in ROLE_PERMISSIONS["employee"]
    assert "fuel.issue" not in ROLE_PERMISSIONS["cashier"]
    assert "fuel.issue" in ROLE_PERMISSIONS["storekeeper"]
    assert "fuel.issue" in ROLE_PERMISSIONS["site_manager"]


def test_site_overrides_replace_a_roles_defaults() -> None:
    assert effective_permissions("cashier", {"cashier": ["cash.view"]}) == ("cash.view",)
    assert effective_permissions("cashier", {"boss": []}) == ROLE_PERMISSIONS["cashier"]


async def test_require_permission_answers_403_forbidden(client: AsyncClient, world: World) -> None:
    employee = await sign_in(client, world.user("employee"), app="employee")
    supervisor = await sign_in(client, world.user("farai"), app="supervisor")

    refused = await client.get("/api/v1/_test/close-shift", headers=employee.headers)
    allowed = await client.get("/api/v1/_test/close-shift", headers=supervisor.headers)

    assert refused.status_code == 403
    assert refused.json()["code"] == "FORBIDDEN"
    assert allowed.status_code == 200


async def test_section_scoped_roles_are_limited_to_their_sections(client: AsyncClient, world: World) -> None:
    """INV-20: an employee (North pit) cannot act on South pit; ADD-37: every Site manager is site-wide."""
    tinashe = await sign_in(client, world.user("employee"), app="employee")
    farai = await sign_in(client, world.user("farai"), app="supervisor")

    own = await client.get(f"/api/v1/_test/sections/{world.north_id}", headers=tinashe.headers)
    other = await client.get(f"/api/v1/_test/sections/{world.south_id}", headers=tinashe.headers)
    pm = await client.get(f"/api/v1/_test/sections/{world.south_id}", headers=farai.headers)

    assert own.status_code == 200
    assert other.status_code == 403
    assert other.json()["code"] == "SECTION_FORBIDDEN"
    assert pm.status_code == 200


def _user(role: str, sections: set[str]) -> AuthUser:
    return AuthUser(
        id="u",
        name="U",
        role=role,
        tenant_id="t",
        site_id="s",
        section_ids=frozenset(sections),
        permissions=frozenset(),
    )


def test_visible_sections_for_list_filters() -> None:
    supervisor = _user("employee", {"north"})
    pm = _user("site_manager", set())

    assert visible_sections(pm) is None  # every section
    assert visible_sections(pm, ["south"]) == frozenset({"south"})
    assert visible_sections(supervisor) == frozenset({"north"})
    assert visible_sections(supervisor, ["north"]) == frozenset({"north"})
    try:
        visible_sections(supervisor, ["south"])
    except Problem as problem:
        assert problem.code == "SECTION_FORBIDDEN"
    else:
        raise AssertionError("a section outside the caller's scope must be refused")
