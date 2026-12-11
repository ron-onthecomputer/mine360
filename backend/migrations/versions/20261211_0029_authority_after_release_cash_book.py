"""Approval limits, changes after release and the site cash book (additions.md §L, phases 11-13).

CQ-81: refused attempts to split one purchase (cash_split_attempts); pay runs keep the approvals of
their current version (two executives above the limit).
CQ-82: changes after release and closure proposals on the request (JSONB lists); what suppliers owe
(supplier_obligations).
CQ-83: the site cash book (opening balance and head-office transfers); pay records who paid and the
funding source; a "salaries" budget line paid by pay runs. The cashier gets pay.pay.

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-11 08:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0029"
down_revision: str | Sequence[str] | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GRANTS = {"cashier": {"pay.pay"}}
OLD_CATEGORIES = ("fuel", "food", "parts", "ppe", "transport", "other")
NEW_CATEGORIES = (*OLD_CATEGORIES, "salaries")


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
        "cash_split_attempts",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("user_name", sa.Text(), nullable=False),
        sa.Column("attempted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("category", sa.String(16), nullable=False),
        sa.Column("supplier", sa.Text(), nullable=True),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("open_request_id", sa.String(64), sa.ForeignKey("cash_requests.id"), nullable=False),
    )
    op.create_index("ix_cash_split_attempts_tenant_id", "cash_split_attempts", ["tenant_id"])
    op.create_index("ix_cash_split_attempts_user_at", "cash_split_attempts", ["site_id", "user_id", "attempted_at"])

    op.add_column("cash_requests", sa.Column("amendments", postgresql.JSONB(), nullable=True))
    op.add_column("cash_requests", sa.Column("closures", postgresql.JSONB(), nullable=True))
    op.create_table(
        "supplier_obligations",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("cash_request_id", sa.String(64), sa.ForeignKey("cash_requests.id"), nullable=False),
        sa.Column("supplier", sa.Text(), nullable=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("line_index", sa.Integer(), nullable=True),
        sa.Column("quantity", sa.Float(), nullable=True),
        sa.Column("amount", sa.Numeric(12, 2), nullable=True),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("raised_by_id", sa.String(64), nullable=False),
        sa.Column("raised_by_name", sa.Text(), nullable=False),
        sa.Column("raised_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("settlement", sa.String(16), nullable=True),
        sa.Column("settled_by_name", sa.Text(), nullable=True),
        sa.Column("settled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("settlement_note", sa.Text(), nullable=True),
        sa.Column("settlement_reference", sa.Text(), nullable=True),
        sa.Column("into_site_cash", sa.Boolean(), nullable=False, server_default="false"),
        sa.CheckConstraint("kind IN ('replacement', 'refund', 'credit')", name="ck_supplier_obligations_kind"),
        sa.CheckConstraint("status IN ('open', 'settled', 'waived')", name="ck_supplier_obligations_status"),
        sa.CheckConstraint(
            "settlement IS NULL OR settlement IN ('replaced', 'refunded', 'credited', 'waived')",
            name="ck_supplier_obligations_settlement",
        ),
        sa.CheckConstraint("amount IS NULL OR amount > 0", name="ck_supplier_obligations_amount_positive"),
        sa.CheckConstraint("quantity IS NULL OR quantity > 0", name="ck_supplier_obligations_quantity_positive"),
    )
    op.create_index("ix_supplier_obligations_tenant_id", "supplier_obligations", ["tenant_id"])
    op.create_index("ix_supplier_obligations_cash_request_id", "supplier_obligations", ["cash_request_id"])

    op.add_column("pay_runs", sa.Column("approvals", postgresql.JSONB(), nullable=False, server_default="[]"))
    op.add_column(
        "pay_payments", sa.Column("funding_source", sa.String(16), nullable=False, server_default="head_office")
    )
    op.add_column("pay_payments", sa.Column("paid_by_name", sa.Text(), nullable=False, server_default=""))
    op.execute("UPDATE pay_payments SET paid_by_name = recorded_by_name WHERE paid_by_name = ''")
    op.create_check_constraint(op.f("ck_pay_payments_funding_source"), "pay_payments", "funding_source IN ('site_cash', 'head_office')"
    )
    # Approved runs keep their approval as the first entry of the list.
    op.execute(
        "UPDATE pay_runs SET approvals = jsonb_build_array(jsonb_build_object('by_id', approved_by_id, "
        "'by_name', approved_by_name, 'at', to_char(approved_at AT TIME ZONE 'UTC', "
        "'YYYY-MM-DD\"T\"HH24:MI:SS\"+00:00\"'), 'version', version)) WHERE approved_at IS NOT NULL"
    )

    op.drop_constraint(op.f("ck_budget_lines_budget_category"), "budget_lines", type_="check")
    op.create_check_constraint(op.f("ck_budget_lines_budget_category"), "budget_lines", _in("category", NEW_CATEGORIES))

    op.create_table(
        "cash_book_entries",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reference", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("recorded_by_id", sa.String(64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('opening', 'transfer_in', 'transfer_out')", name="ck_cash_book_entries_kind"),
        sa.CheckConstraint("amount > 0", name="ck_cash_book_entries_amount_positive"),
        sa.CheckConstraint("currency IN ('USD', 'ZWG')", name="ck_cash_book_entries_currency"),
    )
    op.create_index("ix_cash_book_entries_tenant_id", "cash_book_entries", ["tenant_id"])
    op.create_index(
        "uq_cash_book_entries_opening",
        "cash_book_entries",
        ["site_id", "currency"],
        unique=True,
        postgresql_where=sa.text("kind = 'opening'"),
    )
    _update_permissions(add=True)


def downgrade() -> None:
    _update_permissions(add=False)
    op.drop_index("uq_cash_book_entries_opening", table_name="cash_book_entries")
    op.drop_index("ix_cash_book_entries_tenant_id", table_name="cash_book_entries")
    op.drop_table("cash_book_entries")
    op.execute("DELETE FROM budget_lines WHERE category = 'salaries'")
    op.drop_constraint(op.f("ck_budget_lines_budget_category"), "budget_lines", type_="check")
    op.create_check_constraint(op.f("ck_budget_lines_budget_category"), "budget_lines", _in("category", OLD_CATEGORIES))
    op.drop_constraint(op.f("ck_pay_payments_funding_source"), "pay_payments", type_="check")
    op.drop_column("pay_payments", "paid_by_name")
    op.drop_column("pay_payments", "funding_source")
    op.drop_column("pay_runs", "approvals")
    op.drop_index("ix_supplier_obligations_cash_request_id", table_name="supplier_obligations")
    op.drop_index("ix_supplier_obligations_tenant_id", table_name="supplier_obligations")
    op.drop_table("supplier_obligations")
    op.drop_column("cash_requests", "closures")
    op.drop_column("cash_requests", "amendments")
    op.drop_index("ix_cash_split_attempts_user_at", table_name="cash_split_attempts")
    op.drop_index("ix_cash_split_attempts_tenant_id", table_name="cash_split_attempts")
    op.drop_table("cash_split_attempts")
