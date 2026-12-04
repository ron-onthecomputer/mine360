"""Fuel ledger and requests, cash, the material chain, corrections and field work (Phases 6–9).

Revision ID: 0006
Revises: 0005
Create Date: 2026-11-28 15:23:41.971029+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006"
down_revision: str | Sequence[str] | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "corrections",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("target_type", sa.String(length=32), nullable=False),
        sa.Column("target_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=True),
        sa.Column("field", sa.String(length=64), nullable=False),
        sa.Column("old_value", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("new_value", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("requested_by_id", sa.String(length=64), nullable=False),
        sa.Column("requested_by_name", sa.Text(), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "decision",
            sa.Enum(
                "pending",
                "accepted",
                "rejected",
                name="correction_decision",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("decided_by_id", sa.String(length=64), nullable=True),
        sa.Column("decided_by_name", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "decided_by_id IS NULL OR decided_by_id <> requested_by_id", name=op.f("ck_corrections_four_eyes")
        ),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_corrections_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_corrections_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_corrections")),
    )
    op.create_index("ix_corrections_target", "corrections", ["target_type", "target_id"], unique=False)
    op.create_index(op.f("ix_corrections_tenant_id"), "corrections", ["tenant_id"], unique=False)
    op.create_index(
        "uq_corrections_pending_field",
        "corrections",
        ["target_type", "target_id", "field"],
        unique=True,
        postgresql_where=sa.text("decision = 'pending'"),
    )
    op.create_table(
        "fuel_recon_days",
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_code", sa.String(length=32), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("issued_l", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("field_recorded_l", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("estimated_l", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("sensor_l", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=True),
        sa.Column("variance_flag", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_fuel_recon_days_site_id_sites")),
        sa.PrimaryKeyConstraint("site_id", "equipment_code", "date", name=op.f("pk_fuel_recon_days")),
    )
    op.create_table(
        "fuel_tanks",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("capacity_l", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("book_balance_l", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("last_count_litres", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=True),
        sa.Column("last_count_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_fuel_tanks_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_fuel_tanks_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fuel_tanks")),
    )
    op.create_index(op.f("ix_fuel_tanks_site_id"), "fuel_tanks", ["site_id"], unique=False)
    op.create_index(op.f("ix_fuel_tanks_tenant_id"), "fuel_tanks", ["tenant_id"], unique=False)
    op.create_table(
        "material_records",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column(
            "stage",
            sa.Enum(
                "excavated",
                "delivered",
                "plant_fed",
                "processed",
                "gold_recovered",
                name="material_stage",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("quantity", sa.Numeric(precision=12, scale=3, asdecimal=False), nullable=False),
        sa.Column(
            "unit",
            sa.Enum("t", "m3", "g", name="material_unit", native_enum=False, create_constraint=True, length=4),
            nullable=False,
        ),
        sa.Column("method", sa.Text(), nullable=False),
        sa.Column("from_section", sa.Text(), nullable=True),
        sa.Column("to_section", sa.Text(), nullable=True),
        sa.Column("linked_from_id", sa.String(length=64), nullable=True),
        sa.Column("confirmed_by_id", sa.String(length=64), nullable=True),
        sa.Column("confirmed_by_name", sa.Text(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reporting_period", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["linked_from_id"],
            ["material_records.id"],
            name=op.f("fk_material_records_linked_from_id_material_records"),
        ),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_material_records_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_material_records_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_material_records")),
        sa.UniqueConstraint("linked_from_id", "stage", name="uq_material_records_link_stage"),
    )
    op.create_index("ix_material_records_site_occurred", "material_records", ["site_id", "occurred_at"], unique=False)
    op.create_index(op.f("ix_material_records_tenant_id"), "material_records", ["tenant_id"], unique=False)
    op.create_table(
        "cash_requests",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("requested_by_id", sa.String(length=64), nullable=False),
        sa.Column("requested_by_name", sa.Text(), nullable=False),
        sa.Column("purpose", sa.Text(), nullable=False),
        sa.Column("amount", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column(
            "currency",
            sa.Enum("USD", "ZWG", name="currency", native_enum=False, create_constraint=True),
            nullable=False,
        ),
        sa.Column(
            "state",
            sa.Enum(
                "requested",
                "approved",
                "rejected",
                "released",
                "partially_accounted",
                "accounted",
                "closed",
                name="cash_state",
                native_enum=False,
                create_constraint=True,
                length=24,
            ),
            nullable=False,
        ),
        sa.Column("released", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column("returned", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_cash_requests_section_id_sections")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_cash_requests_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_cash_requests_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_cash_requests")),
    )
    op.create_index(op.f("ix_cash_requests_requested_by_id"), "cash_requests", ["requested_by_id"], unique=False)
    op.create_index("ix_cash_requests_site_activity", "cash_requests", ["site_id", "last_activity_at"], unique=False)
    op.create_index(op.f("ix_cash_requests_tenant_id"), "cash_requests", ["tenant_id"], unique=False)
    op.create_table(
        "fuel_counts",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tank_id", sa.String(length=64), nullable=False),
        sa.Column("counted_litres", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("counted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("counted_by_name", sa.Text(), nullable=False),
        sa.Column("book_balance_l", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("variance_l", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.ForeignKeyConstraint(["tank_id"], ["fuel_tanks.id"], name=op.f("fk_fuel_counts_tank_id_fuel_tanks")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fuel_counts")),
    )
    op.create_index(op.f("ix_fuel_counts_tank_id"), "fuel_counts", ["tank_id"], unique=False)
    op.create_table(
        "shift_closures",
        sa.Column("shift_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("closed_by_name", sa.Text(), nullable=False),
        sa.Column("handover_note", sa.Text(), nullable=False),
        sa.Column("handover_to_name", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_shift_closures_section_id_sections")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_shift_closures_shift_id_shifts")),
        sa.PrimaryKeyConstraint("shift_id", "section_id", name=op.f("pk_shift_closures")),
    )
    op.create_table(
        "shift_requests",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("shift_id", sa.String(length=64), nullable=True),
        sa.Column(
            "kind",
            sa.Enum(
                "food",
                "ppe",
                "tools",
                "equipment",
                "assistance",
                name="shift_request_kind",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("for_employee_id", sa.String(length=64), nullable=True),
        sa.Column("for_employee_name", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("photo_key", sa.String(length=128), nullable=True),
        sa.Column(
            "state",
            sa.Enum(
                "open",
                "approved",
                "rejected",
                "fulfilled",
                name="shift_request_state",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("requested_by_id", sa.String(length=64), nullable=False),
        sa.Column("requested_by_name", sa.Text(), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_by_name", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_shift_requests_section_id_sections")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_shift_requests_shift_id_shifts")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_shift_requests_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_shift_requests_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shift_requests")),
    )
    op.create_index("ix_shift_requests_site_requested", "shift_requests", ["site_id", "requested_at"], unique=False)
    op.create_index(op.f("ix_shift_requests_tenant_id"), "shift_requests", ["tenant_id"], unique=False)
    op.create_table(
        "cash_events",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("cash_request_id", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("amount", sa.Numeric(precision=12, scale=2), nullable=True),
        sa.Column(
            "currency", sa.Enum("USD", "ZWG", name="currency", native_enum=False, create_constraint=True), nullable=True
        ),
        sa.Column("actor_id", sa.String(length=64), nullable=False),
        sa.Column("actor_name", sa.Text(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["cash_request_id"], ["cash_requests.id"], name=op.f("fk_cash_events_cash_request_id_cash_requests")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_cash_events")),
    )
    op.create_index(op.f("ix_cash_events_cash_request_id"), "cash_events", ["cash_request_id"], unique=False)
    op.create_table(
        "inspections",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_code", sa.String(length=32), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("inspected_by_name", sa.Text(), nullable=False),
        sa.Column("inspected_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("items", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "result",
            sa.Enum("pass", "defects", name="inspection_result", native_enum=False, create_constraint=True, length=16),
            nullable=False,
        ),
        sa.Column("defects_note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["equipment_id"], ["equipment.id"], name=op.f("fk_inspections_equipment_id_equipment")),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_inspections_section_id_sections")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_inspections_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_inspections_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_inspections")),
    )
    op.create_index("ix_inspections_site_inspected", "inspections", ["site_id", "inspected_at"], unique=False)
    op.create_index(op.f("ix_inspections_tenant_id"), "inspections", ["tenant_id"], unique=False)
    op.create_table(
        "problem_reports",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("client_id", sa.String(length=64), nullable=False),
        sa.Column(
            "kind",
            sa.Enum(
                "problem",
                "breakdown",
                "unsafe_condition",
                "safety_stop",
                name="problem_kind",
                native_enum=False,
                create_constraint=True,
                length=24,
            ),
            nullable=False,
        ),
        sa.Column("reported_by_id", sa.String(length=64), nullable=False),
        sa.Column("reported_by_name", sa.Text(), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=True),
        sa.Column("section_id", sa.String(length=64), nullable=True),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("late", sa.Boolean(), nullable=False),
        sa.Column("lat", sa.Float(), nullable=True),
        sa.Column("lon", sa.Float(), nullable=True),
        sa.Column("photo_key", sa.String(length=128), nullable=True),
        sa.Column(
            "status",
            sa.Enum("open", "resolved", name="problem_status", native_enum=False, create_constraint=True, length=16),
            nullable=False,
        ),
        sa.Column("resolved_by_name", sa.Text(), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolution_note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(
            ["equipment_id"], ["equipment.id"], name=op.f("fk_problem_reports_equipment_id_equipment")
        ),
        sa.ForeignKeyConstraint(["reported_by_id"], ["users.id"], name=op.f("fk_problem_reports_reported_by_id_users")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_problem_reports_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_problem_reports_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_problem_reports")),
        sa.UniqueConstraint("reported_by_id", "client_id", name="uq_problem_reports_client"),
    )
    op.create_index("ix_problem_reports_site_occurred", "problem_reports", ["site_id", "occurred_at"], unique=False)
    op.create_index(op.f("ix_problem_reports_tenant_id"), "problem_reports", ["tenant_id"], unique=False)
    op.create_table(
        "receipts",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("cash_request_id", sa.String(length=64), nullable=False),
        sa.Column("amount", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column(
            "currency",
            sa.Enum("USD", "ZWG", name="currency", native_enum=False, create_constraint=True),
            nullable=False,
        ),
        sa.Column("file_key", sa.String(length=128), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "submitted",
                "verified",
                "rejected",
                name="receipt_status",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("submitted_by_id", sa.String(length=64), nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("verified_by_name", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["cash_request_id"], ["cash_requests.id"], name=op.f("fk_receipts_cash_request_id_cash_requests")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_receipts")),
    )
    op.create_index(op.f("ix_receipts_cash_request_id"), "receipts", ["cash_request_id"], unique=False)
    op.create_table(
        "assignment_confirmations",
        sa.Column("deployment_id", sa.String(length=64), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("confirmed_by_name", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["deployment_id"],
            ["deployments.id"],
            name=op.f("fk_assignment_confirmations_deployment_id_deployments"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("deployment_id", name=op.f("pk_assignment_confirmations")),
    )
    op.create_table(
        "checklists",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column(
            "kind",
            sa.Enum(
                "start_of_shift",
                "end_of_shift",
                name="checklist_kind",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("shift_id", sa.String(length=64), nullable=False),
        sa.Column("deployment_id", sa.String(length=64), nullable=True),
        sa.Column("employee_id", sa.String(length=64), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("items", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("ppe_ok", sa.Boolean(), nullable=True),
        sa.Column("ppe_missing", sa.Text(), nullable=True),
        sa.Column("handover_to_name", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(
            ["deployment_id"], ["deployments.id"], name=op.f("fk_checklists_deployment_id_deployments")
        ),
        sa.ForeignKeyConstraint(["employee_id"], ["users.id"], name=op.f("fk_checklists_employee_id_users")),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], name=op.f("fk_checklists_shift_id_shifts")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_checklists")),
        sa.UniqueConstraint("employee_id", "shift_id", "kind", name="uq_checklists_once_per_shift"),
    )
    op.create_index(op.f("ix_checklists_employee_id"), "checklists", ["employee_id"], unique=False)
    op.create_table(
        "delay_notes",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("client_id", sa.String(length=64), nullable=False),
        sa.Column("deployment_id", sa.String(length=64), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("reported_by_id", sa.String(length=64), nullable=False),
        sa.Column("reported_by_name", sa.Text(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("late", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["deployment_id"], ["deployments.id"], name=op.f("fk_delay_notes_deployment_id_deployments")
        ),
        sa.ForeignKeyConstraint(["reported_by_id"], ["users.id"], name=op.f("fk_delay_notes_reported_by_id_users")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_delay_notes_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_delay_notes")),
        sa.UniqueConstraint("reported_by_id", "client_id", name="uq_delay_notes_client"),
    )
    op.create_index(op.f("ix_delay_notes_deployment_id"), "delay_notes", ["deployment_id"], unique=False)
    op.create_index(op.f("ix_delay_notes_tenant_id"), "delay_notes", ["tenant_id"], unique=False)
    op.create_table(
        "fuel_movements",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("tank_id", sa.String(length=64), nullable=False),
        sa.Column(
            "kind",
            sa.Enum(
                "delivery",
                "issue",
                "count_adjustment",
                name="fuel_movement_kind",
                native_enum=False,
                create_constraint=True,
                length=24,
            ),
            nullable=False,
        ),
        sa.Column("litres", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=True),
        sa.Column("equipment_code", sa.String(length=32), nullable=True),
        sa.Column("deployment_id", sa.String(length=64), nullable=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("recorded_by_id", sa.String(length=64), nullable=True),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("evidence", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "kind <> 'issue' OR equipment_id IS NOT NULL", name=op.f("ck_fuel_movements_issue_has_machine")
        ),
        sa.CheckConstraint("kind = 'count_adjustment' OR litres > 0", name=op.f("ck_fuel_movements_positive_litres")),
        sa.ForeignKeyConstraint(
            ["deployment_id"], ["deployments.id"], name=op.f("fk_fuel_movements_deployment_id_deployments")
        ),
        sa.ForeignKeyConstraint(
            ["equipment_id"], ["equipment.id"], name=op.f("fk_fuel_movements_equipment_id_equipment")
        ),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_fuel_movements_site_id_sites")),
        sa.ForeignKeyConstraint(["tank_id"], ["fuel_tanks.id"], name=op.f("fk_fuel_movements_tank_id_fuel_tanks")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_fuel_movements_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fuel_movements")),
    )
    op.create_index("ix_fuel_movements_tank_occurred", "fuel_movements", ["tank_id", "occurred_at"], unique=False)
    op.create_index(op.f("ix_fuel_movements_tenant_id"), "fuel_movements", ["tenant_id"], unique=False)
    op.create_table(
        "fuel_requests",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("section_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=False),
        sa.Column("equipment_code", sa.String(length=32), nullable=False),
        sa.Column("deployment_id", sa.String(length=64), nullable=True),
        sa.Column("litres_requested", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("low_fuel", sa.Boolean(), nullable=False),
        sa.Column(
            "state",
            sa.Enum(
                "requested",
                "approved",
                "rejected",
                "received",
                name="fuel_request_state",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=False,
        ),
        sa.Column("requested_by_id", sa.String(length=64), nullable=False),
        sa.Column("requested_by_name", sa.Text(), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_by_id", sa.String(length=64), nullable=True),
        sa.Column("decided_by_name", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.Column("received_litres", sa.Numeric(precision=10, scale=1, asdecimal=False), nullable=True),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("received_confirmed_by_name", sa.Text(), nullable=True),
        sa.Column("lasts_until_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lasts_assumptions", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.ForeignKeyConstraint(
            ["deployment_id"], ["deployments.id"], name=op.f("fk_fuel_requests_deployment_id_deployments")
        ),
        sa.ForeignKeyConstraint(
            ["equipment_id"], ["equipment.id"], name=op.f("fk_fuel_requests_equipment_id_equipment")
        ),
        sa.ForeignKeyConstraint(["section_id"], ["sections.id"], name=op.f("fk_fuel_requests_section_id_sections")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_fuel_requests_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_fuel_requests_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fuel_requests")),
    )
    op.create_index(op.f("ix_fuel_requests_site_id"), "fuel_requests", ["site_id"], unique=False)
    op.create_index(op.f("ix_fuel_requests_tenant_id"), "fuel_requests", ["tenant_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_fuel_requests_tenant_id"), table_name="fuel_requests")
    op.drop_index(op.f("ix_fuel_requests_site_id"), table_name="fuel_requests")
    op.drop_table("fuel_requests")
    op.drop_index(op.f("ix_fuel_movements_tenant_id"), table_name="fuel_movements")
    op.drop_index("ix_fuel_movements_tank_occurred", table_name="fuel_movements")
    op.drop_table("fuel_movements")
    op.drop_index(op.f("ix_delay_notes_tenant_id"), table_name="delay_notes")
    op.drop_index(op.f("ix_delay_notes_deployment_id"), table_name="delay_notes")
    op.drop_table("delay_notes")
    op.drop_index(op.f("ix_checklists_employee_id"), table_name="checklists")
    op.drop_table("checklists")
    op.drop_table("assignment_confirmations")
    op.drop_index(op.f("ix_receipts_cash_request_id"), table_name="receipts")
    op.drop_table("receipts")
    op.drop_index(op.f("ix_problem_reports_tenant_id"), table_name="problem_reports")
    op.drop_index("ix_problem_reports_site_occurred", table_name="problem_reports")
    op.drop_table("problem_reports")
    op.drop_index(op.f("ix_inspections_tenant_id"), table_name="inspections")
    op.drop_index("ix_inspections_site_inspected", table_name="inspections")
    op.drop_table("inspections")
    op.drop_index(op.f("ix_cash_events_cash_request_id"), table_name="cash_events")
    op.drop_table("cash_events")
    op.drop_index(op.f("ix_shift_requests_tenant_id"), table_name="shift_requests")
    op.drop_index("ix_shift_requests_site_requested", table_name="shift_requests")
    op.drop_table("shift_requests")
    op.drop_table("shift_closures")
    op.drop_index(op.f("ix_fuel_counts_tank_id"), table_name="fuel_counts")
    op.drop_table("fuel_counts")
    op.drop_index(op.f("ix_cash_requests_tenant_id"), table_name="cash_requests")
    op.drop_index("ix_cash_requests_site_activity", table_name="cash_requests")
    op.drop_index(op.f("ix_cash_requests_requested_by_id"), table_name="cash_requests")
    op.drop_table("cash_requests")
    op.drop_index(op.f("ix_material_records_tenant_id"), table_name="material_records")
    op.drop_index("ix_material_records_site_occurred", table_name="material_records")
    op.drop_table("material_records")
    op.drop_index(op.f("ix_fuel_tanks_tenant_id"), table_name="fuel_tanks")
    op.drop_index(op.f("ix_fuel_tanks_site_id"), table_name="fuel_tanks")
    op.drop_table("fuel_tanks")
    op.drop_table("fuel_recon_days")
    op.drop_index(
        "uq_corrections_pending_field", table_name="corrections", postgresql_where=sa.text("decision = 'pending'")
    )
    op.drop_index(op.f("ix_corrections_tenant_id"), table_name="corrections")
    op.drop_index("ix_corrections_target", table_name="corrections")
    op.drop_table("corrections")
