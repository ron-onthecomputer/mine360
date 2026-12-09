"""The Executive portal (Phase 6, CQ-70).

ADD-59: the Boss works in a separate Executive app and gains executive.view, the permission behind
GET /executive/summary and GET /executive/machines. No new tables: the summaries are read from the
existing records. Each site's saved role permissions follow.

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-09 18:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: str | Sequence[str] | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _update_permissions(role: str, add: set[str], remove: set[str]) -> None:
    """Add or remove permissions on every site's saved role permissions that list the role."""
    bind = op.get_bind()
    for site_id, saved in bind.execute(sa.text("SELECT site_id, role_permissions FROM site_settings")).all():
        permissions: dict[str, list[str]] = dict(saved or {})
        if role not in permissions:
            continue
        permissions[role] = sorted((set(permissions[role]) | add) - remove)
        bind.execute(
            sa.text("UPDATE site_settings SET role_permissions = CAST(:p AS jsonb) WHERE site_id = :s"),
            {"p": json.dumps(permissions), "s": site_id},
        )


def upgrade() -> None:
    _update_permissions("boss", {"executive.view"}, set())


def downgrade() -> None:
    _update_permissions("boss", set(), {"executive.view"})
