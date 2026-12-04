"""Wire models mirroring packages/schemas/src/corrections.ts."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.types import UtcDateTime

# JSON scalars only: times (ISO strings), numbers, text, flags.
CorrectionValue = str | float | bool | None
Decision = Literal["pending", "accepted", "rejected"]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class CorrectionOut(BaseModel):
    id: str
    target_type: str
    target_id: str
    target_label: str | None = None
    field: str
    old_value: CorrectionValue
    new_value: CorrectionValue
    reason: str
    requested_by_name: str
    requested_at: UtcDateTime
    decision: Decision
    decided_by_name: str | None = None
    decision_note: str | None = None
    # CQ-51: true when the caller asked for it (they can never decide it, INV-21).
    requested_by_me: bool | None = None


class CreateCorrectionRequest(BaseModel):
    """CONTRACT-PROPOSAL: old_value is read by the server from the record."""

    target_type: Annotated[str, Field(min_length=1)]
    target_id: Annotated[str, Field(min_length=1)]
    field: Annotated[str, Field(min_length=1)]
    new_value: CorrectionValue
    reason: Text


class CorrectionDecisionRequest(BaseModel):
    decision: Literal["accepted", "rejected"]
    note: Text
