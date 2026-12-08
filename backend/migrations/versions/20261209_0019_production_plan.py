"""Production plan: ore grading, the daily production and fuel plan, task plans (Phase 4, CQ-68).

New tables ore_gradings (ADD-43), daily_plans (ADD-44, ADD-51) and deployment_task_plans (ADD-48).
fuel_requests.plan_check and fuel_movements.beyond_plan record fuel against the day's plan (ADD-58);
site_settings.baseline_t_per_l is the site's base tonnes per litre (E6). Fuel beyond the plan is the
Boss's: the Boss gains fuel.request.decide and the Site manager loses it (each site's saved role
permissions follow).

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-09 09:00:00+00:00
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0019"
down_revision: str | Sequence[str] | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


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
        "ore_gradings",
        sa.Column("id", sa.String(64), nullable=False),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id", name=op.f("fk_ore_gradings_tenant_id_tenants")), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id", name=op.f("fk_ore_gradings_site_id_sites")), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("work_area_id", sa.String(64), sa.ForeignKey("geofences.id", name=op.f("fk_ore_gradings_work_area_id_geofences")), nullable=False),
        sa.Column("work_area_name", sa.Text(), nullable=False),
        sa.Column("sand_pct", sa.Float(), nullable=False),
        sa.Column("grade_g_per_t", sa.Float(), nullable=False),
        sa.Column("label", sa.String(8), nullable=False),
        sa.Column("geologist_name", sa.Text(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("entered_by_id", sa.String(64), nullable=False),
        sa.Column("entered_by_name", sa.Text(), nullable=False),
        sa.Column("entered_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("sand_pct >= 0 AND sand_pct <= 100", name=op.f("ck_ore_gradings_sand_pct_range")),
        sa.CheckConstraint("grade_g_per_t >= 0", name=op.f("ck_ore_gradings_grade_not_negative")),
        sa.CheckConstraint("label IN ('high', 'low')", name=op.f("ck_ore_gradings_ore_grade_label")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ore_gradings")),
    )
    op.create_index(op.f("ix_ore_gradings_tenant_id"), "ore_gradings", ["tenant_id"])
    op.create_index("ix_ore_gradings_site_date_area", "ore_gradings", ["site_id", "date", "work_area_id"])

    op.create_table(
        "daily_plans",
        sa.Column("id", sa.String(64), nullable=False),
        sa.Column("tenant_id", sa.String(64), sa.ForeignKey("tenants.id", name=op.f("fk_daily_plans_tenant_id_tenants")), nullable=False),
        sa.Column("site_id", sa.String(64), sa.ForeignKey("sites.id", name=op.f("fk_daily_plans_site_id_sites")), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("fuel_lines", postgresql.JSONB(), nullable=False),
        sa.Column("area_lines", postgresql.JSONB(), nullable=False),
        sa.Column("set_by_id", sa.String(64), nullable=False),
        sa.Column("set_by_name", sa.Text(), nullable=False),
        sa.Column("set_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_daily_plans")),
        sa.UniqueConstraint("site_id", "date", name=op.f("uq_daily_plans_site_id")),
    )
    op.create_index(op.f("ix_daily_plans_tenant_id"), "daily_plans", ["tenant_id"])

    op.create_table(
        "deployment_task_plans",
        sa.Column("deployment_id", sa.String(64), sa.ForeignKey("deployments.id", name=op.f("fk_deployment_task_plans_deployment_id_deployments")), nullable=False),
        sa.Column("tasks", postgresql.JSONB(), nullable=False),
        sa.Column("set_by_id", sa.String(64), nullable=False),
        sa.Column("set_by_name", sa.Text(), nullable=False),
        sa.Column("set_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("deployment_id", name=op.f("pk_deployment_task_plans")),
    )

    op.add_column("fuel_requests", sa.Column("plan_check", postgresql.JSONB(), nullable=True))
    op.add_column("fuel_movements", sa.Column("beyond_plan", sa.Boolean(), server_default=sa.false(), nullable=False))
    op.add_column("site_settings", sa.Column("baseline_t_per_l", sa.Float(), nullable=True))

    _update_permissions({"site_manager": (set(), {"fuel.request.decide"}), "boss": ({"fuel.request.decide"}, set())})


def downgrade() -> None:
    _update_permissions({"site_manager": ({"fuel.request.decide"}, set()), "boss": (set(), {"fuel.request.decide"})})
    op.drop_column("site_settings", "baseline_t_per_l")
    op.drop_column("fuel_movements", "beyond_plan")
    op.drop_column("fuel_requests", "plan_check")
    op.drop_table("deployment_task_plans")
    op.drop_index(op.f("ix_daily_plans_tenant_id"), table_name="daily_plans")
    op.drop_table("daily_plans")
    op.drop_index("ix_ore_gradings_site_date_area", table_name="ore_gradings")
    op.drop_index(op.f("ix_ore_gradings_tenant_id"), table_name="ore_gradings")
    op.drop_table("ore_gradings")
