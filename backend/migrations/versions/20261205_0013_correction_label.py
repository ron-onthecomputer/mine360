"""Corrections show what the record is in words (ADD-09, CQ-51).

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-05 08:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | Sequence[str] | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("corrections", sa.Column("target_label", sa.Text(), nullable=True))
    # Existing deployment-event corrections get their label from the record.
    op.execute(
        """
        UPDATE corrections c SET target_label = d.primary_equipment_code || ' · ' || initcap(replace(e.kind, '_', ' '))
        FROM deployment_events e JOIN deployments d ON d.id = e.deployment_id
        WHERE c.target_type = 'deployment_event' AND c.target_id = e.id AND c.target_label IS NULL
        """
    )
    op.execute(
        """
        UPDATE corrections c SET target_label = d.primary_equipment_code || ' deployment'
        FROM deployments d WHERE c.target_type = 'deployment' AND c.target_id = d.id AND c.target_label IS NULL
        """
    )


def downgrade() -> None:
    op.drop_column("corrections", "target_label")
