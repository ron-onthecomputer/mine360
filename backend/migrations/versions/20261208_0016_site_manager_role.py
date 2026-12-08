"""One Site manager role replaces the Project Manager and the section supervisor (ADD-37, CQ-65).

Users, chat snapshots and role-addressed notifications move to "site_manager". Each site's saved
permissions (CQ-43) give the Site manager what its Project Manager and supervisors had together,
without the escalation step (request.escalate) and the crew-only accounts permission
(user.manage.crew), which the Site manager's user.manage covers.

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-08 09:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | Sequence[str] | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_ROLES = ("boss", "project_manager", "supervisor", "employee", "storekeeper", "cashier", "platform_admin")
NEW_ROLES = ("boss", "site_manager", "employee", "storekeeper", "cashier", "platform_admin")
DROPPED = {"request.escalate", "user.manage.crew"}
# The text columns that hold a role name (snapshots and addressing), besides users.role.
ROLE_TEXT_COLUMNS = (("notifications", "recipient_role"), ("chat_messages", "author_role"), ("chat_acks", "user_role"))


def _role_check(roles: Sequence[str]) -> None:
    allowed = ", ".join(f"'{r}'" for r in roles)
    op.create_check_constraint(op.f("ck_users_role"), "users", f"role IN ({allowed})")


def _set_role_permissions(bind: sa.Connection, site_id: str, permissions: dict[str, list[str]]) -> None:
    bind.execute(
        sa.text("UPDATE site_settings SET role_permissions = CAST(:p AS jsonb) WHERE site_id = :s"),
        {"p": json.dumps(permissions), "s": site_id},
    )


def upgrade() -> None:
    bind = op.get_bind()
    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.execute("UPDATE users SET role = 'site_manager' WHERE role IN ('project_manager', 'supervisor')")
    _role_check(NEW_ROLES)
    for table, column in ROLE_TEXT_COLUMNS:
        op.execute(f"UPDATE {table} SET {column} = 'site_manager' WHERE {column} IN ('project_manager', 'supervisor')")

    for site_id, saved in bind.execute(sa.text("SELECT site_id, role_permissions FROM site_settings")).all():
        permissions: dict[str, list[str]] = dict(saved or {})
        pm = permissions.pop("project_manager", None)
        supervisor = permissions.pop("supervisor", None)
        if pm is None and supervisor is None:
            continue
        merged = set(pm or []) | set(supervisor or [])
        permissions["site_manager"] = sorted(merged - DROPPED)
        _set_role_permissions(bind, site_id, permissions)


def downgrade() -> None:
    # The merged role cannot be split back by person: every Site manager becomes a Project Manager.
    bind = op.get_bind()
    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.execute("UPDATE users SET role = 'project_manager' WHERE role = 'site_manager'")
    _role_check(OLD_ROLES)
    for table, column in ROLE_TEXT_COLUMNS:
        op.execute(f"UPDATE {table} SET {column} = 'project_manager' WHERE {column} = 'site_manager'")

    for site_id, saved in bind.execute(sa.text("SELECT site_id, role_permissions FROM site_settings")).all():
        permissions: dict[str, list[str]] = dict(saved or {})
        site_manager = permissions.pop("site_manager", None)
        if site_manager is None:
            continue
        permissions["project_manager"] = list(site_manager)
        permissions["supervisor"] = sorted((set(site_manager) - {"user.manage", "settings.manage"}) | DROPPED)
        _set_role_permissions(bind, site_id, permissions)
