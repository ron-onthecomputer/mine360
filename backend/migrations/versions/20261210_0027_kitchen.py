"""The kitchen plan and kitchen stores (additions.md Phase 7, CQ-77).

ADD-72: kitchen items and an append-only ledger (receipts, issues, counts). ADD-71: meal plans per
date and meal (one each, except "other"). The new permission kitchen.manage is added to the Site
manager's saved permissions on every site.

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-10 22:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0027"
down_revision: str | Sequence[str] | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GRANTS = {"site_manager": {"kitchen.manage"}}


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
        "kitchen_items",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("unit", sa.String(16), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("unit_price", sa.Numeric(12, 2), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_kitchen_items_tenant_id", "kitchen_items", ["tenant_id"])
    op.create_table(
        "kitchen_movements",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("item_id", sa.String(64), sa.ForeignKey("kitchen_items.id"), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("quantity", sa.Float(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("meal_plan_id", sa.String(64), nullable=True),
        sa.Column("recorded_by_id", sa.String(64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('receipt', 'issue', 'count')", name="ck_kitchen_movements_kind"),
        sa.CheckConstraint("quantity >= 0", name="ck_kitchen_movements_quantity_not_negative"),
    )
    op.create_index("ix_kitchen_movements_item_id", "kitchen_movements", ["item_id"])
    op.create_table(
        "kitchen_meal_plans",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("meal", sa.String(16), nullable=False),
        sa.Column("meal_label", sa.Text(), nullable=True),
        sa.Column("visitors", sa.Integer(), nullable=False),
        sa.Column("contractors", sa.Integer(), nullable=False),
        sa.Column("planned_portions", sa.Integer(), nullable=False),
        sa.Column("menu", sa.Text(), nullable=False),
        sa.Column("cook_name", sa.Text(), nullable=False),
        sa.Column("ingredients", postgresql.JSONB(), nullable=False),
        sa.Column("issued_by_name", sa.Text(), nullable=True),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("actuals", postgresql.JSONB(), nullable=True),
        sa.Column("planned_by_id", sa.String(64), nullable=False),
        sa.Column("planned_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("meal IN ('breakfast', 'lunch', 'supper', 'other')", name="ck_kitchen_meal_plans_meal"),
    )
    op.create_index("ix_kitchen_meal_plans_tenant_id", "kitchen_meal_plans", ["tenant_id"])
    op.create_index("ix_kitchen_meal_plans_date", "kitchen_meal_plans", ["date"])
    op.create_index(
        "uq_kitchen_meal_plans_date_meal",
        "kitchen_meal_plans",
        ["site_id", "date", "meal"],
        unique=True,
        postgresql_where=sa.text("meal <> 'other'"),
    )
    _update_permissions(add=True)


def downgrade() -> None:
    _update_permissions(add=False)
    op.drop_index("uq_kitchen_meal_plans_date_meal", table_name="kitchen_meal_plans")
    op.drop_table("kitchen_meal_plans")
    op.drop_table("kitchen_movements")
    op.drop_table("kitchen_items")
