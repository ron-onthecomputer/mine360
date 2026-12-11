"""Pay terms, pay runs and weather (additions.md Phases 8 and 9, CQ-78, CQ-79).

ADD-73/74: pay terms per employee from a date; pay runs with their base-pay snapshot, append-only
adjustments and payments; the approver is never the preparer (DB CHECK). New permissions pay.manage
(Site manager) and pay.approve (boss) are added to each site's saved role permissions.
ADD-79: the forecast point per site and the Site manager's weather assessments.

Revision ID: 0028
Revises: 0027
Create Date: 2026-12-10 23:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0028"
down_revision: str | Sequence[str] | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GRANTS = {"site_manager": {"pay.manage"}, "boss": {"pay.approve"}}


def _update_permissions(add: bool) -> None:
    bind = op.get_bind()
    for site_id, saved in bind.execute(sa.text("SELECT site_id, role_permissions FROM site_settings")).all():
        permissions: dict[str, list[str]] = dict(saved or {})
        changed = False
        for role, perms in GRANTS.items():
            if role not in permissions:
                continue
            current = set(permissions[role])
            permissions[role] = sorted(current | perms if add else current - perms)
            changed = True
        if changed:
            bind.execute(
                sa.text("UPDATE site_settings SET role_permissions = CAST(:p AS jsonb) WHERE site_id = :s"),
                {"p": json.dumps(permissions), "s": site_id},
            )


def upgrade() -> None:
    op.create_table(
        "pay_terms",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("employee_id", sa.String(64), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("employee_name", sa.Text(), nullable=False),
        sa.Column("basis", sa.String(8), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("rate", sa.Numeric(12, 2), nullable=False),
        sa.Column("output_unit", sa.String(16), nullable=True),
        sa.Column("effective_from", sa.Date(), nullable=False),
        sa.Column("effective_to", sa.Date(), nullable=True),
        sa.Column("set_by_name", sa.Text(), nullable=False),
        sa.Column("set_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("basis IN ('hourly', 'daily', 'monthly', 'output')", name="ck_pay_terms_basis"),
        sa.CheckConstraint("rate > 0", name="ck_pay_terms_rate_positive"),
    )
    op.create_index("ix_pay_terms_tenant_id", "pay_terms", ["tenant_id"])
    op.create_index("ix_pay_terms_employee_id", "pay_terms", ["employee_id"])
    op.create_table(
        "pay_runs",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("period_from", sa.Date(), nullable=False),
        sa.Column("period_to", sa.Date(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("prepared_by_id", sa.String(64), nullable=False),
        sa.Column("prepared_by_name", sa.Text(), nullable=False),
        sa.Column("prepared_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("approved_by_id", sa.String(64), nullable=True),
        sa.Column("approved_by_name", sa.Text(), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("history", postgresql.JSONB(), nullable=False),
        # INV-21: whoever prepared the pay run never approves it.
        sa.CheckConstraint(
            "approved_by_id IS NULL OR approved_by_id <> prepared_by_id", name="ck_pay_runs_approver_not_preparer"
        ),
        sa.CheckConstraint("period_to >= period_from", name="ck_pay_runs_period_order"),
    )
    op.create_index("ix_pay_runs_tenant_id", "pay_runs", ["tenant_id"])
    op.create_table(
        "pay_adjustments",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("run_id", sa.String(64), sa.ForeignKey("pay_runs.id"), nullable=False),
        sa.Column("employee_id", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('overtime', 'allowance', 'advance', 'deduction')", name="ck_pay_adjustments_kind"),
        sa.CheckConstraint("amount > 0", name="ck_pay_adjustments_amount_positive"),
    )
    op.create_index("ix_pay_adjustments_run_id", "pay_adjustments", ["run_id"])
    op.create_table(
        "pay_payments",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("run_id", sa.String(64), sa.ForeignKey("pay_runs.id"), nullable=False),
        sa.Column("employee_id", sa.String(64), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("reference", sa.Text(), nullable=False),
        sa.Column("method", sa.String(16), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("method IN ('cash', 'bank_transfer', 'mobile_money')", name="ck_pay_payments_method"),
        sa.CheckConstraint("amount > 0", name="ck_pay_payments_amount_positive"),
    )
    op.create_index("ix_pay_payments_run_id", "pay_payments", ["run_id"])
    op.create_table(
        "site_locations",
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lon", sa.Float(), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("confirmed_by_name", sa.Text(), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("source IN ('base_camp', 'confirmed')", name="ck_site_locations_source"),
    )
    op.create_index("ix_site_locations_tenant_id", "site_locations", ["tenant_id"])
    op.create_table(
        "weather_assessments",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("shift_id", sa.String(64), sa.ForeignKey("shifts.id"), nullable=True),
        sa.Column("assessment", sa.String(16), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("decision", sa.Text(), nullable=True),
        sa.Column("recorded_by_id", sa.String(64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "assessment IN ('suitable', 'caution', 'not_suitable')", name="ck_weather_assessments_assessment"
        ),
        sa.CheckConstraint(
            "assessment = 'suitable' OR note IS NOT NULL", name="ck_weather_assessments_concern_has_note"
        ),
    )
    op.create_index("ix_weather_assessments_tenant_id", "weather_assessments", ["tenant_id"])
    op.create_index("ix_weather_assessments_date", "weather_assessments", ["date"])
    _update_permissions(add=True)


def downgrade() -> None:
    _update_permissions(add=False)
    op.drop_table("weather_assessments")
    op.drop_table("site_locations")
    op.drop_table("pay_payments")
    op.drop_table("pay_adjustments")
    op.drop_table("pay_runs")
    op.drop_table("pay_terms")
