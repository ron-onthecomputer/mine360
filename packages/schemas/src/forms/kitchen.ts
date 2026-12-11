import { z } from "zod";
import { Currency } from "../common";
import { KitchenMovementKind, Meal } from "../kitchen";
import { decimalText } from "./wash-plant";

const count = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, message);
const quantity = (message: string) => decimalText(message).refine((v) => v !== "" && Number(v) > 0, message);

/** ADD-72: a stock item. An empty price is "Price not configured". */
export const KitchenItemForm = z.object({
  name: z.string().trim().min(1, "Name the item").max(80),
  unit: z.string().trim().min(1, "Give the unit, e.g. kg").max(16),
  currency: Currency,
  unit_price: z
    .string()
    .trim()
    .regex(/^(\d+(\.\d{1,2})?)?$/, "A price, e.g. 0.95, or leave it empty"),
});
export type KitchenItemForm = z.infer<typeof KitchenItemForm>;

/** ADD-72: a receipt, an issue or a count in the kitchen ledger. */
export const KitchenMovementForm = z.object({
  item_id: z.string().min(1, "Choose the item"),
  kind: KitchenMovementKind,
  quantity: decimalText("A quantity, 0 or more").refine((v) => v !== "", "Enter the quantity"),
  date: z.iso.date({ error: "Choose the date" }),
  note: z.string().trim().max(300).optional(),
});
export type KitchenMovementForm = z.infer<typeof KitchenMovementForm>;

/** ADD-71: a meal for a date: portions, menu, cook and ingredients from stores. */
export const KitchenMealPlanForm = z.object({
  meal: Meal,
  meal_label: z.string().trim().max(60).optional(),
  visitors: count("A whole number, 0 or more"),
  contractors: count("A whole number, 0 or more"),
  planned_portions: count("A whole number, 0 or more"),
  menu: z.string().trim().min(1, "Say what will be cooked").max(300),
  cook_name: z.string().trim().min(1, "Name the cook").max(80),
  ingredients: z
    .array(z.object({ item_id: z.string(), quantity: z.string() }))
    .superRefine((rows, ctx) => {
      const used = rows.filter((r) => r.item_id);
      if (used.length === 0) ctx.addIssue({ code: "custom", message: "Add at least one ingredient" });
      rows.forEach((r, i) => {
        if (r.item_id && !quantity("x").safeParse(r.quantity).success) ctx.addIssue({ code: "custom", path: [i, "quantity"], message: "More than 0" });
      });
    }),
});
export type KitchenMealPlanForm = z.infer<typeof KitchenMealPlanForm>;

/** ADD-71: what was served, left over and wasted; a reason when served differs from planned. */
export const KitchenActualsForm = z
  .object({
    served: count("A whole number, 0 or more"),
    leftover_portions: count("A whole number, 0 or more"),
    waste_kg: decimalText("Kilograms, 0 or more").refine((v) => v !== "", "Enter the waste (0 if none)"),
    reason: z.string().trim().max(300).optional(),
    planned_portions: z.number(),
    // additions.md §L (CQ-85): what the cook used of each issued ingredient (optional).
    used: z.array(z.object({ item_id: z.string(), issued: z.number(), quantity: z.string().trim() })).optional(),
  })
  .superRefine((v, ctx) => {
    if (Number(v.served) !== v.planned_portions && !v.reason?.trim()) ctx.addIssue({ code: "custom", path: ["reason"], message: `Served differs from the ${v.planned_portions} planned: say why` });
    v.used?.forEach((u, i) => {
      if (!u.quantity) return;
      const n = Number(u.quantity);
      if (!(n >= 0)) ctx.addIssue({ code: "custom", path: ["used", i, "quantity"], message: "0 or more" });
      else if (n > u.issued) ctx.addIssue({ code: "custom", path: ["used", i, "quantity"], message: `At most the ${u.issued} issued` });
    });
  });
export type KitchenActualsForm = z.infer<typeof KitchenActualsForm>;
