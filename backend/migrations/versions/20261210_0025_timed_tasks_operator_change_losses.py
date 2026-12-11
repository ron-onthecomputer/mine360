"""Timed assignments, operator change and loss tracking (additions.md Phase 5, CQ-75).

ADD-75: a crew task may have a place, a machine and a start and finish (both or neither).
ADD-76: a deployment event "operator_changed" keeps the original operator and the handover time.
ADD-77: a problem report keeps its recorded cause, owner and fix (problem_reports.loss).

Revision ID: 0025
Revises: 0024
Create Date: 2026-12-10 20:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0025"
down_revision: str | Sequence[str] | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_KINDS = ("released", "departed", "work_started", "paused", "resumed", "fuel_added", "finished", "returned", "cancelled")
NEW_KINDS = ("released", "operator_changed", *OLD_KINDS[1:])


def _in(column: str, values: Sequence[str]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def upgrade() -> None:
    op.add_column("crew_tasks", sa.Column("location", sa.Text(), nullable=True))
    op.add_column("crew_tasks", sa.Column("equipment_id", sa.String(64), nullable=True))
    op.add_column("crew_tasks", sa.Column("equipment_code", sa.Text(), nullable=True))
    op.add_column("crew_tasks", sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("crew_tasks", sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True))
    op.create_foreign_key(
        op.f("fk_crew_tasks_equipment_id_equipment"), "crew_tasks", "equipment", ["equipment_id"], ["id"]
    )
    op.create_check_constraint(
        op.f("ck_crew_tasks_both_times_or_neither"), "crew_tasks", "(starts_at IS NULL) = (ends_at IS NULL)"
    )
    op.create_check_constraint(op.f("ck_crew_tasks_ends_after_start"), "crew_tasks", "ends_at IS NULL OR ends_at > starts_at")

    op.drop_constraint(op.f("ck_deployment_events_deployment_event_kind"), "deployment_events", type_="check")
    op.create_check_constraint(
        op.f("ck_deployment_events_deployment_event_kind"), "deployment_events", _in("kind", NEW_KINDS)
    )

    op.add_column("problem_reports", sa.Column("loss", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("problem_reports", "loss")
    op.execute("DELETE FROM deployment_events WHERE kind = 'operator_changed'")
    op.drop_constraint(op.f("ck_deployment_events_deployment_event_kind"), "deployment_events", type_="check")
    op.create_check_constraint(
        op.f("ck_deployment_events_deployment_event_kind"), "deployment_events", _in("kind", OLD_KINDS)
    )
    op.drop_constraint(op.f("ck_crew_tasks_ends_after_start"), "crew_tasks", type_="check")
    op.drop_constraint(op.f("ck_crew_tasks_both_times_or_neither"), "crew_tasks", type_="check")
    op.drop_constraint(op.f("fk_crew_tasks_equipment_id_equipment"), "crew_tasks", type_="foreignkey")
    for column in ("ends_at", "starts_at", "equipment_code", "equipment_id", "location"):
        op.drop_column("crew_tasks", column)
