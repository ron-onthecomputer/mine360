"""Shift hours (#40), handover acceptance (ADD-20), crew list (#24), crew tasks (#41), new grants.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-05 09:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | Sequence[str] | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# ADD-23 (CQ-52) and ADD-35 (CQ-57): granted on sites that store their own role permissions.
GRANTS = (
    ("project_manager", "equipment.add"),
    ("supervisor", "equipment.add"),
    ("supervisor", "task.assign"),
)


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
    op.create_table(
        "shift_section_hours",
        sa.Column("shift_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("started_by_name", sa.Text(), nullable=True),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ended_by_name", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_shift_section_hours_section_id_sections")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_shift_section_hours_shift_id_shifts")),
        sa.PrimaryKeyConstraint("shift_id", "section_id", name=op.f("pk_shift_section_hours")),
    )
    op.add_column("shift_closures", sa.Column("handover_to_id", sa.String(64), nullable=True))
    op.add_column("shift_closures", sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("shift_closures", sa.Column("accepted_by_name", sa.Text(), nullable=True))
    # Closed shifts before this migration: their close time is the best known end.
    op.execute(
        """
        INSERT INTO shift_section_hours (shift_id, section_id, ended_at, ended_by_name)
        SELECT shift_id, section_id, closed_at, closed_by_name FROM shift_closures
        ON CONFLICT DO NOTHING
        """
    )

    op.create_table(
        "crew_assignments",
        sa.Column("shift_id", sa.String(length=64), nullable=False),
        sa.Column("employee_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=True),
        sa.Column("equipment_code", sa.String(length=32), nullable=True),
        sa.Column("task", sa.Text(), nullable=True),
        sa.Column("assigned_by_name", sa.Text(), nullable=False),
        sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["employee_id"], ["users.id"], name=op.f("fk_crew_assignments_employee_id_users")),
        sa.ForeignKeyConstraint(["equipment_id"], ["equipment.id"], name=op.f("fk_crew_assignments_equipment_id_equipment")),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_crew_assignments_section_id_sections")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_crew_assignments_shift_id_shifts")),
        sa.CheckConstraint("equipment_id IS NOT NULL OR task IS NOT NULL", name=op.f("ck_crew_assignments_machine_or_task")),
        sa.PrimaryKeyConstraint("shift_id", "employee_id", name=op.f("pk_crew_assignments")),
    )
    # One worker per machine per shift.
    op.create_index(
        "uq_crew_assignments_machine",
        "crew_assignments",
        ["shift_id", "equipment_id"],
        unique=True,
        postgresql_where=sa.text("equipment_id IS NOT NULL"),
    )
    op.create_table(
        "crew_list_confirmations",
        sa.Column("shift_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("confirmed_by_name", sa.Text(), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_crew_list_confirmations_section_id_sections")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_crew_list_confirmations_shift_id_shifts")),
        sa.PrimaryKeyConstraint("shift_id", "section_id", name=op.f("pk_crew_list_confirmations")),
    )
    op.create_table(
        "crew_tasks",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("shift_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("employee_id", sa.String(length=64), nullable=True),
        sa.Column("employee_name", sa.Text(), nullable=True),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("created_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("done_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("done_by_name", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["employee_id"], ["users.id"], name=op.f("fk_crew_tasks_employee_id_users")),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_crew_tasks_section_id_sections")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_crew_tasks_shift_id_shifts")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_crew_tasks_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_crew_tasks")),
    )
    op.create_index(op.f("ix_crew_tasks_tenant_id"), "crew_tasks", ["tenant_id"], unique=False)
    op.create_index("ix_crew_tasks_shift_section", "crew_tasks", ["shift_id", "section_id"])
    for role, permission in GRANTS:
        _grant(role, permission)


def downgrade() -> None:
    for role, permission in GRANTS:
        _revoke(role, permission)
    op.drop_index("ix_crew_tasks_shift_section", table_name="crew_tasks")
    op.drop_index(op.f("ix_crew_tasks_tenant_id"), table_name="crew_tasks")
    op.drop_table("crew_tasks")
    op.drop_table("crew_list_confirmations")
    op.drop_index("uq_crew_assignments_machine", table_name="crew_assignments")
    op.drop_table("crew_assignments")
    op.drop_column("shift_closures", "accepted_by_name")
    op.drop_column("shift_closures", "accepted_at")
    op.drop_column("shift_closures", "handover_to_id")
    op.drop_table("shift_section_hours")
