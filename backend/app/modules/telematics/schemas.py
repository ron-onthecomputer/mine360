"""Mirrors packages/schemas/src/telematics.ts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.core.types import UtcDateTime

VehicleState = Literal["off", "idle", "travelling", "working", "paused", "stale"]


class LivePosition(BaseModel):
    type: Literal["position"] = "position"
    equipment_id: str
    code: str
    category: str
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    heading_deg: float = Field(ge=0, le=360)
    speed_kmh: float = Field(ge=0)
    state: VehicleState
    operator_name: str | None = None
    state_since: UtcDateTime
    ts: UtcDateTime


class PositionsSnapshotMessage(BaseModel):
    type: Literal["snapshot"] = "snapshot"
    items: list[LivePosition]


class TrackPoint(BaseModel):
    lat: float
    lon: float
    ts: UtcDateTime
