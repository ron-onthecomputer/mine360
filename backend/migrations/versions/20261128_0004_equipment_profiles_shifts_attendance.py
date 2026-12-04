"""Equipment register, versioned operating profiles, shifts, attendance and clock events.

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-28 11:58:18.372131+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004"
down_revision: str | Sequence[str] | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shifts",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("section_ids", postgresql.ARRAY(sa.String(length=64)), nullable=False),
        sa.Column("target_t", sa.Numeric(precision=10, scale=2, asdecimal=False), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("planned_by_id", sa.String(length=64), nullable=True),
        sa.Column("planned_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_shifts_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_shifts_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shifts")),
        sa.UniqueConstraint("site_id", "date", name="uq_shifts_site_date"),
    )
    op.create_index(op.f("ix_shifts_site_id"), "shifts", ["site_id"], unique=False)
    op.create_index(op.f("ix_shifts_tenant_id"), "shifts", ["tenant_id"], unique=False)
    op.create_table(
        "attendance",
        sa.Column("shift_id", sa.String(length=64), nullable=False),
        sa.Column("employee_id", sa.String(length=64), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "present",
                "absent",
                "late",
                "leave",
                name="attendance_status",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("marked_by_id", sa.String(length=64), nullable=True),
        sa.Column("marked_by_name", sa.Text(), nullable=False),
        sa.Column("marked_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["employee_id"], ["users.id"], name=op.f("fk_attendance_employee_id_users")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_attendance_shift_id_shifts")),
        sa.PrimaryKeyConstraint("shift_id", "employee_id", name=op.f("pk_attendance")),
    )
    op.create_table(
        "clock_events",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("employee_id", sa.String(length=64), nullable=False),
        sa.Column(
            "kind",
            sa.Enum("in", "out", name="clock_kind", native_enum=False, create_constraint=True, length=8),
            nullable=False,
        ),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lon", sa.Float(), nullable=False),
        sa.Column("accuracy_m", sa.Float(), nullable=False),
        sa.Column("inside_site", sa.Boolean(), nullable=False),
        sa.Column(
            "method",
            sa.Enum("app", "supervisor", name="clock_method", native_enum=False, create_constraint=True, length=16),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["employee_id"], ["users.id"], name=op.f("fk_clock_events_employee_id_users")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_clock_events_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_clock_events_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_clock_events")),
    )
    op.create_index("ix_clock_events_employee_occurred", "clock_events", ["employee_id", "occurred_at"], unique=False)
    op.create_index(op.f("ix_clock_events_tenant_id"), "clock_events", ["tenant_id"], unique=False)
    op.create_table(
        "equipment",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=True),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("make_model", sa.Text(), nullable=True),
        sa.Column("tank_capacity_l", sa.Numeric(precision=8, scale=1, asdecimal=False), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.CheckConstraint("tank_capacity_l > 0", name=op.f("ck_equipment_tank_positive")),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_equipment_section_id_sections")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_equipment_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_equipment_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_equipment")),
        sa.UniqueConstraint("site_id", "code", name="uq_equipment_site_code"),
    )
    op.create_index(op.f("ix_equipment_site_id"), "equipment", ["site_id"], unique=False)
    op.create_index(op.f("ix_equipment_tenant_id"), "equipment", ["tenant_id"], unique=False)
    op.create_table(
        "operating_profiles",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=False),
        sa.Column("valid_from", sa.DateTime(timezone=True), nullable=False),
        sa.Column("tank_capacity_l", sa.Numeric(precision=8, scale=1, asdecimal=False), nullable=False),
        sa.Column("bucket_size_m3", sa.Numeric(precision=6, scale=2, asdecimal=False), nullable=True),
        sa.Column("typical_fill_pct", sa.Numeric(precision=5, scale=2, asdecimal=False), nullable=True),
        sa.Column("travel_fuel_l_per_km", sa.Numeric(precision=6, scale=2, asdecimal=False), nullable=False),
        sa.Column("travel_speed_kmh", sa.Numeric(precision=6, scale=2, asdecimal=False), nullable=False),
        sa.Column("working_fuel_l_per_h", sa.Numeric(precision=6, scale=2, asdecimal=False), nullable=False),
        sa.Column("idle_fuel_l_per_h", sa.Numeric(precision=6, scale=2, asdecimal=False), nullable=False),
        sa.Column("normal_cycle_s", sa.Numeric(precision=7, scale=1, asdecimal=False), nullable=True),
        sa.Column("min_reserve_l", sa.Numeric(precision=7, scale=1, asdecimal=False), nullable=False),
        sa.Column("material_density_t_per_m3", sa.Numeric(precision=5, scale=2, asdecimal=False), nullable=True),
        sa.Column("figures_source", sa.Text(), nullable=False),
        sa.Column("checked_by_id", sa.String(length=64), nullable=True),
        sa.Column("checked_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["equipment_id"], ["equipment.id"], name=op.f("fk_operating_profiles_equipment_id_equipment")
        ),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_operating_profiles_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_operating_profiles")),
    )
    op.create_index(op.f("ix_operating_profiles_equipment_id"), "operating_profiles", ["equipment_id"], unique=False)
    op.create_index(op.f("ix_operating_profiles_tenant_id"), "operating_profiles", ["tenant_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_operating_profiles_tenant_id"), table_name="operating_profiles")
    op.drop_index(op.f("ix_operating_profiles_equipment_id"), table_name="operating_profiles")
    op.drop_table("operating_profiles")
    op.drop_index(op.f("ix_equipment_tenant_id"), table_name="equipment")
    op.drop_index(op.f("ix_equipment_site_id"), table_name="equipment")
    op.drop_table("equipment")
    op.drop_index(op.f("ix_clock_events_tenant_id"), table_name="clock_events")
    op.drop_index("ix_clock_events_employee_occurred", table_name="clock_events")
    op.drop_table("clock_events")
    op.drop_table("attendance")
    op.drop_index(op.f("ix_shifts_tenant_id"), table_name="shifts")
    op.drop_index(op.f("ix_shifts_site_id"), table_name="shifts")
    op.drop_table("shifts")
