"""Site settings (CQ-43), geofences, notifications and the optional username for sign-in.

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-28 11:52:06.587744+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "geofences",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column(
            "kind",
            sa.Enum(
                "base_camp",
                "work_area",
                "wash_plant",
                "fuel_bay",
                "stockpile",
                "no_go",
                name="geofence_kind",
                native_enum=False,
                create_constraint=True,
                length=32,
            ),
            nullable=False,
        ),
        sa.Column("geojson", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_geofences_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_geofences_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_geofences")),
    )
    op.create_index(op.f("ix_geofences_site_id"), "geofences", ["site_id"], unique=False)
    op.create_index(op.f("ix_geofences_tenant_id"), "geofences", ["tenant_id"], unique=False)
    op.create_table(
        "notifications",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=64), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column(
            "severity",
            sa.Enum(
                "info",
                "warning",
                "critical",
                name="notification_severity",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("link", sa.Text(), nullable=True),
        sa.Column("recipient_user_id", sa.String(length=64), nullable=True),
        sa.Column("recipient_role", sa.String(length=32), nullable=True),
        sa.Column("section_id", sa.String(length=64), nullable=True),
        sa.Column("dedupe_key", sa.String(length=200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("acked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("acked_by_name", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_notifications_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_notifications_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_notifications")),
        sa.UniqueConstraint("dedupe_key", name=op.f("uq_notifications_dedupe_key")),
    )
    op.create_index(op.f("ix_notifications_recipient_user_id"), "notifications", ["recipient_user_id"], unique=False)
    op.create_index("ix_notifications_site_created", "notifications", ["site_id", "created_at"], unique=False)
    op.create_index(op.f("ix_notifications_tenant_id"), "notifications", ["tenant_id"], unique=False)
    op.create_table(
        "site_settings",
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("default_departure_alert_after_min", sa.Integer(), nullable=False),
        sa.Column(
            "default_low_fuel_warning_margin_l", sa.Numeric(precision=7, scale=1, asdecimal=False), nullable=False
        ),
        sa.Column("pause_delay_after_min", sa.Integer(), nullable=False),
        sa.Column("slow_cycle_threshold_pct", sa.Integer(), nullable=False),
        sa.Column("pm_may_record_fuel_issue", sa.Boolean(), nullable=False),
        sa.Column("role_permissions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("updated_by_name", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_site_settings_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_site_settings_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("site_id", name=op.f("pk_site_settings")),
    )
    op.create_index(op.f("ix_site_settings_tenant_id"), "site_settings", ["tenant_id"], unique=False)
    op.add_column("users", sa.Column("username", postgresql.CITEXT(), nullable=True))
    op.create_index(
        "uq_users_username", "users", ["username"], unique=True, postgresql_where=sa.text("username IS NOT NULL")
    )


def downgrade() -> None:
    op.drop_index("uq_users_username", table_name="users", postgresql_where=sa.text("username IS NOT NULL"))
    op.drop_column("users", "username")
    op.drop_index(op.f("ix_site_settings_tenant_id"), table_name="site_settings")
    op.drop_table("site_settings")
    op.drop_index(op.f("ix_notifications_tenant_id"), table_name="notifications")
    op.drop_index("ix_notifications_site_created", table_name="notifications")
    op.drop_index(op.f("ix_notifications_recipient_user_id"), table_name="notifications")
    op.drop_table("notifications")
    op.drop_index(op.f("ix_geofences_tenant_id"), table_name="geofences")
    op.drop_index(op.f("ix_geofences_site_id"), table_name="geofences")
    op.drop_table("geofences")
