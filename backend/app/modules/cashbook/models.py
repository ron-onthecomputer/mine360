"""Site cash book (additions.md §L, CQ-83): the cash the site holds.

Only what is not recorded elsewhere is stored here: the opening balance per currency and transfers
in from (or back to) head office. Releases, returned balances, cashier pay and refunds handed to the
cashier are read from their own records, so nothing is counted twice. Append-only.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Numeric, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class CashBookEntry(Base):
    __tablename__ = "cash_book_entries"
    __table_args__ = (
        CheckConstraint("kind IN ('opening', 'transfer_in', 'transfer_out')", name="kind"),
        CheckConstraint("amount > 0", name="amount_positive"),
        CheckConstraint("currency IN ('USD', 'ZWG')", name="currency"),
        # One opening balance per site and currency.
        Index(
            "uq_cash_book_entries_opening",
            "site_id",
            "currency",
            unique=True,
            postgresql_where=text("kind = 'opening'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id"), index=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    kind: Mapped[str] = mapped_column(String(16))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    reference: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    recorded_by_id: Mapped[str] = mapped_column(String(64))
    recorded_by_name: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
