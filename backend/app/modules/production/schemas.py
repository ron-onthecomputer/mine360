"""Wire models mirroring packages/schemas/src/production.ts."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.money import Money
from app.core.types import UtcDateTime

MaterialStage = Literal["excavated", "loaded_to_tipper", "stockpiled", "plant_fed", "processed", "gold_recovered"]
MaterialUnit = Literal["t", "m3", "g"]
NonNegative = Annotated[float, Field(ge=0)]


class MaterialRecordOut(BaseModel):
    id: str
    stage: MaterialStage
    quantity: NonNegative
    unit: MaterialUnit
    method: str
    from_section: str | None = None
    to_section: str | None = None
    linked_from_id: str | None = None
    confirmed_by_name: str
    occurred_at: UtcDateTime
    reporting_period: str
    # CQ-69 (ADD-45, ADD-47)
    pile: PileRef | None = None
    wash_run_id: str | None = None


class PileRef(BaseModel):
    id: str
    name: str


class CreateMaterialRecordRequest(BaseModel):
    stage: MaterialStage
    quantity: NonNegative
    unit: MaterialUnit
    method: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    from_section: str | None = None
    to_section: str | None = None
    linked_from_id: str | None = None
    occurred_at: UtcDateTime
    reporting_period: Annotated[str, Field(min_length=1)]
    # CQ-69 (ADD-45): required for stockpiled and plant_fed.
    pile_id: str | None = None


class FunnelStage(BaseModel):
    stage: MaterialStage
    quantity: NonNegative | None
    unit: MaterialUnit


class ProductionFunnel(BaseModel):
    """CONTRACT-PROPOSAL: one entry per stage; null when nothing was recorded (INV-10, INV-16)."""

    from_: UtcDateTime = Field(alias="from", serialization_alias="from")
    to: UtcDateTime
    stages: list[FunnelStage]

    model_config = {"populate_by_name": True}


class CostPerTonne(BaseModel):
    """CONTRACT-PROPOSAL (INV-19): measured processed tonnes of the same period."""

    from_: UtcDateTime = Field(alias="from", serialization_alias="from")
    to: UtcDateTime
    total_cost: Money
    processed_t: NonNegative | None
    cost_per_tonne: Money | None
    included_costs: list[str]

    model_config = {"populate_by_name": True}
