"""GPS trackers and points (Phase 12), platform state, feature flags and tenant status (Phase 13).

Revision ID: 0007
Revises: 0006
Create Date: 2026-11-28 16:11:57.731495+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | Sequence[str] | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "platform_state",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("last_backup_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("id = 1", name=op.f("ck_platform_state_single_row")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_platform_state")),
    )
    op.create_table(
        "feature_flags",
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("scope", sa.String(length=16), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_by_name", sa.Text(), nullable=False),
        sa.CheckConstraint("(scope = 'global') = (tenant_id IS NULL)", name=op.f("ck_feature_flags_scope_tenant")),
        sa.CheckConstraint("scope IN ('global', 'tenant')", name=op.f("ck_feature_flags_scope")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_feature_flags_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("key", name=op.f("pk_feature_flags")),
    )
    op.create_table(
        "gps_points",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=False),
        sa.Column("ts", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lon", sa.Float(), nullable=False),
        sa.Column("heading_deg", sa.Float(), nullable=False),
        sa.Column("speed_kmh", sa.Float(), nullable=False),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("in_base_camp", sa.Boolean(), nullable=False),
        sa.CheckConstraint(
            "state IN ('off', 'idle', 'travelling', 'working', 'paused', 'stale')", name=op.f("ck_gps_points_state")
        ),
        sa.ForeignKeyConstraint(["equipment_id"], ["equipment.id"], name=op.f("fk_gps_points_equipment_id_equipment")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_gps_points_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_gps_points_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_gps_points")),
        sa.UniqueConstraint("equipment_id", "ts", name=op.f("uq_gps_points_equipment_id")),
    )
    op.create_table(
        "gps_trackers",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("simulated", sa.Boolean(), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_lat", sa.Float(), nullable=True),
        sa.Column("last_lon", sa.Float(), nullable=True),
        sa.Column("last_heading_deg", sa.Float(), nullable=True),
        sa.Column("last_speed_kmh", sa.Float(), nullable=True),
        sa.Column("last_state", sa.String(length=16), nullable=True),
        sa.Column("state_since", sa.DateTime(timezone=True), nullable=True),
        sa.Column("operator_name", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "last_state IS NULL OR last_state IN ('off', 'idle', 'travelling', 'working', 'paused', 'stale')",
            name=op.f("ck_gps_trackers_last_state"),
        ),
        sa.CheckConstraint("status IN ('ok', 'stale', 'offline')", name=op.f("ck_gps_trackers_status")),
        sa.ForeignKeyConstraint(
            ["equipment_id"], ["equipment.id"], name=op.f("fk_gps_trackers_equipment_id_equipment")
        ),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_gps_trackers_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_gps_trackers_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_gps_trackers")),
        sa.UniqueConstraint("equipment_id", name=op.f("uq_gps_trackers_equipment_id")),
    )
    op.create_index(op.f("ix_gps_trackers_site_id"), "gps_trackers", ["site_id"], unique=False)
    op.create_index(op.f("ix_gps_trackers_tenant_id"), "gps_trackers", ["tenant_id"], unique=False)
    op.add_column(
        "tenants", sa.Column("status", sa.String(length=16), server_default=sa.text("'active'"), nullable=False)
    )
    op.create_check_constraint(op.f("ck_tenants_status"), "tenants", "status IN ('active', 'trial', 'suspended')")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_tenants_status"), "tenants", type_="check")
    op.drop_column("tenants", "status")
    op.drop_index(op.f("ix_gps_trackers_tenant_id"), table_name="gps_trackers")
    op.drop_index(op.f("ix_gps_trackers_site_id"), table_name="gps_trackers")
    op.drop_table("gps_trackers")
    op.drop_table("gps_points")
    op.drop_table("feature_flags")
    op.drop_table("platform_state")
