"""Enable the PostgreSQL extensions the schema relies on.

- btree_gist: the deployment booking exclusion constraint (INV-06, Phase 5)
- pgcrypto:   gen_random_uuid() and digests
- citext:     case-insensitive emails for sign-in

All three are "trusted" extensions (PostgreSQL 13+), so the database owner can create them
without superuser rights.

Revision ID: 0001
Revises:
Create Date: 2026-11-28
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0001"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

EXTENSIONS = ("btree_gist", "pgcrypto", "citext")


def upgrade() -> None:
    for name in EXTENSIONS:
        op.execute(f'CREATE EXTENSION IF NOT EXISTS "{name}"')


def downgrade() -> None:
    for name in reversed(EXTENSIONS):
        op.execute(f'DROP EXTENSION IF EXISTS "{name}"')
