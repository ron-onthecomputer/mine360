"""Phase 15: the operator commands (first real users, keys) and production password rules."""

from __future__ import annotations

import argparse
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.admin import AdminError, _parser, check_password, create_site, create_user, generate_jwt_keys
from app.core.config import Settings


def _args(*argv: str) -> argparse.Namespace:
    return _parser().parse_args(list(argv))


async def test_first_admin_flow_creates_a_site_and_a_user_who_can_sign_in(
    client: AsyncClient, db_session: AsyncSession, settings: Settings
) -> None:
    await create_site(
        db_session,
        _args("create-site", "--tenant-id", "ten_acme", "--tenant-name", "Acme Mining", "--site-id", "site_acme",
              "--site-name", "Acme North", "--section", "sec_acme_a=Pit A", "--section", "sec_acme_b=Pit B"),
    )  # fmt: skip
    message = await create_user(
        db_session, settings,
        _args("create-user", "--site-id", "site_acme", "--name", "Jane Doe", "--role", "project_manager",
              "--email", "jane@acme.example"),
        "correct horse battery",
    )  # fmt: skip

    login = await client.post(
        "/api/v1/auth/login", json={"phone_or_email": "jane@acme.example", "password": "correct horse battery"},
        headers={"X-Client-App": "management"},
    )  # fmt: skip
    me = login.json()["me"]

    assert "Created project_manager Jane Doe" in message
    assert login.status_code == 200
    assert me["site_id"] == "site_acme" and me["tenant_id"] == "ten_acme"
    # A site-wide role gets every section of the site.
    assert sorted(me["section_ids"]) == ["sec_acme_a", "sec_acme_b"]


async def test_create_user_refuses_duplicates_and_unknown_sections(
    db_session: AsyncSession, settings: Settings
) -> None:
    await create_site(db_session, _args("create-site", "--tenant-id", "ten_b", "--tenant-name", "B", "--site-id",
                                        "site_b", "--site-name", "B", "--section", "sec_b1=One"))  # fmt: skip
    base = [
        "create-user",
        "--site-id",
        "site_b",
        "--name",
        "Sam",
        "--role",
        "supervisor",
        "--phone",
        "+263 77 999 0001",
    ]
    await create_user(db_session, settings, _args(*base, "--section", "sec_b1"), "pw-12345678")

    with pytest.raises(AdminError, match="already exists"):
        await create_user(db_session, settings, _args(*base, "--section", "sec_b1"), "pw-12345678")
    with pytest.raises(AdminError, match="No section"):
        await create_user(
            db_session, settings, _args(*base[:-1], "+263 77 999 0002", "--section", "sec_other"), "pw-12345678"
        )


def test_production_passwords_are_long_and_never_the_demo_one(rs256_files: tuple[Path, Path]) -> None:
    production = Settings(
        _env_file=None, env="production", jwt_secret="x" * 48, jwt_algorithm="RS256",
        jwt_private_key_file=rs256_files[0], jwt_public_key_file=rs256_files[1], cookie_secure=True,
        seed_demo=False, cors_origins="https://manage.mine360.app",
    )  # fmt: skip
    with pytest.raises(AdminError, match="12 characters"):
        check_password("short", production)
    with pytest.raises(AdminError, match="not allowed"):
        check_password("demo", Settings(_env_file=None, env="production", **_safe(rs256_files), seed_demo=False))
    check_password("a long enough passphrase", production)
    check_password("demo", Settings(_env_file=None))  # development keeps the demo password


def _safe(rs256_files: tuple[Path, Path]) -> dict[str, object]:
    return {
        "jwt_secret": "x" * 48, "jwt_algorithm": "RS256", "jwt_private_key_file": rs256_files[0],
        "jwt_public_key_file": rs256_files[1], "cookie_secure": True, "cors_origins": "https://manage.mine360.app",
    }  # fmt: skip


def test_generate_jwt_keys_writes_a_pair_once(tmp_path: Path) -> None:
    message = generate_jwt_keys(tmp_path / "keys")

    assert "JWT_ALGORITHM=RS256" in message
    assert (tmp_path / "keys" / "jwt_private.pem").read_text().startswith("-----BEGIN PRIVATE KEY-----")
    assert (tmp_path / "keys" / "jwt_public.pem").read_text().startswith("-----BEGIN PUBLIC KEY-----")
    with pytest.raises(AdminError, match="already exist"):
        generate_jwt_keys(tmp_path / "keys")
