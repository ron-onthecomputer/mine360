"""Pydantic field types that enforce the wire format (backend/CLAUDE.md §4)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, PlainSerializer

from app.core.clock import ensure_utc, to_iso_utc

# ISO 8601 UTC with a trailing Z on the way out; any explicit offset accepted on the way in.
UtcDateTime = Annotated[datetime, AfterValidator(ensure_utc), PlainSerializer(to_iso_utc, return_type=str)]
