"""Direct purchases, deliveries and receipt (additions.md Phase 3, CQ-73).

ADD-64: a cash request is a cash release (default, every existing request) or a direct purchase paid
to the supplier with a payment reference. ADD-65: goods delivered on site and the Site manager's check
are separate records by different people (cash_deliveries). The new permissions delivery.record
(Site manager, cashier) and delivery.receive (Site manager) are added to each site's saved roles.

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-10 15:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0023"
down_revision: str | Sequence[str] | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GRANTS = {"site_manager": {"delivery.record", "delivery.receive"}, "cashier": {"delivery.record"}}


def _update_permissions(add: bool) -> None:
    """Add (or remove) the delivery permissions on every site's saved role permissions."""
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
    op.add_column(
        "cash_requests", sa.Column("fulfilment", sa.String(16), nullable=False, server_default="cash_release")
    )
    op.add_column("cash_requests", sa.Column("payment_reference", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_cash_requests_fulfilment", "cash_requests", "fulfilment IN ('cash_release', 'direct_purchase')"
    )
    op.create_table(
        "cash_deliveries",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("cash_request_id", sa.String(64), sa.ForeignKey("cash_requests.id"), nullable=False),
        sa.Column("delivered_by_id", sa.String(64), nullable=False),
        sa.Column("delivered_by_name", sa.Text(), nullable=False),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("lines", postgresql.JSONB(), nullable=False),
        sa.Column("received_by_id", sa.String(64), nullable=True),
        sa.Column("received_by_name", sa.Text(), nullable=True),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("received_note", sa.Text(), nullable=True),
        sa.Column("received_lines", postgresql.JSONB(), nullable=True),
        # ADD-65: the person who recorded the delivery never confirms receiving it.
        sa.CheckConstraint(
            "received_by_id IS NULL OR received_by_id <> delivered_by_id", name="ck_cash_deliveries_two_people"
        ),
    )
    op.create_index("ix_cash_deliveries_cash_request_id", "cash_deliveries", ["cash_request_id"])
    _update_permissions(add=True)


def downgrade() -> None:
    _update_permissions(add=False)
    op.drop_index("ix_cash_deliveries_cash_request_id", table_name="cash_deliveries")
    op.drop_table("cash_deliveries")
    op.drop_constraint("ck_cash_requests_fulfilment", "cash_requests", type_="check")
    op.drop_column("cash_requests", "payment_reference")
    op.drop_column("cash_requests", "fulfilment")
