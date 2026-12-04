"""Wire model mirroring packages/schemas/src/notifications.ts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

from app.core.types import UtcDateTime


class NotificationOut(BaseModel):
    id: str
    kind: str
    title: str
    body: str
    severity: Literal["info", "warning", "critical"]
    link: str | None = None
    created_at: UtcDateTime
    acked_at: UtcDateTime | None = None
