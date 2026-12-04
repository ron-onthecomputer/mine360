"""Site chat (ADD-33) and account management grants (ADD-22).

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-04 14:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011"
down_revision: str | Sequence[str] | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CHAT_ROLES = ("boss", "project_manager", "supervisor", "employee", "storekeeper", "cashier")
GRANTS = (
    ("project_manager", "user.manage"),
    ("supervisor", "user.manage.crew"),
    *((role, "chat.use") for role in CHAT_ROLES),
)


def _grant(role: str, permission: str) -> None:
    op.execute(
        f"UPDATE site_settings SET role_permissions = jsonb_set(role_permissions, '{{{role}}}', "
        f"(role_permissions->'{role}') || '[\"{permission}\"]'::jsonb) "
        f"WHERE role_permissions ? '{role}' AND NOT (role_permissions->'{role}' ? '{permission}')"
    )


def _revoke(role: str, permission: str) -> None:
    op.execute(
        f"UPDATE site_settings SET role_permissions = jsonb_set(role_permissions, '{{{role}}}', "
        f"(role_permissions->'{role}') - '{permission}') WHERE role_permissions ? '{role}'"
    )


def upgrade() -> None:
    op.create_table(
        "chat_messages",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("tenant_id", sa.String(length=64), nullable=False),
        sa.Column("site_id", sa.String(length=64), nullable=False),
        sa.Column("author_id", sa.String(length=64), nullable=False),
        sa.Column("author_name", sa.Text(), nullable=False),
        sa.Column("author_role", sa.String(length=32), nullable=False),
        sa.Column("author_job", sa.Text(), nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["author_id"], ["users.id"], name=op.f("fk_chat_messages_author_id_users")),
        sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_chat_messages_site_id_sites")),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], name=op.f("fk_chat_messages_tenant_id_tenants")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_chat_messages")),
    )
    op.create_index(op.f("ix_chat_messages_tenant_id"), "chat_messages", ["tenant_id"], unique=False)
    op.create_index("ix_chat_messages_site_sent", "chat_messages", ["site_id", "sent_at"], unique=False)
    op.create_table(
        "chat_acks",
        sa.Column("message_id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("user_name", sa.Text(), nullable=False),
        sa.Column("user_role", sa.String(length=32), nullable=False),
        sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["message_id"], ["chat_messages.id"], name=op.f("fk_chat_acks_message_id_chat_messages"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_chat_acks_user_id_users")),
        sa.PrimaryKeyConstraint("message_id", "user_id", name=op.f("pk_chat_acks")),
    )
    for role, permission in GRANTS:
        _grant(role, permission)


def downgrade() -> None:
    for role, permission in GRANTS:
        _revoke(role, permission)
    op.drop_table("chat_acks")
    op.drop_index("ix_chat_messages_site_sent", table_name="chat_messages")
    op.drop_index(op.f("ix_chat_messages_tenant_id"), table_name="chat_messages")
    op.drop_table("chat_messages")
