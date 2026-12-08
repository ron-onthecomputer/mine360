"""The Site manager clocks workers in and out (ADD-40, CQ-66).

A manager's clock event has no location (lat, lon, accuracy_m and inside_site become nullable) and
names the manager (recorded_by_id, recorded_by_name). A worker's own phone clock-in still needs its
location. Self clock-in is behind the global feature flag employee_self_clock, off by default.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-08 12:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | Sequence[str] | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

LOCATION = (("lat", sa.Float()), ("lon", sa.Float()), ("accuracy_m", sa.Float()), ("inside_site", sa.Boolean()))


def upgrade() -> None:
    for column, type_ in LOCATION:
        op.alter_column("clock_events", column, existing_type=type_, nullable=True)
    op.add_column("clock_events", sa.Column("recorded_by_id", sa.String(64), nullable=True))
    op.add_column("clock_events", sa.Column("recorded_by_name", sa.Text(), nullable=True))
    op.create_foreign_key(
        op.f("fk_clock_events_recorded_by_id_users"), "clock_events", "users", ["recorded_by_id"], ["id"]
    )
    op.create_check_constraint(
        op.f("ck_clock_events_app_has_location"),
        "clock_events",
        "method = 'supervisor' OR (lat IS NOT NULL AND lon IS NOT NULL AND accuracy_m IS NOT NULL"
        " AND inside_site IS NOT NULL)",
    )
    op.create_check_constraint(
        op.f("ck_clock_events_manager_named"), "clock_events", "method = 'app' OR recorded_by_name IS NOT NULL"
    )
    # Existing "supervisor" rows (none in practice) get a name so the new check holds.
    op.execute(
        "UPDATE clock_events SET recorded_by_name = 'Site manager' WHERE method = 'supervisor' AND recorded_by_name IS NULL"
    )
    op.execute(
        sa.text(
            "INSERT INTO feature_flags (key, name, description, enabled, scope, tenant_id, updated_at, updated_by_name) "
            "VALUES ('employee_self_clock', 'Self clock-in', :description, false, 'global', NULL, now(), 'Migration 0017') "
            "ON CONFLICT (key) DO NOTHING"
        ).bindparams(
            description=(
                "Workers clock themselves in and out on their phones (with location). "
                "Off: the Site manager clocks them in."
            )
        )
    )


def downgrade() -> None:
    op.execute("DELETE FROM feature_flags WHERE key = 'employee_self_clock'")
    # A manager's clock events have no location and cannot go back to the old shape.
    op.execute("DELETE FROM clock_events WHERE lat IS NULL OR lon IS NULL OR accuracy_m IS NULL OR inside_site IS NULL")
    op.drop_constraint(op.f("ck_clock_events_manager_named"), "clock_events", type_="check")
    op.drop_constraint(op.f("ck_clock_events_app_has_location"), "clock_events", type_="check")
    op.drop_constraint(op.f("fk_clock_events_recorded_by_id_users"), "clock_events", type_="foreignkey")
    op.drop_column("clock_events", "recorded_by_name")
    op.drop_column("clock_events", "recorded_by_id")
    for column, type_ in LOCATION:
        op.alter_column("clock_events", column, existing_type=type_, nullable=False)
