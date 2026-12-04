"""Day and night shifts with hours, targets per section, supervisors plan (ADD-10, ADD-15, ADD-17).

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-04 08:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0009"
down_revision: str | Sequence[str] | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _grant(role: str, permission: str) -> None:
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
    op.add_column("shifts", sa.Column("kind", sa.String(8), server_default="day", nullable=False))
    op.create_check_constraint(op.f("ck_shifts_kind"), "shifts", "kind IN ('day', 'night')")
    op.add_column("shifts", sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("shifts", sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True))
    # Existing shifts were day shifts: 06:00 to 18:00 in Harare (UTC+2, no daylight saving).
    op.execute(
        "UPDATE shifts SET starts_at = (date + time '06:00') AT TIME ZONE 'Africa/Harare', "
        "ends_at = (date + time '18:00') AT TIME ZONE 'Africa/Harare'"
    )
    op.alter_column("shifts", "starts_at", nullable=False)
    op.alter_column("shifts", "ends_at", nullable=False)
    op.add_column(
        "shifts",
        sa.Column("section_targets", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
    )
    op.add_column("shifts", sa.Column("targets_set_by_name", sa.Text(), nullable=True))
    op.add_column("shifts", sa.Column("targets_set_at", sa.DateTime(timezone=True), nullable=True))
    op.drop_constraint("uq_shifts_site_date", "shifts", type_="unique")
    op.create_unique_constraint("uq_shifts_site_date_kind", "shifts", ["site_id", "date", "kind"])
    # ADD-15: supervisors plan shifts; the Project Manager sets the targets.
    _grant("supervisor", "shift.plan")
    _grant("project_manager", "shift.target")
    _revoke("project_manager", "shift.plan")


def downgrade() -> None:
    _grant("project_manager", "shift.plan")
    _revoke("project_manager", "shift.target")
    _revoke("supervisor", "shift.plan")
    op.execute("DELETE FROM shifts WHERE kind = 'night'")
    op.drop_constraint("uq_shifts_site_date_kind", "shifts", type_="unique")
    op.create_unique_constraint("uq_shifts_site_date", "shifts", ["site_id", "date"])
    for column in ("targets_set_at", "targets_set_by_name", "section_targets", "ends_at", "starts_at"):
        op.drop_column("shifts", column)
    op.drop_constraint(op.f("ck_shifts_kind"), "shifts", type_="check")
    op.drop_column("shifts", "kind")
