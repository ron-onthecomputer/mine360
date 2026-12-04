"""Fuel issue estimates and machine fuel type (ADD-26/27), invoices (ADD-28), costs and gold sales (ADD-29/30).

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-05 12:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: str | Sequence[str] | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GRANTS = (("project_manager", "cost.record"), ("project_manager", "income.record"))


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
    op.add_column("receipts", sa.Column("kind", sa.String(length=16), server_default="receipt", nullable=False))
    op.add_column("equipment", sa.Column("fuel_type", sa.String(length=16), server_default="diesel", nullable=False))
    op.add_column("fuel_movements", sa.Column("level_after_l", sa.Float(), nullable=True))
    op.create_table(
        "cost_entries",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("category", sa.String(length=16), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("equipment_id", sa.String(length=64), nullable=True),
        sa.Column("equipment_code", sa.String(length=32), nullable=True),
        sa.Column("supplier", sa.Text(), nullable=True),
        sa.Column("rate_basis", sa.String(length=8), nullable=True),
        sa.Column("quantity", sa.Float(), nullable=True),
        sa.Column("invoice_ref", sa.Text(), nullable=True),
        sa.Column("cash_request_id", sa.String(length=64), nullable=True),
        sa.Column("recorded_by_id", sa.String(length=64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "category IN ('hire', 'running', 'fuel', 'wages', 'other')", name=op.f("ck_cost_entries_cost_category")
        ),
        sa.ForeignKeyConstraint(
            ["cash_request_id"], ["cash_requests.id"], name=op.f("fk_cost_entries_cash_request_id_cash_requests")
        ),
        sa.ForeignKeyConstraint(["equipment_id"], ["equipment.id"], name=op.f("fk_cost_entries_equipment_id_equipment")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_cost_entries_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_cost_entries_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_cost_entries")),
    )
    op.create_index(op.f("ix_cost_entries_tenant_id"), "cost_entries", ["tenant_id"], unique=False)
    op.create_index("ix_cost_entries_site_date", "cost_entries", ["site_id", "date"], unique=False)
    op.create_table(
        "gold_sales",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("grams", sa.Float(), nullable=False),
        sa.Column("price_per_g", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("buyer", sa.Text(), nullable=True),
        sa.Column("reference", sa.Text(), nullable=True),
        sa.Column("recorded_by_id", sa.String(length=64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_gold_sales_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_gold_sales_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_gold_sales")),
    )
    op.create_index(op.f("ix_gold_sales_tenant_id"), "gold_sales", ["tenant_id"], unique=False)
    op.create_index("ix_gold_sales_site_date", "gold_sales", ["site_id", "date"], unique=False)
    for role, permission in GRANTS:
        _grant(role, permission)


def downgrade() -> None:
    for role, permission in GRANTS:
        _revoke(role, permission)
    op.drop_index("ix_gold_sales_site_date", table_name="gold_sales")
    op.drop_index(op.f("ix_gold_sales_tenant_id"), table_name="gold_sales")
    op.drop_table("gold_sales")
    op.drop_index("ix_cost_entries_site_date", table_name="cost_entries")
    op.drop_index(op.f("ix_cost_entries_tenant_id"), table_name="cost_entries")
    op.drop_table("cost_entries")
    op.drop_column("fuel_movements", "level_after_l")
    op.drop_column("equipment", "fuel_type")
    op.drop_column("receipts", "kind")
