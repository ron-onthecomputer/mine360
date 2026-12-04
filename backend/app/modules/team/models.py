"""Site chat tables (ADD-33). Messages and acknowledgements are append-only."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class ChatMessage(Base):
    __tablename__ = "chat_messages"
    __table_args__ = (Index("ix_chat_messages_site_sent", "site_id", "sent_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    author_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    # Kept as sent, so the history reads the same if the person later changes job or role.
    author_name: Mapped[str] = mapped_column(Text)
    author_role: Mapped[str] = mapped_column(String(32))
    author_job: Mapped[str | None] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ChatAck(Base):
    __tablename__ = "chat_acks"

    message_id: Mapped[str] = mapped_column(ForeignKey("chat_messages.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    user_name: Mapped[str] = mapped_column(Text)
    user_role: Mapped[str] = mapped_column(String(32))
    acknowledged_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
