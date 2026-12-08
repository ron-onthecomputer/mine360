import { z } from "zod";
import { Id, IsoDate, IsoDateTime, Money } from "./common";
import { MaterialStage, MaterialUnit } from "./production";

/* ------------------------------------------------------------------------------------------ */
/* Daily costs, gold sales, profit and loss, period reports (addons.md Phase 4)                */
/* ------------------------------------------------------------------------------------------ */

export const COST_CATEGORIES = ["hire", "running", "fuel", "wages", "other"] as const;
export const CostCategory = z.enum(COST_CATEGORIES);
export type CostCategory = z.infer<typeof CostCategory>;

// CONTRACT-PROPOSAL (CQ-62): GET /costs?from=&to= (report.view or cost.record), POST /costs
// (cost.record, Project Manager). Append-only: a wrong entry is corrected (target_type
// "cost_entry", fields amount and description; applied on read, `corrected` true).
export const CostEntry = z.object({
  id: Id,
  date: IsoDate,
  category: CostCategory,
  description: z.string(),
  amount: Money,
  equipment_code: z.string().nullable(),
  supplier: z.string().nullable(),
  rate_basis: z.enum(["day", "hour"]).nullable(),
  quantity: z.number().nullable(),
  invoice_ref: z.string().nullable(),
  /** Paid from this cash request: its receipts are counted once, as this cost (ADD-30). */
  cash_request_id: Id.nullable(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
  corrected: z.boolean(),
});
export type CostEntry = z.infer<typeof CostEntry>;

export const CreateCostEntryRequest = z.object({
  date: IsoDate,
  category: CostCategory,
  description: z.string().trim().min(1).max(300),
  amount: Money,
  equipment_id: Id.optional(),
  supplier: z.string().optional(),
  rate_basis: z.enum(["day", "hour"]).optional(),
  quantity: z.number().positive().optional(),
  invoice_ref: z.string().optional(),
  cash_request_id: Id.optional(),
});
export type CreateCostEntryRequest = z.infer<typeof CreateCostEntryRequest>;

// CONTRACT-PROPOSAL (CQ-63): GET|POST /gold-sales (income.record). Income is gold sold as entered by
// management; the camera never counts gold (INV-16).
export const GoldSale = z.object({
  id: Id,
  date: IsoDate,
  grams: z.number().positive(),
  price_per_g: Money,
  value: Money,
  buyer: z.string().nullable(),
  reference: z.string().nullable(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type GoldSale = z.infer<typeof GoldSale>;

export const CreateGoldSaleRequest = z.object({
  date: IsoDate,
  grams: z.number().positive(),
  price_per_g: Money,
  buyer: z.string().optional(),
  reference: z.string().optional(),
});
export type CreateGoldSaleRequest = z.infer<typeof CreateGoldSaleRequest>;

/** Half-open date period [from, to) for costs, sales and reports. */
export const DatePeriodParams = z.object({ from: IsoDate, to: IsoDate });
export type DatePeriodParams = z.infer<typeof DatePeriodParams>;

// CONTRACT-PROPOSAL (CQ-63): GET /reports/pnl?from=&to=&currency= (ADD-30). One currency; the notes
// say what is not included (INV-26). Cash that paid a recorded cost is counted once.
export const ProfitAndLoss = z.object({
  from: IsoDate,
  to: IsoDate,
  currency: z.enum(["USD", "ZWG"]),
  gold_sold_g: z.number(),
  income: Money,
  costs: z.array(
    z.object({ category: z.union([CostCategory, z.literal("cash_spend")]), label: z.string(), amount: Money, entries: z.number().int() }),
  ),
  total_costs: Money,
  profit: Money,
  notes: z.array(z.string()),
});
export type ProfitAndLoss = z.infer<typeof ProfitAndLoss>;
export const PnlParams = DatePeriodParams.extend({ currency: z.enum(["USD", "ZWG"]).optional() });
export type PnlParams = z.infer<typeof PnlParams>;

// CONTRACT-PROPOSAL (CQ-64): GET /reports/summary?from=&to= (ADD-31). Stages (INV-16), fuel columns
// (INV-18) and cash states (INV-17) stay separate.
export const ReportSummary = z.object({
  from: IsoDate,
  to: IsoDate,
  production: z.array(z.object({ stage: MaterialStage, quantity: z.number().nonnegative().nullable(), unit: MaterialUnit })),
  // CONTRACT-PROPOSAL (CQ-70): planned_l and beyond_plan_l (ADD-58) beside the INV-18 columns.
  fuel: z.object({
    planned_l: z.number(), issued_l: z.number(), field_recorded_l: z.number(), estimated_l: z.number(), beyond_plan_l: z.number(),
    rows_needing_review: z.number().int(),
  }),
  // CONTRACT-PROPOSAL (CQ-70): cash approved within the budget (System) and outside it (Boss), ADD-56.
  cash: z.object({
    requests: z.number().int(), requested: Money, within_plan: Money, outside_plan: Money, released: Money, verified: Money,
    returned: Money, unexplained: Money,
  }),
  equipment: z.array(z.object({ equipment_code: z.string(), deployments: z.number().int(), returned: z.number().int(), cancelled: z.number().int() })),
  attendance: z.object({ present: z.number().int(), late: z.number().int(), absent: z.number().int(), leave: z.number().int() }),
  alerts: z.object({ critical: z.number().int(), warning: z.number().int(), info: z.number().int() }),
  notes: z.array(z.string()),
});
export type ReportSummary = z.infer<typeof ReportSummary>;
