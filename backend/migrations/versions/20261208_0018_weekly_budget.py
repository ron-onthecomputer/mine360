"""Weekly budget plans and cash against the budget (ADD-38, ADD-39, CQ-67).

New tables budget_plans and budget_lines. A cash request gains its budget category, the budget line
it counts against and the check made when it was requested. Permissions: the Site manager plans the
budget (budget.plan) and no longer approves cash (cash over the budget is the Boss's, cash.approve);
the Boss approves budget lines (budget.approve). Each site's saved role permissions (CQ-43) follow.

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-08 15:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0018"
down_revision: str | Sequence[str] | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CATEGORIES = ("fuel", "food", "parts", "ppe", "transport", "other")


def _in(column: str, values: Sequence[str]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _update_permissions(change: dict[str, tuple[set[str], set[str]]]) -> None:
    """{role: (add, remove)} on every site's saved role permissions that list the role."""
    bind = op.get_bind()
    for site_id, saved in bind.execute(sa.text("SELECT site_id, role_permissions FROM site_settings")).all():
        permissions: dict[str, list[str]] = dict(saved or {})
        touched = False
        for role, (add, remove) in change.items():
            if role in permissions:
                permissions[role] = sorted((set(permissions[role]) | add) - remove)
                touched = True
        if touched:
            bind.execute(
                sa.text("UPDATE site_settings SET role_permissions = CAST(:p AS jsonb) WHERE site_id = :s"),
                {"p": json.dumps(permissions), "s": site_id},
            )


def upgrade() -> None:
    op.create_table(
        "budget_plans",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id", name=op.f("fk_budget_plans_tenant_id_tenants")), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id", name=op.f("fk_budget_plans_site_id_sites")), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("ends_on", sa.Date(), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_by_id", sa.String(64), nullable=False),
        sa.Column("created_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("ends_on >= starts_on", name=op.f("ck_budget_plans_dates_in_order")),
        sa.CheckConstraint(_in("currency", ("USD", "ZWG")), name=op.f("ck_budget_plans_currency")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_budget_plans")),
    )
    op.create_index(op.f("ix_budget_plans_tenant_id"), "budget_plans", ["tenant_id"])
    op.create_index("ix_budget_plans_site_dates", "budget_plans", ["site_id", "starts_on", "ends_on"])
    op.create_table(
        "budget_lines",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("plan_id", sa.String(64), sa.ForeignKey("budget_plans.id", name=op.f("fk_budget_lines_plan_id_budget_plans")), nullable=False),
        sa.Column("category", sa.String(16), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("proposed_by_id", sa.String(64), nullable=False),
        sa.Column("proposed_by_name", sa.Text(), nullable=False),
        sa.Column("proposed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_by_id", sa.String(64), nullable=True),
        sa.Column("decided_by_name", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.CheckConstraint(_in("category", CATEGORIES), name=op.f("ck_budget_lines_budget_category")),
        sa.CheckConstraint(_in("state", ("pending", "approved", "rejected")), name=op.f("ck_budget_lines_budget_line_state")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_budget_lines")),
    )
    op.create_index(op.f("ix_budget_lines_plan_id"), "budget_lines", ["plan_id"])

    op.add_column("cash_requests", sa.Column("category", sa.String(16), nullable=True))
    op.add_column("cash_requests", sa.Column("budget_line_id", sa.String(64), nullable=True))
    op.add_column("cash_requests", sa.Column("budget_check", postgresql.JSONB(), nullable=True))
    op.create_foreign_key(
        op.f("fk_cash_requests_budget_line_id_budget_lines"), "cash_requests", "budget_lines", ["budget_line_id"], ["id"]
    )
    op.create_index(op.f("ix_cash_requests_budget_line_id"), "cash_requests", ["budget_line_id"])

    _update_permissions(
        {"site_manager": ({"budget.plan"}, {"cash.approve"}), "boss": ({"budget.approve"}, set())}
    )


def downgrade() -> None:
    _update_permissions(
        {"site_manager": ({"cash.approve"}, {"budget.plan"}), "boss": (set(), {"budget.approve"})}
    )
    op.drop_index(op.f("ix_cash_requests_budget_line_id"), table_name="cash_requests")
    op.drop_constraint(op.f("fk_cash_requests_budget_line_id_budget_lines"), "cash_requests", type_="foreignkey")
    op.drop_column("cash_requests", "budget_check")
    op.drop_column("cash_requests", "budget_line_id")
    op.drop_column("cash_requests", "category")
    op.drop_index(op.f("ix_budget_lines_plan_id"), table_name="budget_lines")
    op.drop_table("budget_lines")
    op.drop_index("ix_budget_plans_site_dates", table_name="budget_plans")
    op.drop_index(op.f("ix_budget_plans_tenant_id"), table_name="budget_plans")
    op.drop_table("budget_plans")
