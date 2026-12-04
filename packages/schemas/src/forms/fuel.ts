import { z } from "zod";
import { CreateFuelCountRequest, CreateFuelMovementRequest } from "../fuel";
import { formNumber, LocalDateTime } from "./shared";

/** Optional client-side context about the chosen tank (the server stays the authority). */
const TankContext = z.object({
  /** Book balance of the chosen tank (L). */
  book_balance_l: z.number().optional(),
  /** Capacity of the chosen tank (L). */
  capacity_l: z.number().optional(),
  /** Now in Harare local time: times may not be in the future. */
  now: LocalDateTime.optional(),
});

/**
 * A delivery into a tank or an issue from it (INV-18: the official ledger). An issue always names
 * the machine that received the fuel. Estimates never become ledger lines.
 */
export const FuelMovementForm = CreateFuelMovementRequest.extend({
  tank_id: z.string().min(1, "Choose the tank"),
  litres: formNumber("Enter the litres").pipe(z.number().positive("More than 0 L")),
  equipment_id: z.string(),
  occurred_at: LocalDateTime,
  evidence: z.string().trim().max(200, "At most 200 characters"),
  /** ADD-26: the machine's tank level after the issue, optional (NaN = not read). */
  level_after_l: z.preprocess((v) => (typeof v === "number" && Number.isNaN(v) ? undefined : v), z.number().nonnegative("0 L or more").optional()),
})
  .extend(TankContext.shape)
  .superRefine((v, ctx) => {
    if (v.kind === "issue" && !v.equipment_id) {
      ctx.addIssue({ code: "custom", path: ["equipment_id"], message: "Choose the machine that received the fuel" });
    }
    if (v.kind === "issue" && v.book_balance_l !== undefined && Number.isFinite(v.litres) && v.litres > v.book_balance_l) {
      ctx.addIssue({ code: "custom", path: ["litres"], message: `More than the ${v.book_balance_l} L book balance` });
    }
    if (
      v.kind === "delivery" &&
      v.book_balance_l !== undefined &&
      v.capacity_l !== undefined &&
      Number.isFinite(v.litres) &&
      v.book_balance_l + v.litres > v.capacity_l
    ) {
      ctx.addIssue({ code: "custom", path: ["litres"], message: `The tank holds ${v.capacity_l} L` });
    }
    if (v.now && v.occurred_at > v.now) {
      ctx.addIssue({ code: "custom", path: ["occurred_at"], message: "Cannot be in the future" });
    }
  });
export type FuelMovementForm = z.input<typeof FuelMovementForm>;
export type FuelMovementFormValues = z.output<typeof FuelMovementForm>;

/** A physical dip count. The server records any difference from the book as a count adjustment. */
export const FuelCountForm = CreateFuelCountRequest.extend({
  tank_id: z.string().min(1, "Choose the tank"),
  litres: formNumber("Enter the litres counted").pipe(z.number().nonnegative("0 L or more")),
  counted_at: LocalDateTime,
})
  .extend(TankContext.shape)
  .superRefine((v, ctx) => {
    if (v.capacity_l !== undefined && Number.isFinite(v.litres) && v.litres > v.capacity_l) {
      ctx.addIssue({ code: "custom", path: ["litres"], message: `The tank holds ${v.capacity_l} L` });
    }
    if (v.now && v.counted_at > v.now) {
      ctx.addIssue({ code: "custom", path: ["counted_at"], message: "Cannot be in the future" });
    }
  });
export type FuelCountForm = z.input<typeof FuelCountForm>;
export type FuelCountFormValues = z.output<typeof FuelCountForm>;
