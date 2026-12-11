"""Phase 3: demo seed, sections, geofences and settings (CQ-43)."""

from __future__ import annotations

from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import FixedClock
from app.core.config import Settings
from app.core.permissions import ROLE_PERMISSIONS
from app.modules.identity.models import User
from app.seed.runner import SeedRefused, seed
from tests.conftest import demo_sign_in, idem

ALIASES = {
    "boss": "boss",
    "manager": "site_manager",
    "farai": "site_manager",
    "employee": "employee",
    "storekeeper": "storekeeper",
    "cashier": "cashier",
    "guard": "guard",
    "admin": "platform_admin",
}


# --- seed --------------------------------------------------------------------------------------


async def test_seed_is_idempotent_and_reset_rebuilds_it(
    db_session: AsyncSession, clock: FixedClock, settings: Settings
) -> None:
    assert await seed(db_session, clock, settings) is True
    assert await seed(db_session, clock, settings) is False
    riverbed_users = select(func.count()).select_from(User).where(User.tenant_id == "ten_riverbed")
    users = await db_session.scalar(riverbed_users)

    assert await seed(db_session, clock, settings, reset=True) is True
    # ADD-49 gate guard, ADD-61 second executive, additions.md §L the cook.
    assert await db_session.scalar(riverbed_users) == users == 19
    # Plus the platform demo's trial tenant (Phase 13), whose people never sign in here.
    assert await db_session.scalar(select(func.count()).select_from(User)) == 19 + 3


async def test_seed_refuses_production(
    db_session: AsyncSession, clock: FixedClock, rs256_files: tuple[Path, Path]
) -> None:
    production = Settings(
        _env_file=None,
        env="production",
        jwt_secret="x" * 40,
        jwt_algorithm="RS256",
        jwt_private_key_file=rs256_files[0],
        jwt_public_key_file=rs256_files[1],
        cookie_secure=True,
        seed_demo=False,
        cors_origins="https://manage.mine360.app",
    )
    with pytest.raises(SeedRefused):
        await seed(db_session, clock, production)


async def test_every_demo_user_signs_in_by_alias_email_or_phone(client: AsyncClient, riverbed: AsyncSession) -> None:
    for alias, role in ALIASES.items():
        session = await demo_sign_in(client, alias)
        me = (await client.get("/api/v1/me", headers=session.headers)).json()
        assert me["role"] == role
        assert set(me["permissions"]) == set(ROLE_PERMISSIONS[role])
        assert me["site_id"] == "site_riverbed"
        assert me["site_name"] == "Riverbed"

    by_email = await client.post(
        "/api/v1/auth/login", json={"phone_or_email": "manager@riverbed.example", "password": "demo"}
    )
    by_phone = await client.post("/api/v1/auth/login", json={"phone_or_email": "+263771000003", "password": "demo"})
    assert by_email.json()["me"]["name"] == "Tatenda Moyo"
    assert by_phone.json()["me"]["name"] == "Farai Ncube"


async def test_crew_without_a_login_cannot_sign_in(client: AsyncClient, riverbed: AsyncSession) -> None:
    response = await client.post("/api/v1/auth/login", json={"phone_or_email": "Blessing Zulu", "password": "demo"})

    assert response.status_code == 401


# --- sections and geofences --------------------------------------------------------------------


async def test_sections_list_names_and_supervisors(client: AsyncClient, riverbed: AsyncSession) -> None:
    session = await demo_sign_in(client, "employee", app="employee")

    body = (await client.get("/api/v1/sections", headers=session.headers)).json()

    assert body["items"] == [
        {"id": "sec_north", "name": "North pit", "supervisor_name": "Farai Ncube", "supervisor_id": "usr_farai"},
        {"id": "sec_south", "name": "South pit", "supervisor_name": "Blessing Zulu", "supervisor_id": "usr_blessing"},
    ]
    assert body["next_cursor"] is None
    assert body["limit_applied"] == 50


async def test_geofences_list_every_kind(client: AsyncClient, riverbed: AsyncSession) -> None:
    session = await demo_sign_in(client, "farai", app="supervisor")

    items = (await client.get("/api/v1/geofences", headers=session.headers)).json()["items"]

    assert {g["kind"] for g in items} == {"base_camp", "work_area", "wash_plant", "fuel_bay", "stockpile", "no_go"}
    assert len(items) == 7
    north = next(g for g in items if g["id"] == "gf_north_pit")
    assert north["geojson"]["type"] == "Polygon"


# --- settings ----------------------------------------------------------------------------------


async def test_settings_are_readable_for_release_defaults_but_not_by_employees(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    supervisor = await demo_sign_in(client, "farai", app="supervisor")
    employee = await demo_sign_in(client, "employee", app="employee")

    allowed = await client.get("/api/v1/settings", headers=supervisor.headers)
    refused = await client.get("/api/v1/settings", headers=employee.headers)

    assert allowed.status_code == 200
    body = allowed.json()
    assert body["operating_rules"] == {
        "default_departure_alert_after_min": 15,
        "default_low_fuel_warning_margin_l": 10.0,
        "pause_delay_after_min": 30,
        "slow_cycle_threshold_pct": 25,
        "pm_may_record_fuel_issue": True,
        "baseline_t_per_l": 2.0,
    }
    assert body["version"] == 1
    assert body["updated_by_name"] == "Tatenda Moyo"
    assert [r["role"] for r in body["roles"]] == [
        "boss", "site_manager", "employee", "storekeeper", "cashier", "guard", "cook",
    ]  # fmt: skip
    # SCP-10: an employee can never be given fuel.issue; ADD-37: the Site manager always keeps Settings.
    employee_role = next(r for r in body["roles"] if r["role"] == "employee")
    assert "fuel.issue" not in employee_role["editable"]
    assert employee_role["locked_reasons"][0]["permission"] == "fuel.issue"
    manager_role = next(r for r in body["roles"] if r["role"] == "site_manager")
    assert manager_role["locked_reasons"][0]["permission"] == "settings.manage"
    assert refused.status_code == 403


async def _rules(client: AsyncClient, headers: dict[str, str], version: int, **changes: object) -> dict[str, object]:
    base: dict[str, object] = {
        "default_departure_alert_after_min": 15,
        "default_low_fuel_warning_margin_l": 10,
        "pause_delay_after_min": 30,
        "slow_cycle_threshold_pct": 25,
        "pm_may_record_fuel_issue": True,
        "version": version,
    }
    return {**base, **changes}


async def test_pm_changes_operating_rules_with_optimistic_locking(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    headers = {**pm.headers}

    changed = await client.put(
        "/api/v1/settings/operating-rules",
        json=await _rules(client, headers, 1, pause_delay_after_min=45),
        headers={**headers, **idem()},
    )
    stale = await client.put(
        "/api/v1/settings/operating-rules",
        json=await _rules(client, headers, 1, pause_delay_after_min=60),
        headers={**headers, **idem()},
    )

    assert changed.status_code == 200
    assert changed.json()["version"] == 2
    assert changed.json()["operating_rules"]["pause_delay_after_min"] == 45
    assert changed.json()["updated_by_name"] == "Tatenda Moyo"
    assert changed.json()["updated_at"] == "2026-11-28T05:00:00Z"
    assert stale.status_code == 409
    assert stale.json()["code"] == "VERSION_CONFLICT"


async def test_rule_ranges_are_validated(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    response = await client.put(
        "/api/v1/settings/operating-rules",
        json=await _rules(client, pm.headers, 1, pause_delay_after_min=2),
        headers={**pm.headers, **idem()},
    )

    assert response.status_code == 422
    assert response.json()["errors"][0]["field"] == "pause_delay_after_min"


async def test_only_site_managers_change_settings(client: AsyncClient, riverbed: AsyncSession) -> None:
    supervisor = await demo_sign_in(client, "storekeeper")

    response = await client.put(
        "/api/v1/settings/operating-rules",
        json=await _rules(client, supervisor.headers, 1),
        headers={**supervisor.headers, **idem()},
    )

    assert response.status_code == 403


async def test_locked_permissions_cannot_change(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")
    supervisor_perms = [*ROLE_PERMISSIONS["employee"], "fuel.issue"]
    pm_perms = [p for p in ROLE_PERMISSIONS["site_manager"] if p != "settings.manage"]

    supervisor_fuel = await client.put(
        "/api/v1/settings/roles/employee",
        json={"permissions": supervisor_perms, "version": 1},
        headers={**pm.headers, **idem()},
    )
    pm_without_settings = await client.put(
        "/api/v1/settings/roles/site_manager",
        json={"permissions": pm_perms, "version": 1},
        headers={**pm.headers, **idem()},
    )
    platform = await client.put(
        "/api/v1/settings/roles/boss",
        json={"permissions": ["overview.view", "platform.health"], "version": 1},
        headers={**pm.headers, **idem()},
    )
    admin_role = await client.put(
        "/api/v1/settings/roles/platform_admin",
        json={"permissions": [], "version": 1},
        headers={**pm.headers, **idem()},
    )

    assert supervisor_fuel.status_code == 422
    assert "Fuel Controller" in supervisor_fuel.json()["detail"]
    assert pm_without_settings.status_code == 422
    assert platform.status_code == 422
    assert admin_role.status_code == 404


async def test_changed_role_permissions_apply_to_me_and_to_the_server(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    pm = await demo_sign_in(client, "manager")
    without_release = [p for p in ROLE_PERMISSIONS["cashier"] if p != "cash.release"]

    response = await client.put(
        "/api/v1/settings/roles/cashier",
        json={"permissions": without_release, "version": 1},
        headers={**pm.headers, **idem()},
    )
    cashier = await demo_sign_in(client, "cashier")
    me = (await client.get("/api/v1/me", headers=cashier.headers)).json()

    assert response.status_code == 200
    assert "cash.release" not in me["permissions"]
    assert set(me["permissions"]) == set(without_release)
