import { z } from "zod";
import { Currency, DecimalString, Id, IsoDate, IsoDateTime, Money, PageParams } from "./common";

/* ------------------------------------------------------------------------------------------ */
/* Kitchen plan (ADD-71) and kitchen stores (ADD-72), additions.md Phase 7. CONTRACT-PROPOSAL (CQ-77) */
/* ------------------------------------------------------------------------------------------ */

/** A kitchen stock item. A null price is "Price not configured"; the balance comes from the ledger. */
export const KitchenItem = z.object({
  id: Id,
  name: z.string(),
  unit: z.string(),
  unit_price: Money.nullable(),
  /** Receipts in, issues out, counts reset it (in ledger order). */
  balance: z.number(),
  last_movement_at: IsoDateTime.nullable(),
});
export type KitchenItem = z.infer<typeof KitchenItem>;

// CONTRACT-PROPOSAL (CQ-77): POST /kitchen/items (kitchen.manage)
export const CreateKitchenItemRequest = z.object({
  name: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(16),
  currency: Currency.optional(),
  unit_price: DecimalString.optional(),
});
export type CreateKitchenItemRequest = z.infer<typeof CreateKitchenItemRequest>;

export const KITCHEN_MOVEMENT_KINDS = ["receipt", "issue", "count"] as const;
export const KitchenMovementKind = z.enum(KITCHEN_MOVEMENT_KINDS);
export type KitchenMovementKind = z.infer<typeof KitchenMovementKind>;

/** ADD-72: one ledger line. A count records the balance found; it never edits earlier lines. */
export const KitchenMovement = z.object({
  id: Id,
  item: z.object({ id: Id, name: z.string(), unit: z.string() }),
  kind: KitchenMovementKind,
  quantity: z.number().nonnegative(),
  date: IsoDate,
  note: z.string().nullable(),
  /** The meal plan an issue was for. */
  meal_plan_id: Id.nullable(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type KitchenMovement = z.infer<typeof KitchenMovement>;

// CONTRACT-PROPOSAL (CQ-77): POST /kitchen/movements (kitchen.manage); GET /kitchen/movements?item_id=
export const CreateKitchenMovementRequest = z.object({
  item_id: Id,
  kind: KitchenMovementKind,
  quantity: z.number().nonnegative().max(100000),
  date: IsoDate,
  note: z.string().trim().max(300).optional(),
});
export type CreateKitchenMovementRequest = z.infer<typeof CreateKitchenMovementRequest>;

export const KitchenMovementListParams = PageParams.extend({ item_id: Id.optional() });
export type KitchenMovementListParams = z.infer<typeof KitchenMovementListParams>;

export const MEALS = ["breakfast", "lunch", "supper", "other"] as const;
export const Meal = z.enum(MEALS);
export type Meal = z.infer<typeof Meal>;

/**
 * ADD-71: who is expected to eat on a date: crew from attendance and the day's work schedule (each
 * person once however many tasks they have), plus authorised visitors and contractors.
 */
export const KitchenHeadcount = z.object({
  crew: z.number().int().nonnegative(),
  visitors: z.number().int().nonnegative(),
  contractors: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  basis: z.array(z.string()),
});
export type KitchenHeadcount = z.infer<typeof KitchenHeadcount>;

export const KitchenIngredient = z.object({
  item: z.object({ id: Id, name: z.string(), unit: z.string() }),
  quantity: z.number().positive(),
  /** Stock now (ledger balance). */
  available: z.number(),
  /** max(0, quantity − available) until the ingredients are issued. */
  short: z.number().nonnegative(),
  /** quantity × unit price; null when the item has no price. */
  cost: Money.nullable(),
});
export type KitchenIngredient = z.infer<typeof KitchenIngredient>;

export const IngredientUse = z.object({ item_id: Id, quantity: z.number().nonnegative() });
export type IngredientUse = z.infer<typeof IngredientUse>;

export const KitchenActuals = z.object({
  served: z.number().int().nonnegative(),
  leftover_portions: z.number().int().nonnegative(),
  waste_kg: z.number().nonnegative(),
  reason: z.string().nullable(),
  // CONTRACT-PROPOSAL (CQ-85): what the cook used of each ingredient (null: as issued).
  ingredients_used: z.array(IngredientUse).nullish(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type KitchenActuals = z.infer<typeof KitchenActuals>;

export const KitchenMealPlan = z.object({
  id: Id,
  date: IsoDate,
  meal: Meal,
  meal_label: z.string().nullable(),
  headcount: KitchenHeadcount,
  planned_portions: z.number().int().nonnegative(),
  menu: z.string(),
  cook_name: z.string(),
  ingredients: z.array(KitchenIngredient),
  /** Sum of the priced ingredients; null when none is priced. */
  estimated_cost: Money.nullable(),
  /** Ingredients without a price: the estimate leaves them out. */
  unpriced: z.array(z.string()),
  /** Ingredients short in stock (empty once issued). */
  shortages: z.array(z.string()),
  // CONTRACT-PROPOSAL (CQ-85): additions.md §L the stores issue, the kitchen confirms ("received").
  status: z.enum(["planned", "issued", "received", "served"]),
  issued_by_name: z.string().nullable(),
  issued_at: IsoDateTime.nullable(),
  received_by_name: z.string().nullable(),
  received_at: IsoDateTime.nullable(),
  receipt_note: z.string().nullable(),
  actuals: KitchenActuals.nullable(),
  /** Leftovers above 15 % of the planned portions (our setting, additions.md §F). */
  unusual_waste: z.boolean(),
  planned_by_name: z.string(),
  created_at: IsoDateTime,
});
export type KitchenMealPlan = z.infer<typeof KitchenMealPlan>;

/** GET /kitchen/day?date= — the day's expected crew and its meal plans. */
// CONTRACT-PROPOSAL (CQ-77)
export const KitchenDay = z.object({
  date: IsoDate,
  crew_expected: z.number().int().nonnegative(),
  crew_basis: z.array(z.string()),
  plans: z.array(KitchenMealPlan),
});
export type KitchenDay = z.infer<typeof KitchenDay>;

export const KitchenDayParams = z.object({ date: IsoDate });
export type KitchenDayParams = z.infer<typeof KitchenDayParams>;

// CONTRACT-PROPOSAL (CQ-77): POST /kitchen/meal-plans (kitchen.manage). One plan per date and meal.
export const CreateKitchenMealPlanRequest = z.object({
  date: IsoDate,
  meal: Meal,
  meal_label: z.string().trim().max(60).optional(),
  visitors: z.number().int().nonnegative().max(500),
  contractors: z.number().int().nonnegative().max(500),
  planned_portions: z.number().int().nonnegative().max(2000),
  menu: z.string().trim().min(1).max(300),
  cook_name: z.string().trim().min(1).max(80),
  ingredients: z.array(z.object({ item_id: Id, quantity: z.number().positive().max(100000) })).min(1),
});
export type CreateKitchenMealPlanRequest = z.infer<typeof CreateKitchenMealPlanRequest>;

/** POST /kitchen/meal-plans/{id}/actuals: a reason is needed when served differs from planned. */
// CONTRACT-PROPOSAL (CQ-77)
export const RecordKitchenActualsRequest = z.object({
  served: z.number().int().nonnegative().max(2000),
  leftover_portions: z.number().int().nonnegative().max(2000),
  waste_kg: z.number().nonnegative().max(1000),
  reason: z.string().trim().max(300).optional(),
  ingredients_used: z.array(IngredientUse).optional(),
});
export type RecordKitchenActualsRequest = z.infer<typeof RecordKitchenActualsRequest>;

/** POST /kitchen/meal-plans/{id}/receive (kitchen.cook or kitchen.manage): the issued ingredients reached the kitchen. */
// CONTRACT-PROPOSAL (CQ-85)
export const ConfirmKitchenReceiptRequest = z.object({ note: z.string().trim().max(300).optional() });
export type ConfirmKitchenReceiptRequest = z.infer<typeof ConfirmKitchenReceiptRequest>;
