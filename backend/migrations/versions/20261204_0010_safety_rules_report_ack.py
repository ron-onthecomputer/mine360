"""Site safety rules with acknowledgements (ADD-12) and "seen by" on problem reports (ADD-14).

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-04 10:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0010"
down_revision: str | Sequence[str] | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "safety_rules",
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("rules", postgresql.JSONB(), nullable=False),
        sa.Column("updated_by_name", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_safety_rules_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_safety_rules_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("site_id", name=op.f("pk_safety_rules")),
    )
    op.create_table(
        "safety_rule_acks",
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_safety_rule_acks_user_id_users")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_safety_rule_acks_site_id_sites")),
        sa.PrimaryKeyConstraint("user_id", "site_id", "version", name=op.f("pk_safety_rule_acks")),
    )
    op.add_column("problem_reports", sa.Column("acknowledged_by_name", sa.Text(), nullable=True))
    op.add_column("problem_reports", sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("problem_reports", "acknowledged_at")
    op.drop_column("problem_reports", "acknowledged_by_name")
    op.drop_table("safety_rule_acks")
    op.drop_table("safety_rules")
