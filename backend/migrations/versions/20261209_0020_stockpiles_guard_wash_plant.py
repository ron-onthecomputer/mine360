"""Stockpiles, the gate guard, the wash plant and the material stages (Phase 5, CQ-69).

New role "guard" (ADD-49); tables stockpiles (ADD-46), trip_counts (ADD-49) and wash_plant_runs
(ADD-47). Material stages (ADD-45): "delivered" becomes "stockpiled" and "loaded_to_tipper" is added;
a material record keeps its pile and wash plant entry. equipment.designed_capacity_t is a tipper's
designed load (ADD-50).

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-09 15:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | Sequence[str] | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_ROLES = ("boss", "site_manager", "employee", "storekeeper", "cashier", "platform_admin")
NEW_ROLES = ("boss", "site_manager", "employee", "storekeeper", "cashier", "guard", "platform_admin")
OLD_STAGES = ("excavated", "delivered", "plant_fed", "processed", "gold_recovered")
NEW_STAGES = ("excavated", "loaded_to_tipper", "stockpiled", "plant_fed", "processed", "gold_recovered")


def _in(column: str, values: Sequence[str]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _fk(table: str, column: str, target: str) -> sa.ForeignKey:
    return sa.ForeignKey(f"{target}.id", name=op.f(f"fk_{table}_{column}_{target}"))


def upgrade() -> None:
    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.create_check_constraint(op.f("ck_users_role"), "users", _in("role", NEW_ROLES))

    op.create_table(
        "stockpiles",
        sa.Column("id", sa.String(64), nullable=False),
        sa.Column("tenant_id", sa.String(64), _fk("stockpiles", "tenant_id", "tenants"), nullable=False),
        sa.Column("site_id", sa.String(64), _fk("stockpiles", "site_id", "sites"), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("grade", sa.String(8), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_by_id", sa.String(64), nullable=False),
        sa.Column("created_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(_in("grade", ("high", "low")), name=op.f("ck_stockpiles_stockpile_grade")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_stockpiles")),
    )
    op.create_index(op.f("ix_stockpiles_tenant_id"), "stockpiles", ["tenant_id"])

    op.create_table(
        "trip_counts",
        sa.Column("id", sa.String(64), nullable=False),
        sa.Column("tenant_id", sa.String(64), _fk("trip_counts", "tenant_id", "tenants"), nullable=False),
        sa.Column("site_id", sa.String(64), _fk("trip_counts", "site_id", "sites"), nullable=False),
        sa.Column("client_id", sa.String(64), nullable=False),
        sa.Column("pile_id", sa.String(64), _fk("trip_counts", "pile_id", "stockpiles"), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("reverses_id", sa.String(64), _fk("trip_counts", "reverses_id", "trip_counts"), nullable=True),
        sa.Column("tapped_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("counted_by_id", sa.String(64), nullable=False),
        sa.Column("counted_by_name", sa.Text(), nullable=False),
        sa.CheckConstraint(_in("kind", ("trip", "undo")), name=op.f("ck_trip_counts_trip_count_kind")),
        sa.CheckConstraint("kind = 'trip' OR reverses_id IS NOT NULL", name=op.f("ck_trip_counts_undo_reverses")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trip_counts")),
        sa.UniqueConstraint("client_id", name=op.f("uq_trip_counts_client_id")),
        sa.UniqueConstraint("reverses_id", name=op.f("uq_trip_counts_reverses_id")),
    )
    op.create_index(op.f("ix_trip_counts_tenant_id"), "trip_counts", ["tenant_id"])
    op.create_index("ix_trip_counts_site_tapped", "trip_counts", ["site_id", "tapped_at"])

    op.create_table(
        "wash_plant_runs",
        sa.Column("id", sa.String(64), nullable=False),
        sa.Column("tenant_id", sa.String(64), _fk("wash_plant_runs", "tenant_id", "tenants"), nullable=False),
        sa.Column("site_id", sa.String(64), _fk("wash_plant_runs", "site_id", "sites"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("source_pile_id", sa.String(64), _fk("wash_plant_runs", "source_pile_id", "stockpiles"), nullable=False),
        sa.Column("tonnes_fed", sa.Float(), nullable=True),
        sa.Column("hours_run", sa.Float(), nullable=True),
        sa.Column("gold_g", sa.Float(), nullable=True),
        sa.Column("missing_reason", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("recorded_by_id", sa.String(64), nullable=False),
        sa.Column("recorded_by_name", sa.Text(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(tonnes_fed IS NOT NULL AND hours_run IS NOT NULL AND gold_g IS NOT NULL) OR missing_reason IS NOT NULL",
            name=op.f("ck_wash_plant_runs_missing_has_reason"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_wash_plant_runs")),
    )
    op.create_index(op.f("ix_wash_plant_runs_tenant_id"), "wash_plant_runs", ["tenant_id"])

    # ADD-45: the stages. "delivered" became "stockpiled".
    op.drop_constraint(op.f("ck_material_records_material_stage"), "material_records", type_="check")
    op.alter_column("material_records", "stage", existing_type=sa.String(16), type_=sa.String(24))
    op.execute("UPDATE material_records SET stage = 'stockpiled' WHERE stage = 'delivered'")
    op.create_check_constraint(op.f("ck_material_records_material_stage"), "material_records", _in("stage", NEW_STAGES))
    op.add_column("material_records", sa.Column("pile_id", sa.String(64), nullable=True))
    op.add_column("material_records", sa.Column("pile_name", sa.Text(), nullable=True))
    op.add_column("material_records", sa.Column("wash_run_id", sa.String(64), nullable=True))
    op.create_foreign_key(
        op.f("fk_material_records_pile_id_stockpiles"), "material_records", "stockpiles", ["pile_id"], ["id"]
    )
    op.create_foreign_key(
        op.f("fk_material_records_wash_run_id_wash_plant_runs"),
        "material_records",
        "wash_plant_runs",
        ["wash_run_id"],
        ["id"],
    )

    op.add_column("equipment", sa.Column("designed_capacity_t", sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column("equipment", "designed_capacity_t")
    op.drop_constraint(op.f("fk_material_records_wash_run_id_wash_plant_runs"), "material_records", type_="foreignkey")
    op.drop_constraint(op.f("fk_material_records_pile_id_stockpiles"), "material_records", type_="foreignkey")
    op.drop_column("material_records", "wash_run_id")
    op.drop_column("material_records", "pile_name")
    op.drop_column("material_records", "pile_id")
    op.drop_constraint(op.f("ck_material_records_material_stage"), "material_records", type_="check")
    # "Loaded to tippers" has no place in the old chain; stockpiled goes back to delivered.
    op.execute("DELETE FROM material_records WHERE stage = 'loaded_to_tipper'")
    op.execute("UPDATE material_records SET stage = 'delivered' WHERE stage = 'stockpiled'")
    op.alter_column("material_records", "stage", existing_type=sa.String(24), type_=sa.String(16))
    op.create_check_constraint(op.f("ck_material_records_material_stage"), "material_records", _in("stage", OLD_STAGES))
    op.drop_index(op.f("ix_wash_plant_runs_tenant_id"), table_name="wash_plant_runs")
    op.drop_table("wash_plant_runs")
    op.drop_index("ix_trip_counts_site_tapped", table_name="trip_counts")
    op.drop_index(op.f("ix_trip_counts_tenant_id"), table_name="trip_counts")
    op.drop_table("trip_counts")
    op.drop_index(op.f("ix_stockpiles_tenant_id"), table_name="stockpiles")
    op.drop_table("stockpiles")
    op.execute("UPDATE users SET role = 'employee' WHERE role = 'guard'")
    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.create_check_constraint(op.f("ck_users_role"), "users", _in("role", OLD_ROLES))
