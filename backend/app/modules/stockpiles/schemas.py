"""Wire models mirroring packages/schemas/src/stockpiles.ts (CONTRACT-PROPOSAL, CQ-69)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.types import UtcDateTime
from app.modules.estimates.schemas import EstimateValue

Grade = Literal["high", "low"]
NonNegative = Annotated[float, Field(ge=0)]


class StockpileOut(BaseModel):
    id: str
    name: str
    grade: Grade
    active: bool
    created_by_name: str
    created_at: UtcDateTime


class CreateStockpileRequest(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    grade: Grade


class TripCountOut(BaseModel):
    id: str
    client_id: str
    pile_id: str
    kind: Literal["trip", "undo"]
    reverses_id: str | None = None
    tapped_at: UtcDateTime
    recorded_at: UtcDateTime
    counted_by_name: str
    undone: bool


class CreateTripCountRequest(BaseModel):
    client_id: Annotated[str, Field(min_length=1, max_length=64)]
    pile_id: str
    kind: Literal["trip", "undo"]
    reverses_client_id: str | None = None
    tapped_at: UtcDateTime


class TipperLoad(BaseModel):
    code: str
    designed_capacity_t: Annotated[float, Field(gt=0)] | None


class CarryCapacity(BaseModel):
    avg_t: Annotated[float, Field(gt=0)] | None
    tippers: list[TipperLoad]
    assumptions: list[str]


class StockpileDay(BaseModel):
    pile: StockpileOut
    trips: Annotated[int, Field(ge=0)]
    last_trip_at: UtcDateTime | None
    estimated_t: EstimateValue
    measured_t: EstimateValue
    fed_t: NonNegative | None


class StockpileTotals(BaseModel):
    trips: Annotated[int, Field(ge=0)]
    estimated_t: EstimateValue
    measured_t: EstimateValue


class StockpileSummary(BaseModel):
    date: dt.date
    carry_capacity: CarryCapacity
    piles: list[StockpileDay]
    totals: StockpileTotals


class PileGrade(BaseModel):
    id: str
    name: str
    grade: Grade


class WashPlantRunOut(BaseModel):
    id: str
    date: dt.date
    source_pile: PileGrade
    tonnes_fed: NonNegative | None
    hours_run: NonNegative | None
    gold_g: NonNegative | None
    missing_reason: str | None = None
    note: str | None = None
    recorded_by_name: str
    recorded_at: UtcDateTime


class CreateWashPlantRunRequest(BaseModel):
    date: dt.date
    source_pile_id: str
    tonnes_fed: NonNegative | None = None
    hours_run: Annotated[float, Field(ge=0, le=24)] | None = None
    gold_g: NonNegative | None = None
    missing_reason: str | None = None
    note: str | None = None


class TopFuel(BaseModel):
    equipment_code: str
    litres: NonNegative


class ActualTonnesPerLitre(BaseModel):
    """ADD-53: stockpile tonnes (the trip estimate) ÷ fuel issued that day."""

    stockpile_t: EstimateValue
    fuel_issued_l: NonNegative
    actual_t_per_l: NonNegative | None
    below_baseline: bool
    top_fuel: list[TopFuel]
