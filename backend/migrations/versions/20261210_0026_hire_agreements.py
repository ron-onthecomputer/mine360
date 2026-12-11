"""Rented machines: hire agreements, daily time, invoices and payments (additions.md Phase 6, CQ-76).

ADD-78: one active agreement per machine (partial unique index); chargeable time follows its rules;
a day's time is verified by a different person (DB CHECK); invoices and payments are append-only.

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-10 21:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0026"
down_revision: str | Sequence[str] | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "hire_agreements",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("equipment_id", sa.String(64), sa.ForeignKey("equipment.id"), nullable=False),
        sa.Column("equipment_code", sa.Text(), nullable=False),
        sa.Column("supplier", sa.Text(), nullable=False),
        sa.Column("reference", sa.Text(), nullable=False),
        sa.Column("document", sa.Text(), nullable=True),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("ends_on", sa.Date(), nullable=True),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("rate", sa.Numeric(12, 2), nullable=False),
        sa.Column("rate_basis", sa.String(8), nullable=False),
        sa.Column("rate_basis_note", sa.Text(), nullable=True),
        sa.Column("minimum_hours_per_day", sa.Float(), nullable=True),
        sa.Column("standby_rule", sa.String(16), nullable=False),
        sa.Column("standby_pct", sa.Float(), nullable=True),
        sa.Column("breakdown_rule", sa.String(16), nullable=False),
        sa.Column("overtime_rule", sa.Text(), nullable=True),
        sa.Column("fuel_by", sa.String(8), nullable=False),
        sa.Column("maintenance_by", sa.String(8), nullable=False),
        sa.Column("opening_meter_h", sa.Float(), nullable=True),
        sa.Column("closing_meter_h", sa.Float(), nullable=True),
        sa.Column("status", sa.String(8), nullable=False),
        sa.Column("created_by_id", sa.String(64), nullable=False),
        sa.Column("created_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("rate_basis IN ('hourly', 'daily', 'weekly', 'other')", name="ck_hire_agreements_rate_basis"),
        sa.CheckConstraint(
            "standby_rule IN ('not_charged', 'full_rate', 'part_rate')", name="ck_hire_agreements_standby_rule"
        ),
        sa.CheckConstraint("breakdown_rule IN ('not_charged', 'charged')", name="ck_hire_agreements_breakdown_rule"),
        sa.CheckConstraint(
            "fuel_by IN ('owner', 'site') AND maintenance_by IN ('owner', 'site')", name="ck_hire_agreements_parties"
        ),
        sa.CheckConstraint("status IN ('active', 'ended')", name="ck_hire_agreements_status"),
        sa.CheckConstraint(
            "standby_rule <> 'part_rate' OR standby_pct IS NOT NULL", name="ck_hire_agreements_part_rate_has_pct"
        ),
        sa.CheckConstraint("rate > 0", name="ck_hire_agreements_rate_positive"),
    )
    op.create_index("ix_hire_agreements_tenant_id", "hire_agreements", ["tenant_id"])
    # ADD-78: one active agreement per machine.
    op.create_index(
        "uq_hire_agreements_active_machine",
        "hire_agreements",
        ["equipment_id"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
    )
    op.create_table(
        "hire_time_entries",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("agreement_id", sa.String(64), sa.ForeignKey("hire_agreements.id"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("meter_start_h", sa.Float(), nullable=True),
        sa.Column("meter_end_h", sa.Float(), nullable=True),
        sa.Column("working_h", sa.Float(), nullable=False),
        sa.Column("standby_h", sa.Float(), nullable=False),
        sa.Column("breakdown_h", sa.Float(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("recorded_by_id", sa.String(64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("verified_by_id", sa.String(64), nullable=True),
        sa.Column("verified_by_name", sa.Text(), nullable=True),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("agreement_id", "date", name="uq_hire_time_entries_agreement_date"),
        # ADD-78: the one who recorded the time never verifies it.
        sa.CheckConstraint(
            "verified_by_id IS NULL OR verified_by_id <> recorded_by_id", name="ck_hire_time_entries_verify_two_people"
        ),
        sa.CheckConstraint(
            "working_h >= 0 AND standby_h >= 0 AND breakdown_h >= 0", name="ck_hire_time_entries_hours_not_negative"
        ),
    )
    op.create_index("ix_hire_time_entries_agreement_id", "hire_time_entries", ["agreement_id"])
    op.create_table(
        "hire_money",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("agreement_id", sa.String(64), sa.ForeignKey("hire_agreements.id"), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("reference", sa.Text(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("recorded_by_id", sa.String(64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('invoice', 'payment')", name="ck_hire_money_kind"),
        sa.CheckConstraint("amount > 0", name="ck_hire_money_amount_positive"),
    )
    op.create_index("ix_hire_money_agreement_id", "hire_money", ["agreement_id"])


def downgrade() -> None:
    op.drop_table("hire_money")
    op.drop_table("hire_time_entries")
    op.drop_index("uq_hire_agreements_active_machine", table_name="hire_agreements")
    op.drop_table("hire_agreements")
