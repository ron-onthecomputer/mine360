"""Wire models mirroring packages/schemas/src/equipment.ts."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.types import UtcDateTime

NonNegative = Annotated[float, Field(ge=0)]
Positive = Annotated[float, Field(gt=0)]
Percent = Annotated[float, Field(ge=0, le=100)]


class EquipmentOut(BaseModel):
    id: str
    code: str
    category: str
    make_model: str | None = None
    tank_capacity_l: NonNegative
    status: str
    version: int
    # CQ-52: the section the machine is based in (supervisors see their own machines).
    section_id: str | None = None
    # CQ-60 (ADD-27): diesel or petrol.
    fuel_type: Literal["diesel", "petrol"] | None = None
    # CQ-69 (ADD-50): a tipper's designed carry capacity when full (t).
    designed_capacity_t: Annotated[float, Field(gt=0)] | None = None


EquipmentCategory = Literal[
    "excavator", "loader", "tipper", "dozer", "grader", "water_bowser", "generator", "pump", "wash_plant", "other"
]  # fmt: skip
EquipmentCode = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=2, max_length=16, pattern=r"^[A-Za-z0-9][A-Za-z0-9 -]*$")
]


class CreateEquipmentRequest(BaseModel):
    """CQ-52 (ADD-23): register a new machine. A supervisor's machine starts in their section."""

    code: EquipmentCode
    category: EquipmentCategory
    make_model: str | None = None
    tank_capacity_l: Annotated[float, Field(gt=0)]
    section_id: str | None = None
    fuel_type: Literal["diesel", "petrol"] = "diesel"
    # CQ-69 (ADD-50): required for a tipper.
    designed_capacity_t: Annotated[float, Field(gt=0, le=100)] | None = None


class SetCarryCapacityRequest(BaseModel):
    """CQ-69 (ADD-50): an existing tipper's designed carry capacity."""

    designed_capacity_t: Annotated[float, Field(gt=0, le=100)]


class OperatingProfileOut(BaseModel):
    id: str
    equipment_id: str
    valid_from: UtcDateTime
    tank_capacity_l: NonNegative
    bucket_size_m3: NonNegative | None = None
    typical_fill_pct: Percent | None = None
    travel_fuel_l_per_km: NonNegative
    travel_speed_kmh: Positive
    working_fuel_l_per_h: NonNegative
    idle_fuel_l_per_h: NonNegative
    normal_cycle_s: Positive | None = None
    min_reserve_l: NonNegative
    material_density_t_per_m3: Positive | None = None
    figures_source: str
    checked_by_name: str
    created_at: UtcDateTime


class CreateOperatingProfileRequest(BaseModel):
    """CONTRACT-PROPOSAL: OperatingProfile minus server-set fields."""

    valid_from: UtcDateTime
    tank_capacity_l: NonNegative
    bucket_size_m3: NonNegative | None = None
    typical_fill_pct: Percent | None = None
    travel_fuel_l_per_km: NonNegative
    travel_speed_kmh: Positive
    working_fuel_l_per_h: NonNegative
    idle_fuel_l_per_h: NonNegative
    normal_cycle_s: Positive | None = None
    min_reserve_l: NonNegative
    material_density_t_per_m3: Positive | None = None
    figures_source: str
