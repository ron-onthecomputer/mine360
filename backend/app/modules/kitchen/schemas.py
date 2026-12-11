"""Wire models mirroring packages/schemas/src/kitchen.ts (CONTRACT-PROPOSAL, CQ-77)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.core.money import Currency, DecimalString, Money
from app.core.types import UtcDateTime

Meal = Literal["breakfast", "lunch", "supper", "other"]
MovementKind = Literal["receipt", "issue", "count"]
Count = Annotated[int, Field(ge=0)]


class ItemRef(BaseModel):
    id: str
    name: str
    unit: str


class KitchenItemOut(BaseModel):
    id: str
    name: str
    unit: str
    unit_price: Money | None
    balance: float
    last_movement_at: UtcDateTime | None


class CreateKitchenItemRequest(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    unit: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16)]
    currency: Currency | None = None
    unit_price: DecimalString | None = None


class KitchenMovementOut(BaseModel):
    id: str
    item: ItemRef
    kind: MovementKind
    quantity: Annotated[float, Field(ge=0)]
    date: dt.date
    note: str | None
    meal_plan_id: str | None
    recorded_by_name: str
    recorded_at: UtcDateTime


class CreateKitchenMovementRequest(BaseModel):
    item_id: str
    kind: MovementKind
    quantity: Annotated[float, Field(ge=0, le=100000)]
    date: dt.date
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None


class KitchenHeadcount(BaseModel):
    crew: Count
    visitors: Count
    contractors: Count
    total: Count
    basis: list[str]


class KitchenIngredient(BaseModel):
    item: ItemRef
    quantity: Annotated[float, Field(gt=0)]
    available: float
    short: Annotated[float, Field(ge=0)]
    cost: Money | None


class IngredientUse(BaseModel):
    item_id: str
    quantity: Annotated[float, Field(ge=0)]


class KitchenActuals(BaseModel):
    served: Count
    leftover_portions: Count
    waste_kg: Annotated[float, Field(ge=0)]
    reason: str | None
    # additions.md §L (CQ-85): what the cook used of each ingredient (null: as issued).
    ingredients_used: list[IngredientUse] | None = None
    recorded_by_name: str
    recorded_at: UtcDateTime


class KitchenMealPlanOut(BaseModel):
    id: str
    date: dt.date
    meal: Meal
    meal_label: str | None
    headcount: KitchenHeadcount
    planned_portions: Count
    menu: str
    cook_name: str
    ingredients: list[KitchenIngredient]
    estimated_cost: Money | None
    unpriced: list[str]
    shortages: list[str]
    status: Literal["planned", "issued", "received", "served"]
    issued_by_name: str | None
    issued_at: UtcDateTime | None
    # additions.md §L (CQ-85): the kitchen's receipt of the issued ingredients.
    received_by_name: str | None
    received_at: UtcDateTime | None
    receipt_note: str | None
    actuals: KitchenActuals | None
    unusual_waste: bool
    planned_by_name: str
    created_at: UtcDateTime


class KitchenDay(BaseModel):
    date: dt.date
    crew_expected: Count
    crew_basis: list[str]
    plans: list[KitchenMealPlanOut]


class IngredientIn(BaseModel):
    item_id: str
    quantity: Annotated[float, Field(gt=0, le=100000)]


class CreateKitchenMealPlanRequest(BaseModel):
    date: dt.date
    meal: Meal
    meal_label: Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)] | None = None
    visitors: Annotated[int, Field(ge=0, le=500)]
    contractors: Annotated[int, Field(ge=0, le=500)]
    planned_portions: Annotated[int, Field(ge=0, le=2000)]
    menu: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    cook_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    ingredients: Annotated[list[IngredientIn], Field(min_length=1)]


class RecordKitchenActualsRequest(BaseModel):
    served: Annotated[int, Field(ge=0, le=2000)]
    leftover_portions: Annotated[int, Field(ge=0, le=2000)]
    waste_kg: Annotated[float, Field(ge=0, le=1000)]
    reason: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None
    ingredients_used: list[IngredientUse] | None = None


class ConfirmKitchenReceiptRequest(BaseModel):
    """additions.md §L (CQ-85): the cook confirms the issued ingredients reached the kitchen."""

    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None
