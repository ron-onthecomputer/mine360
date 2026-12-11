"""Cash approval authority (additions.md Phase 2, CQ-72).

ADD-60…63, 62a: a cash request gains its supplier, items and charges, a version and its approval
assessment; cash events gain the version they apply to and what a revision changed; ZWG rates get
their own table. Existing requests become version 1 and are assessed by the service when next read
or approved (an existing waiting request counts as needing one executive until then).

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-10 12:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0022"
down_revision: str | Sequence[str] | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("cash_requests", sa.Column("supplier", sa.Text(), nullable=True))
    op.add_column("cash_requests", sa.Column("lines", postgresql.JSONB(), nullable=True))
    op.add_column("cash_requests", sa.Column("charges", postgresql.JSONB(), nullable=True))
    op.add_column("cash_requests", sa.Column("version", sa.Integer(), nullable=False, server_default="1"))
    op.add_column("cash_requests", sa.Column("approval", postgresql.JSONB(), nullable=True))
    op.add_column("cash_events", sa.Column("version", sa.Integer(), nullable=True))
    op.add_column("cash_events", sa.Column("changes", postgresql.JSONB(), nullable=True))
    op.create_table(
        "exchange_rates",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("rate_date", sa.Date(), nullable=False),
        sa.Column("zwg_per_usd", sa.Numeric(14, 6), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("recorded_by_id", sa.String(64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("zwg_per_usd > 0", name="ck_exchange_rates_positive"),
    )
    op.create_index("ix_exchange_rates_tenant_id", "exchange_rates", ["tenant_id"])
    op.create_index("ix_exchange_rates_site_date", "exchange_rates", ["site_id", "rate_date"])


def downgrade() -> None:
    op.drop_index("ix_exchange_rates_site_date", table_name="exchange_rates")
    op.drop_index("ix_exchange_rates_tenant_id", table_name="exchange_rates")
    op.drop_table("exchange_rates")
    op.drop_column("cash_events", "changes")
    op.drop_column("cash_events", "version")
    op.drop_column("cash_requests", "approval")
    op.drop_column("cash_requests", "version")
    op.drop_column("cash_requests", "charges")
    op.drop_column("cash_requests", "lines")
    op.drop_column("cash_requests", "supplier")
