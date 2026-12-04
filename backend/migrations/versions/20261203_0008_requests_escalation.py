"""Request escalation and money value (ADD-11) and new default grants.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-03 09:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0008"
down_revision: str | Sequence[str] | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KINDS = ("food", "ppe", "tools", "equipment", "assistance")
STATES = ("open", "approved", "rejected", "fulfilled")
COLUMNS: tuple[tuple[str, sa.types.TypeEngine], ...] = (
    ("estimated_amount", sa.Numeric(12, 2)),
    ("estimated_currency", sa.String(3)),
    ("original", postgresql.JSONB()),
    ("adjusted_by_name", sa.Text()),
    ("adjusted_at", sa.DateTime(timezone=True)),
    ("adjustment_reason", sa.Text()),
    ("escalated_by_name", sa.Text()),
    ("escalated_at", sa.DateTime(timezone=True)),
    ("rejected_stage", sa.String(16)),
    ("cash_request_id", sa.String(64)),
)
FOREIGN_KEY = "fk_shift_requests_cash_request_id_cash_requests"


def _check(name: str, column: str, values: Sequence[str]) -> None:
    op.drop_constraint(op.f(f"ck_shift_requests_{name}"), "shift_requests", type_="check")
    listed = ", ".join(f"'{v}'" for v in values)
    op.create_check_constraint(op.f(f"ck_shift_requests_{name}"), "shift_requests", f"{column} IN ({listed})")


def _grant(role: str, permission: str) -> None:
    """Sites store every role's grants, so a new grant is merged into the existing rows."""
    op.execute(
        f"UPDATE site_settings SET role_permissions = jsonb_set(role_permissions, '{{{role}}}', "
        f"(role_permissions->'{role}') || '[\"{permission}\"]'::jsonb) "
        f"WHERE role_permissions ? '{role}' AND NOT (role_permissions->'{role}' ? '{permission}')"
    )


def _revoke(role: str, permission: str) -> None:
    op.execute(
        f"UPDATE site_settings SET role_permissions = jsonb_set(role_permissions, '{{{role}}}', "
        f"(role_permissions->'{role}') - '{permission}') WHERE role_permissions ? '{role}'"
    )


def upgrade() -> None:
    _check("shift_request_kind", "kind", (*KINDS, "other"))
    _check("shift_request_state", "state", ("open", "escalated", "approved", "rejected", "fulfilled"))
    for name, kind in COLUMNS:
        op.add_column("shift_requests", sa.Column(name, kind, nullable=True))
    op.create_foreign_key(op.f(FOREIGN_KEY), "shift_requests", "cash_requests", ["cash_request_id"], ["id"])
    # Requests that did not come from an employee already wait for the Project Manager.
    op.execute(
        "UPDATE shift_requests r SET state = 'escalated', escalated_by_name = r.requested_by_name, "
        "escalated_at = r.requested_at FROM users u "
        "WHERE u.id = r.requested_by_id AND u.role <> 'employee' AND r.state = 'open'"
    )
    # ADD-11: supervisors escalate; only management decides. ADD-06: the PM reviews receipts too.
    _grant("supervisor", "request.escalate")
    _grant("project_manager", "receipt.verify")
    _revoke("supervisor", "request.decide")


def downgrade() -> None:
    _grant("supervisor", "request.decide")
    _revoke("project_manager", "receipt.verify")
    _revoke("supervisor", "request.escalate")
    op.execute("UPDATE shift_requests SET state = 'open' WHERE state = 'escalated'")
    op.execute("UPDATE shift_requests SET kind = 'assistance' WHERE kind = 'other'")
    op.drop_constraint(op.f(FOREIGN_KEY), "shift_requests", type_="foreignkey")
    for name, _ in reversed(COLUMNS):
        op.drop_column("shift_requests", name)
    _check("shift_request_state", "state", STATES)
    _check("shift_request_kind", "kind", KINDS)
