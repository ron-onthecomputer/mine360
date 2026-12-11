"""Fuel prices, the cook and hire overtime (additions.md §L, phases 14-16).

CQ-84: each diesel delivery's price from its quotation or invoice (verified by a second person, a DB
CHECK); fuel beyond the plan carries its USD value and approvals (fuel_requests.money_check).
CQ-85: the cook role; the kitchen confirms receipt of what the stores issued. The storekeeper gets
kitchen.stores; the cashier gets fuel.view (to verify diesel prices).
CQ-86: structured overtime terms per hire agreement, from a date.

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-11 12:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0030"
down_revision: str | Sequence[str] | None = "0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_ROLES = ("boss", "site_manager", "employee", "storekeeper", "cashier", "guard", "platform_admin")
NEW_ROLES = ("boss", "site_manager", "employee", "storekeeper", "cashier", "guard", "cook", "platform_admin")
# The cashier also sees Fuel, to verify diesel prices against their documents.
GRANTS = {"storekeeper": {"kitchen.stores"}, "cashier": {"fuel.view"}}


def _in(column: str, values: Sequence[str]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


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
        "fuel_prices",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("movement_id", sa.String(64), sa.ForeignKey("fuel_movements.id"), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("supplier", sa.Text(), nullable=False),
        sa.Column("reference", sa.Text(), nullable=False),
        sa.Column("document_date", sa.Date(), nullable=False),
        sa.Column("usd_per_l", sa.Numeric(10, 4), nullable=False),
        sa.Column("recorded_by_id", sa.String(64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("verified_by_id", sa.String(64), nullable=True),
        sa.Column("verified_by_name", sa.Text(), nullable=True),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("kind IN ('quotation', 'invoice')", name="ck_fuel_prices_kind"),
        sa.CheckConstraint("usd_per_l > 0", name="ck_fuel_prices_price_positive"),
        sa.CheckConstraint(
            "verified_by_id IS NULL OR verified_by_id <> recorded_by_id", name="ck_fuel_prices_verifier_not_recorder"
        ),
    )
    op.create_index("ix_fuel_prices_tenant_id", "fuel_prices", ["tenant_id"])
    op.create_index("ix_fuel_prices_movement_id", "fuel_prices", ["movement_id"])
    op.add_column("fuel_requests", sa.Column("money_check", postgresql.JSONB(), nullable=True))

    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.create_check_constraint(op.f("ck_users_role"), "users", _in("role", NEW_ROLES))
    op.add_column("kitchen_meal_plans", sa.Column("received_by_name", sa.Text(), nullable=True))
    op.add_column("kitchen_meal_plans", sa.Column("received_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("kitchen_meal_plans", sa.Column("receipt_note", sa.Text(), nullable=True))
    # Meals already served were received by whoever recorded them.
    op.execute(
        "UPDATE kitchen_meal_plans SET received_by_name = actuals->>'recorded_by_name', received_at = issued_at "
        "WHERE actuals IS NOT NULL AND issued_at IS NOT NULL"
    )

    op.create_table(
        "hire_overtime_terms",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("agreement_id", sa.String(64), sa.ForeignKey("hire_agreements.id"), nullable=False),
        sa.Column("effective_from", sa.Date(), nullable=False),
        sa.Column("included_hours_per_day", sa.Float(), nullable=False),
        sa.Column("hours_basis", sa.String(16), nullable=False),
        sa.Column("overtime_rate", sa.Numeric(12, 2), nullable=True),
        sa.Column("multiplier", sa.Float(), nullable=True),
        sa.Column("rounding", sa.String(16), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("hours_basis IN ('working', 'chargeable')", name="ck_hire_overtime_terms_hours_basis"),
        sa.CheckConstraint(
            "rounding IN ('none', 'quarter_hour', 'half_hour', 'hour')", name="ck_hire_overtime_terms_rounding"
        ),
        sa.CheckConstraint(
            "included_hours_per_day > 0 AND included_hours_per_day <= 24", name="ck_hire_overtime_terms_included_hours"
        ),
        sa.CheckConstraint(
            "(overtime_rate IS NOT NULL AND multiplier IS NULL) OR (overtime_rate IS NULL AND multiplier IS NOT NULL)",
            name="ck_hire_overtime_terms_rate_or_multiplier",
        ),
        sa.CheckConstraint("overtime_rate IS NULL OR overtime_rate > 0", name="ck_hire_overtime_terms_rate_positive"),
        sa.CheckConstraint("multiplier IS NULL OR multiplier > 0", name="ck_hire_overtime_terms_multiplier_positive"),
    )
    op.create_index("ix_hire_overtime_terms_agreement_id", "hire_overtime_terms", ["agreement_id"])
    _update_permissions(add=True)


def downgrade() -> None:
    _update_permissions(add=False)
    op.drop_index("ix_hire_overtime_terms_agreement_id", table_name="hire_overtime_terms")
    op.drop_table("hire_overtime_terms")
    op.drop_column("kitchen_meal_plans", "receipt_note")
    op.drop_column("kitchen_meal_plans", "received_at")
    op.drop_column("kitchen_meal_plans", "received_by_name")
    op.execute("UPDATE users SET role = 'employee' WHERE role = 'cook'")
    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.create_check_constraint(op.f("ck_users_role"), "users", _in("role", OLD_ROLES))
    op.drop_column("fuel_requests", "money_check")
    op.drop_index("ix_fuel_prices_movement_id", table_name="fuel_prices")
    op.drop_index("ix_fuel_prices_tenant_id", table_name="fuel_prices")
    op.drop_table("fuel_prices")
