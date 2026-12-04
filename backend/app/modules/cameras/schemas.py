"""Wire models mirroring packages/schemas/src/cameras.ts."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.core.types import UtcDateTime

CameraHealth = Literal["ok", "stale", "offline", "uncalibrated"]
ObservationStatus = Literal["accepted", "needs_review", "rejected"]


class CameraOut(BaseModel):
    id: str
    name: str
    purpose: Literal["base_exit", "scoop_count"]
    assigned_equipment_code: str | None = None
    health: CameraHealth
    last_frame_at: UtcDateTime | None = None
    # INV-25: true for the MVP's simulated feed; the UI labels it "Simulated – pilot pending".
    simulated: bool


class CvObservationOut(BaseModel):
    id: str
    camera_id: str
    kind: Literal["departure", "return", "scoop_cycle", "unknown_motion"]
    observed_at: UtcDateTime
    equipment_code: str | None = None
    confidence: Annotated[float, Field(ge=0, le=1)]
    status: ObservationStatus
    cycle_duration_s: Annotated[float, Field(ge=0)] | None = None
    late: bool
    simulated: bool


class ReviewObservationRequest(BaseModel):
    """CONTRACT-PROPOSAL: the resulting status."""

    decision: Literal["accepted", "rejected"]
    equipment_id: str | None = None
