import { z } from "zod";
import { IsoDate, Money } from "./common";

export const OverviewSummary = z.object({
  spend_today: Money,
  cash_unexplained: Money,
  fuel_concerns: z.number().int().nonnegative(),
  machines: z.object({
    working: z.number().int().nonnegative(),
    idle: z.number().int().nonnegative(),
    travelling: z.number().int().nonnegative(),
    off: z.number().int().nonnegative(),
    stale: z.number().int().nonnegative(),
  }),
  /** Expected and measured stay separate (INV-11); measured is null until measured (INV-10). */
  output: z.object({
    expected_t: z.number().nonnegative().nullable(),
    measured_t: z.number().nonnegative().nullable(),
  }),
  open_alerts: z.number().int().nonnegative(),
});
export type OverviewSummary = z.infer<typeof OverviewSummary>;

/** GET /overview?date= */
export const OverviewParams = z.object({ date: IsoDate.optional() });
export type OverviewParams = z.infer<typeof OverviewParams>;
