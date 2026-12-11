import type { HttpHandler } from "msw/http";
import { executiveSummary, executiveTrend, machineDay } from "../executive";
import { problem } from "../problems";
import { ok, type Router } from "../route";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** Phase 6 of addons-4.md: the Executive portal's summaries (ADD-54…57), for executive.view. */
export function executiveHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/executive/summary", { permission: "executive.view" }, ({ ctx, url, user }) => {
      const from = url.searchParams.get("from") ?? "";
      const to = url.searchParams.get("to") ?? "";
      if (!DATE.test(from)) throw problem("VALIDATION_ERROR", "Choose the period.", [{ field: "from", message: "A date is required" }]);
      if (!DATE.test(to)) throw problem("VALIDATION_ERROR", "Choose the period.", [{ field: "to", message: "A date is required" }]);
      if (to <= from) throw problem("VALIDATION_ERROR", "The period is empty.", [{ field: "to", message: "Must be after from" }]);
      if (dayNumber(to) - dayNumber(from) > 370) throw problem("VALIDATION_ERROR", "At most a year at a time.", [{ field: "to", message: "At most 370 days" }]);
      return ok(executiveSummary(ctx.db(), from, to, ctx.clock(), user.person.id));
    }),

    r.get("/executive/trend", { permission: "executive.view" }, ({ ctx, url }) => {
      const from = url.searchParams.get("from") ?? "";
      const to = url.searchParams.get("to") ?? "";
      if (!DATE.test(from)) throw problem("VALIDATION_ERROR", "Choose the period.", [{ field: "from", message: "A date is required" }]);
      if (!DATE.test(to)) throw problem("VALIDATION_ERROR", "Choose the period.", [{ field: "to", message: "A date is required" }]);
      if (to <= from) throw problem("VALIDATION_ERROR", "The period is empty.", [{ field: "to", message: "Must be after from" }]);
      if (dayNumber(to) - dayNumber(from) > 92) throw problem("VALIDATION_ERROR", "At most 92 days at a time.", [{ field: "to", message: "At most 92 days" }]);
      return ok(executiveTrend(ctx.db(), from, to));
    }),

    r.get("/executive/machines", { permission: "executive.view" }, ({ ctx, url }) => {
      const date = url.searchParams.get("date") ?? "";
      if (!DATE.test(date)) throw problem("VALIDATION_ERROR", "Choose the day.", [{ field: "date", message: "A date is required" }]);
      return ok(machineDay(ctx.db(), date, ctx.clock()));
    }),
  ];
}
