"""Deployments (snapshot, support, bookings with the INV-06 exclusion constraint, events, pauses,
measurements) and the camera tables the estimates read.

Revision ID: 0005
Revises: 0004
Create Date: 2026-11-28 12:07:09.259282+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0005"
down_revision: str | Sequence[str] | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "cameras",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column(
            "purpose",
            sa.Enum(
                "base_exit", "scoop_count", name="camera_purpose", native_enum=False, create_constraint=True, length=16
            ),
            nullable=False,
        ),
        sa.Column("assigned_equipment_code", sa.String(length=32), nullable=True),
        sa.Column(
            "health",
            sa.Enum(
                "ok",
                "stale",
                "offline",
                "uncalibrated",
                name="camera_health",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("last_frame_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("simulated", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_cameras_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_cameras_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_cameras")),
    )
    op.create_index(op.f("ix_cameras_site_id"), "cameras", ["site_id"], unique=False)
    op.create_index(op.f("ix_cameras_tenant_id"), "cameras", ["tenant_id"], unique=False)
    op.create_table(
        "deployments",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("shift_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("primary_equipment_id", sa.String(length=64), nullable=False),
        sa.Column("primary_equipment_code", sa.String(length=32), nullable=False),
        sa.Column("operator_id", sa.String(length=64), nullable=False),
        sa.Column("operator_name", sa.Text(), nullable=False),
        sa.Column("support_unavailable_reason", sa.Text(), nullable=True),
        sa.Column(
            "status",
            sa.Enum(
                "released",
                "departed",
                "working",
                "paused",
                "finished",
                "returned",
                "cancelled",
                name="deployment_status",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("planned_start_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("planned_finish_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("one_way_distance_km", sa.Numeric(precision=7, scale=2, asdecimal=False), nullable=False),
        sa.Column("planned_working_h", sa.Numeric(precision=5, scale=2, asdecimal=False), nullable=False),
        sa.Column("planned_idle_h", sa.Numeric(precision=5, scale=2, asdecimal=False), nullable=False),
        sa.Column("fuel_at_release_l", sa.Numeric(precision=7, scale=1, asdecimal=False), nullable=False),
        sa.Column("fuel_check_method", sa.Text(), nullable=False),
        sa.Column("departure_alert_after_min", sa.Integer(), nullable=False),
        sa.Column("low_fuel_warning_margin_l", sa.Numeric(precision=7, scale=1, asdecimal=False), nullable=False),
        sa.Column("cancel_reason", sa.Text(), nullable=True),
        sa.Column("work_area_id", sa.String(length=64), nullable=True),
        sa.Column("work_area_name", sa.Text(), nullable=True),
        sa.Column("supervisor_expected_t", sa.Numeric(precision=10, scale=2, asdecimal=False), nullable=True),
        sa.Column("operating_profile_id", sa.String(length=64), nullable=False),
        sa.Column("snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("released_by_id", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("planned_finish_at > planned_start_at", name=op.f("ck_deployments_finish_after_start")),
        sa.ForeignKeyConstraint(
            ["operating_profile_id"],
            ["operating_profiles.id"],
            name=op.f("fk_deployments_operating_profile_id_operating_profiles"),
        ),
        sa.ForeignKeyConstraint(["operator_id"], ["users.id"], name=op.f("fk_deployments_operator_id_users")),
        sa.ForeignKeyConstraint(
            ["primary_equipment_id"], ["equipment.id"], name=op.f("fk_deployments_primary_equipment_id_equipment")
        ),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_deployments_section_id_sections")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_deployments_shift_id_shifts")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_deployments_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_deployments_tenant_id_tenants")),
        sa.ForeignKeyConstraint(["work_area_id"], ["geofences.id"], name=op.f("fk_deployments_work_area_id_geofences")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_deployments")),
    )
    op.create_index(op.f("ix_deployments_operator_id"), "deployments", ["operator_id"], unique=False)
    op.create_index(op.f("ix_deployments_primary_equipment_id"), "deployments", ["primary_equipment_id"], unique=False)
    op.create_index("ix_deployments_shift_section", "deployments", ["shift_id", "section_id"], unique=False)
    op.create_index(op.f("ix_deployments_site_id"), "deployments", ["site_id"], unique=False)
    op.create_index(op.f("ix_deployments_tenant_id"), "deployments", ["tenant_id"], unique=False)
    op.create_table(
        "cv_observations",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("camera_id", sa.String(length=64), nullable=False),
        sa.Column(
            "kind",
            sa.Enum(
                "departure",
                "return",
                "scoop_cycle",
                "unknown_motion",
                name="observation_kind",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("observed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("equipment_code", sa.String(length=32), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "accepted",
                "needs_review",
                "rejected",
                name="observation_status",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("cycle_duration_s", sa.Float(), nullable=True),
        sa.Column("late", sa.Boolean(), nullable=False),
        sa.Column("simulated", sa.Boolean(), nullable=False),
        sa.Column("deployment_id", sa.String(length=64), nullable=True),
        sa.Column("reviewed_by_name", sa.Text(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["camera_id"], ["cameras.id"], name=op.f("fk_cv_observations_camera_id_cameras")),
        sa.ForeignKeyConstraint(
            ["deployment_id"], ["deployments.id"], name=op.f("fk_cv_observations_deployment_id_deployments")
        ),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_cv_observations_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_cv_observations")),
    )
    op.create_index(
        "ix_cv_observations_deployment_kind_status",
        "cv_observations",
        ["deployment_id", "kind", "status"],
        unique=False,
    )
    op.create_index("ix_cv_observations_observed_at", "cv_observations", ["observed_at"], unique=False)
    op.create_index(op.f("ix_cv_observations_tenant_id"), "cv_observations", ["tenant_id"], unique=False)
    op.create_table(
        "deployment_bookings",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("deployment_id", sa.String(length=64), nullable=False),
        sa.Column(
            "resource_type",
            sa.Enum(
                "equipment", "operator", name="booking_resource", native_enum=False, create_constraint=True, length=16
            ),
            nullable=False,
        ),
        sa.Column("resource_id", sa.String(length=64), nullable=False),
        sa.Column("period", postgresql.TSTZRANGE(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        postgresql.ExcludeConstraint(
            (sa.column("resource_type"), "="),
            (sa.column("resource_id"), "="),
            (sa.column("period"), "&&"),
            where=sa.text("active"),
            using="gist",
            name="ex_deployment_bookings_no_overlap",
        ),
        sa.ForeignKeyConstraint(
            ["deployment_id"],
            ["deployments.id"],
            name=op.f("fk_deployment_bookings_deployment_id_deployments"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_deployment_bookings")),
    )
    op.create_index(
        op.f("ix_deployment_bookings_deployment_id"), "deployment_bookings", ["deployment_id"], unique=False
    )
    op.create_table(
        "deployment_events",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("deployment_id", sa.String(length=64), nullable=False),
        sa.Column(
            "kind",
            sa.Enum(
                "released",
                "departed",
                "work_started",
                "paused",
                "resumed",
                "fuel_added",
                "finished",
                "returned",
                "cancelled",
                name="deployment_event_kind",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "source",
            sa.Enum(
                "manual",
                "camera",
                "gps",
                "system",
                name="time_source",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("reported_by_id", sa.String(length=64), nullable=True),
        sa.Column("reported_by_name", sa.Text(), nullable=True),
        sa.Column("camera_observation_id", sa.String(length=64), nullable=True),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.CheckConstraint(
            "source <> 'camera' OR camera_observation_id IS NOT NULL",
            name=op.f("ck_deployment_events_camera_has_observation"),
        ),
        sa.CheckConstraint(
            "source <> 'manual' OR reported_by_name IS NOT NULL", name=op.f("ck_deployment_events_manual_has_reporter")
        ),
        sa.ForeignKeyConstraint(
            ["deployment_id"],
            ["deployments.id"],
            name=op.f("fk_deployment_events_deployment_id_deployments"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_deployment_events")),
    )
    op.create_index(
        "ix_deployment_events_deployment_occurred", "deployment_events", ["deployment_id", "occurred_at"], unique=False
    )
    op.create_table(
        "deployment_pauses",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("deployment_id", sa.String(length=64), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("engine_running", sa.Boolean(), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["deployment_id"],
            ["deployments.id"],
            name=op.f("fk_deployment_pauses_deployment_id_deployments"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_deployment_pauses")),
    )
    op.create_index(op.f("ix_deployment_pauses_deployment_id"), "deployment_pauses", ["deployment_id"], unique=False)
    op.create_table(
        "deployment_support",
        sa.Column("deployment_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["deployment_id"],
            ["deployments.id"],
            name=op.f("fk_deployment_support_deployment_id_deployments"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["equipment_id"], ["equipment.id"], name=op.f("fk_deployment_support_equipment_id_equipment")
        ),
        sa.PrimaryKeyConstraint("deployment_id", "equipment_id", name=op.f("pk_deployment_support")),
    )
    op.create_table(
        "output_measurements",
        sa.Column("deployment_id", sa.String(length=64), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "measured",
                "not_yet_available",
                "not_measurable",
                name="measurement_status",
                native_enum=False,
                create_constraint=True,
                length=24,
            ),
            nullable=False,
        ),
        sa.Column("quantity", sa.Numeric(precision=10, scale=2, asdecimal=False), nullable=True),
        sa.Column("unit", sa.String(length=8), nullable=True),
        sa.Column("method", sa.Text(), nullable=True),
        sa.Column("reason_if_missing", sa.Text(), nullable=True),
        sa.Column("measured_by_name", sa.Text(), nullable=True),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(status = 'measured' AND quantity IS NOT NULL AND unit IS NOT NULL AND method IS NOT NULL) OR (status <> 'measured' AND quantity IS NULL AND reason_if_missing IS NOT NULL)",
            name=op.f("ck_output_measurements_measured_or_reason"),
        ),
        sa.ForeignKeyConstraint(
            ["deployment_id"],
            ["deployments.id"],
            name=op.f("fk_output_measurements_deployment_id_deployments"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("deployment_id", name=op.f("pk_output_measurements")),
    )


def downgrade() -> None:
    op.drop_table("output_measurements")
    op.drop_table("deployment_support")
    op.drop_index(op.f("ix_deployment_pauses_deployment_id"), table_name="deployment_pauses")
    op.drop_table("deployment_pauses")
    op.drop_index("ix_deployment_events_deployment_occurred", table_name="deployment_events")
    op.drop_table("deployment_events")
    op.drop_index(op.f("ix_deployment_bookings_deployment_id"), table_name="deployment_bookings")
    op.drop_table("deployment_bookings")
    op.drop_index(op.f("ix_cv_observations_tenant_id"), table_name="cv_observations")
    op.drop_index("ix_cv_observations_observed_at", table_name="cv_observations")
    op.drop_index("ix_cv_observations_deployment_kind_status", table_name="cv_observations")
    op.drop_table("cv_observations")
    op.drop_index(op.f("ix_deployments_tenant_id"), table_name="deployments")
    op.drop_index(op.f("ix_deployments_site_id"), table_name="deployments")
    op.drop_index("ix_deployments_shift_section", table_name="deployments")
    op.drop_index(op.f("ix_deployments_primary_equipment_id"), table_name="deployments")
    op.drop_index(op.f("ix_deployments_operator_id"), table_name="deployments")
    op.drop_table("deployments")
    op.drop_index(op.f("ix_cameras_tenant_id"), table_name="cameras")
    op.drop_index(op.f("ix_cameras_site_id"), table_name="cameras")
    op.drop_table("cameras")
