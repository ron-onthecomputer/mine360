"""Wash plant shift targets and the clean production record (additions.md Phase 4, CQ-74).

ADD-69: the plant's figures per site (null = not configured), one target per shift with the
limiting factor as it stood. ADD-70: gold recovery and cleaning linked to wash plant runs, with
weighings verified by a different person and a handover to a different person (DB CHECKs).

Revision ID: 0024
Revises: 0023
Create Date: 2026-12-10 18:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0024"
down_revision: str | Sequence[str] | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "wash_plant_settings",
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("throughput_tph", sa.Float(), nullable=True),
        sa.Column("loading_capacity_tph", sa.Float(), nullable=True),
        sa.Column("planned_stoppage_h", sa.Float(), nullable=True),
        sa.Column("recovery_pct", sa.Float(), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("updated_by_name", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_wash_plant_settings_tenant_id", "wash_plant_settings", ["tenant_id"])
    op.create_table(
        "wash_plant_targets",
        sa.Column("shift_id", sa.String(64), sa.ForeignKey("shifts.id"), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("pile_id", sa.String(64), sa.ForeignKey("stockpiles.id"), nullable=False),
        sa.Column("planned_feed_t", sa.Float(), nullable=False),
        sa.Column("planned_processed_t", sa.Float(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("limiting_factor", sa.String(24), nullable=True),
        sa.CheckConstraint(
            "limiting_factor IN ('stockpile', 'throughput', 'loading_capacity')",
            name="ck_wash_plant_targets_wash_plant_limit_factor",
        ),
        sa.Column("max_processable_t", sa.Float(), nullable=True),
        sa.Column("set_by_id", sa.String(64), nullable=False),
        sa.Column("set_by_name", sa.Text(), nullable=False),
        sa.Column("set_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("planned_processed_t <= planned_feed_t", name="ck_wash_plant_targets_processed_within_feed"),
    )
    op.create_index("ix_wash_plant_targets_tenant_id", "wash_plant_targets", ["tenant_id"])
    op.create_index("ix_wash_plant_targets_date", "wash_plant_targets", ["date"])
    op.create_table(
        "clean_production",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id"), nullable=False),
        sa.Column("planned_date", sa.Date(), nullable=False),
        sa.Column("planned_start_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("people", postgresql.JSONB(), nullable=False),
        sa.Column("run_ids", postgresql.JSONB(), nullable=False),
        sa.Column("source_material", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("interruptions", sa.Text(), nullable=True),
        sa.Column("explanation", sa.Text(), nullable=True),
        sa.Column("released_by_id", sa.String(64), nullable=True),
        sa.Column("released_by_name", sa.Text(), nullable=True),
        sa.Column("received_by_id", sa.String(64), nullable=True),
        sa.Column("received_by_name", sa.Text(), nullable=True),
        sa.Column("handed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("destination", sa.Text(), nullable=True),
        sa.Column("planned_by_id", sa.String(64), nullable=False),
        sa.Column("planned_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        # ADD-70: whoever releases the gold never also receives it.
        sa.CheckConstraint(
            "received_by_id IS NULL OR received_by_id <> released_by_id", name="ck_clean_production_handover_two_people"
        ),
    )
    op.create_index("ix_clean_production_tenant_id", "clean_production", ["tenant_id"])
    op.create_index("ix_clean_production_planned_date", "clean_production", ["planned_date"])
    op.create_table(
        "clean_weighings",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("clean_production_id", sa.String(64), sa.ForeignKey("clean_production.id"), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.CheckConstraint(
            "kind IN ('concentrate', 'gold_recovered', 'cleaned_gold')", name="ck_clean_weighings_clean_weighing_kind"
        ),
        sa.Column("quantity", sa.Float(), nullable=False),
        sa.Column("unit", sa.String(4), nullable=False),
        sa.Column("method", sa.Text(), nullable=False),
        sa.Column("place", sa.Text(), nullable=True),
        sa.Column("evidence", sa.Text(), nullable=True),
        sa.Column("weighed_by_id", sa.String(64), nullable=False),
        sa.Column("weighed_by_name", sa.Text(), nullable=False),
        sa.Column("weighed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("verified_by_id", sa.String(64), nullable=True),
        sa.Column("verified_by_name", sa.Text(), nullable=True),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        # ADD-70: the one who verifies is never the one who weighed.
        sa.CheckConstraint(
            "verified_by_id IS NULL OR verified_by_id <> weighed_by_id", name="ck_clean_weighings_verify_two_people"
        ),
        sa.CheckConstraint("quantity >= 0", name="ck_clean_weighings_quantity_not_negative"),
    )
    op.create_index("ix_clean_weighings_clean_production_id", "clean_weighings", ["clean_production_id"])


def downgrade() -> None:
    op.drop_table("clean_weighings")
    op.drop_table("clean_production")
    op.drop_table("wash_plant_targets")
    op.drop_table("wash_plant_settings")
