"""EstimateValue and DeploymentEstimates, mirroring packages/schemas/src/deployments.ts (INV-11)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

EstimateKind = Literal["expected", "camera_estimate", "gps_estimate", "count_estimate", "forecast", "measured"]


class EstimateValue(BaseModel):
    kind: EstimateKind
    value: float | None
    unit: str
    assumptions: list[str]
    available: bool
    # CONTRACT-PROPOSAL: true when the figure comes from the simulated camera feed (INV-25).
    simulated: bool | None = None


class FuelEstimates(BaseModel):
    travel_l: EstimateValue
    working_l: EstimateValue
    idle_l: EstimateValue
    total_l: EstimateValue
    remaining_after_return_l: EstimateValue
    low_fuel_threshold_l: EstimateValue


class OutputEstimates(BaseModel):
    expected_t: EstimateValue
    camera_estimate_t: EstimateValue
    gps_estimate: EstimateValue | None = None
    forecast_t: EstimateValue
    measured_t: EstimateValue


class Scoops(BaseModel):
    expected: int | None
    accepted: int | None


class DeploymentEstimates(BaseModel):
    """Server-computed figures, shown side by side and never merged (INV-11)."""

    fuel: FuelEstimates
    output: OutputEstimates
    scoops: Scoops
