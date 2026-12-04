"""Operator commands for a real installation (docs/runbook-backend.md).

    uv run python -m app.admin create-site --tenant-id ten_acme --tenant-name "Acme Mining" \
        --site-id site_acme --site-name "Acme North" --section sec_a="Pit A" --section sec_b="Pit B"
    uv run python -m app.admin create-user --site-id site_acme --name "Jane Doe" --role project_manager \
        --email jane@acme.example --section sec_a --section sec_b        (asks for the password)
    uv run python -m app.admin generate-jwt-keys --out /etc/mine360/keys
    uv run python -m app.admin record-backup                            (the nightly backup job)

Passwords are never taken from the command line (shell history): they are read from a prompt, or
from stdin with --password-stdin. In production a password must be at least 12 characters and
never the demo password.
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import os
import sys
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import app.models  # noqa: F401  (every table on Base.metadata)
from app.core.audit import record_audit
from app.core.clock import SystemClock
from app.core.config import Settings, get_settings
from app.core.db import Database
from app.core.ids import new_id
from app.core.permissions import ROLES, SITE_WIDE_ROLES
from app.core.security import hash_password, normalise_phone
from app.modules.identity.models import Section, Site, Tenant, User, UserSection
from app.modules.platform.service import record_backup

MIN_PASSWORD_PRODUCTION = 12
FORBIDDEN_PASSWORDS = {"demo", "password", "mine360"}


class AdminError(RuntimeError):
    pass


def check_password(password: str, settings: Settings) -> None:
    if not password:
        raise AdminError("The password is empty.")
    if settings.env == "production":
        if password.lower() in FORBIDDEN_PASSWORDS:
            raise AdminError("That password is not allowed (it is a demo or default password).")
        if len(password) < MIN_PASSWORD_PRODUCTION:
            raise AdminError(f"In production a password needs at least {MIN_PASSWORD_PRODUCTION} characters.")


def _read_password(from_stdin: bool) -> str:
    if from_stdin:
        return sys.stdin.readline().rstrip("\r\n")
    first = getpass.getpass("Password: ")
    if getpass.getpass("Repeat: ") != first:
        raise AdminError("The passwords do not match.")
    return first


async def create_site(session: AsyncSession, args: argparse.Namespace) -> str:
    now = SystemClock().now()
    if await session.get(Tenant, args.tenant_id) is None:
        session.add(Tenant(id=args.tenant_id, name=args.tenant_name, status="active", created_at=now))
        await session.flush()
    if await session.get(Site, args.site_id) is not None:
        raise AdminError(f"Site {args.site_id} already exists.")
    session.add(
        Site(id=args.site_id, tenant_id=args.tenant_id, name=args.site_name, timezone=args.timezone, created_at=now)
    )
    await session.flush()
    for spec in args.section or []:
        section_id, _, name = spec.partition("=")
        if not section_id or not name:
            raise AdminError(f"--section wants id=Name, got {spec!r}.")
        session.add(Section(id=section_id, tenant_id=args.tenant_id, site_id=args.site_id, name=name, created_at=now))
    record_audit(
        session, at=now, action="admin.create_site", tenant_id=args.tenant_id, actor_name="System (admin CLI)",
        target_type="site", target_id=args.site_id, after={"summary": f"Site {args.site_name} created"},
    )  # fmt: skip
    await session.commit()
    return f"Created site {args.site_id} ({args.site_name}) for tenant {args.tenant_id}."


async def create_user(session: AsyncSession, settings: Settings, args: argparse.Namespace, password: str) -> str:
    if not args.email and not args.phone:
        raise AdminError("Give --email or --phone: the user signs in with one of them.")
    if args.role not in ROLES:
        raise AdminError(f"Unknown role {args.role!r}; one of: {', '.join(ROLES)}.")
    check_password(password, settings)
    now = SystemClock().now()
    site = await session.get(Site, args.site_id)
    if site is None:
        raise AdminError(f"No site {args.site_id}; create it first with create-site.")
    sections = list(args.section or [])
    if args.role in SITE_WIDE_ROLES and not sections:
        sections = list((await session.execute(select(Section.id).where(Section.site_id == site.id))).scalars())
    for section_id in sections:
        section = await session.get(Section, section_id)
        if section is None or section.site_id != site.id:
            raise AdminError(f"No section {section_id} at site {site.id}.")
    phone = normalise_phone(args.phone) if args.phone else None
    clash = await session.scalar(
        select(User.id).where((User.email == args.email) if args.email else (User.phone_normalized == phone))
    )
    if clash is not None:
        raise AdminError("A user with that email or phone already exists.")
    user = User(
        id=new_id(), tenant_id=site.tenant_id, site_id=site.id, name=args.name, role=args.role, job=args.job,
        email=args.email, phone=args.phone, phone_normalized=phone, password_hash=hash_password(password),
        active=True, created_at=now,
    )  # fmt: skip
    session.add(user)
    await session.flush()
    for section_id in sections:
        session.add(UserSection(user_id=user.id, section_id=section_id))
    record_audit(
        session, at=now, action="admin.create_user", tenant_id=site.tenant_id, actor_name="System (admin CLI)",
        target_type="user", target_id=user.id,
        after={"summary": f"User {args.name} created as {args.role.replace('_', ' ')}"},
    )  # fmt: skip
    await session.commit()
    return f"Created {args.role} {args.name} ({user.id})."


def generate_jwt_keys(out: Path) -> str:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    out.mkdir(parents=True, exist_ok=True)
    private, public = out / "jwt_private.pem", out / "jwt_public.pem"
    if private.exists() or public.exists():
        raise AdminError(f"Keys already exist in {out}; move them away first (rotating signs everyone out).")
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    private.write_bytes(
        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    )
    public.write_bytes(
        key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
    )
    if os.name == "posix":
        private.chmod(0o600)
    return f"Wrote {private} and {public}. Set JWT_ALGORITHM=RS256, JWT_PRIVATE_KEY_FILE and JWT_PUBLIC_KEY_FILE."


async def _record_backup(database: Database) -> str:
    async with database.sessionmaker() as session:
        await record_backup(session, SystemClock().now())
    return "Recorded the backup time (GET /platform/health last_backup_at)."


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m app.admin", description="Mine360 operator commands.")
    commands = parser.add_subparsers(dest="command", required=True)

    site = commands.add_parser("create-site", help="create a tenant (if new), a site and its sections")
    site.add_argument("--tenant-id", required=True)
    site.add_argument("--tenant-name", required=True)
    site.add_argument("--site-id", required=True)
    site.add_argument("--site-name", required=True)
    site.add_argument("--timezone", default="Africa/Harare")
    site.add_argument("--section", action="append", metavar="ID=NAME")

    user = commands.add_parser("create-user", help="create a person who signs in")
    user.add_argument("--site-id", required=True)
    user.add_argument("--name", required=True)
    user.add_argument("--role", required=True, choices=ROLES)
    user.add_argument("--email")
    user.add_argument("--phone")
    user.add_argument("--job")
    user.add_argument("--section", action="append", metavar="SECTION_ID", help="repeat for several sections")
    user.add_argument("--password-stdin", action="store_true", help="read the password from stdin")

    keys = commands.add_parser("generate-jwt-keys", help="create the RS256 key pair for access tokens")
    keys.add_argument("--out", type=Path, required=True)

    commands.add_parser("record-backup", help="record that a backup has just completed")
    return parser


async def _run(args: argparse.Namespace) -> str:
    settings = get_settings()
    database = Database(settings.database_url)
    try:
        if args.command == "record-backup":
            return await _record_backup(database)
        password = _read_password(args.password_stdin) if args.command == "create-user" else ""
        async with database.sessionmaker() as session:
            if args.command == "create-site":
                return await create_site(session, args)
            return await create_user(session, settings, args, password)
    finally:
        await database.dispose()


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        message = generate_jwt_keys(args.out) if args.command == "generate-jwt-keys" else asyncio.run(_run(args))
    except AdminError as exc:
        print(f"Refused: {exc}", file=sys.stderr)
        return 2
    print(message)
    return 0


if __name__ == "__main__":
    sys.exit(main())
