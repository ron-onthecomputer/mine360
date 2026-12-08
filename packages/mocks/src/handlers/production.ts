import {
  addMoney,
  CreateMaterialRecordRequest,
  MATERIAL_STAGES,
  MaterialStage,
  money,
  zeroMoney,
  type CostPerTonne,
  type MaterialRecord,
  type ProductionFunnel,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { byNewest, paginate, periodFilter, periodOrToday } from "../helpers";
import { parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";

/** Mock diesel price used by the cost report (stated in included_costs). */
const DIESEL_USD_PER_L = 1.6;

export function productionHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/material-records", { permission: "production.view" }, ({ ctx, url }) => {
      const stage = url.searchParams.get("stage");
      if (stage !== null && !MaterialStage.safeParse(stage).success) {
        throw problem("VALIDATION_ERROR", "Unknown stage.", [{ field: "stage", message: "Unknown stage" }]);
      }
      const inPeriod = periodFilter(url);
      const items = ctx.db().materialRecords
        .filter((m) => (stage === null || m.stage === stage) && inPeriod(m.occurred_at))
        .sort(byNewest("occurred_at"));
      return ok(paginate(items, url));
    }),

    r.post("/material-records", { permission: "production.record" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateMaterialRecordRequest, body);
      // INV-16: gold is weighed in grams; bulk material stages are never in grams.
      if (input.stage === "gold_recovered" && input.unit !== "g") {
        throw problem("VALIDATION_ERROR", "Gold recovered is recorded in grams.", [{ field: "unit", message: "Use g" }]);
      }
      if (input.stage !== "gold_recovered" && input.unit === "g") {
        throw problem("VALIDATION_ERROR", "Use t or m³ for material.", [{ field: "unit", message: "Use t or m³" }]);
      }
      if (input.linked_from_id) {
        const source = db.materialRecords.find((m) => m.id === input.linked_from_id);
        if (!source) {
          throw problem("VALIDATION_ERROR", "Linked record not found.", [{ field: "linked_from_id", message: "No such record" }]);
        }
        if (MATERIAL_STAGES.indexOf(source.stage) >= MATERIAL_STAGES.indexOf(input.stage)) {
          throw problem("VALIDATION_ERROR", "Link to an earlier stage.", [{ field: "linked_from_id", message: "Must be an earlier stage" }]);
        }
      }
      // ADD-45: a stockpiled record says which pile it went to; a plant_fed one which pile it came from.
      const pile = input.pile_id ? db.stockpiles.find((p) => p.id === input.pile_id) : undefined;
      if (input.pile_id && !pile) throw problem("VALIDATION_ERROR", "No such pile.", [{ field: "pile_id", message: "No such pile" }]);
      if ((input.stage === "stockpiled" || input.stage === "plant_fed") && !pile) {
        const message = input.stage === "stockpiled" ? "Choose the pile it went to" : "Choose the pile it came from";
        throw problem("VALIDATION_ERROR", `${message}.`, [{ field: "pile_id", message }]);
      }
      const record: MaterialRecord = {
        id: ctx.newId("mr"),
        stage: input.stage,
        quantity: input.quantity,
        unit: input.unit,
        method: input.method.trim(),
        from_section: input.from_section ?? null,
        to_section: input.to_section ?? null,
        linked_from_id: input.linked_from_id ?? null,
        confirmed_by_name: user.person.name,
        occurred_at: input.occurred_at,
        reporting_period: input.reporting_period,
        pile: pile && (input.stage === "stockpiled" || input.stage === "plant_fed") ? { id: pile.id, name: pile.name } : null,
        wash_run_id: null,
      };
      db.materialRecords.push(record);
      return created(record);
    }),

    r.get("/production/funnel", { permission: "production.view" }, ({ ctx, url }) => {
      const db = ctx.db();
      const period = periodOrToday(url, db);
      const inPeriod = (iso: string) => iso >= period.from && iso < period.to;
      const records = db.materialRecords.filter((m) => inPeriod(m.occurred_at));
      const funnel: ProductionFunnel = {
        ...period,
        // One entry per stage, each from its own records; nothing is carried from one stage to the next.
        stages: MATERIAL_STAGES.map((stage) => {
          const unit = stage === "gold_recovered" ? "g" : "t";
          const matching = records.filter((m) => m.stage === stage && m.unit === unit);
          return {
            stage,
            quantity: matching.length > 0 ? Math.round(matching.reduce((s, m) => s + m.quantity, 0) * 100) / 100 : null,
            unit,
          };
        }),
      };
      return ok(funnel);
    }),

    r.get("/reports/cost-per-tonne", { permission: "report.view" }, ({ ctx, url }) => {
      const db = ctx.db();
      const period = periodOrToday(url, db);
      const inPeriod = (iso: string) => iso >= period.from && iso < period.to;
      const cash = db.cashRequests
        .flatMap((c) => c.events)
        .filter((e) => e.kind === "receipt_verified" && e.amount?.currency === "USD" && inPeriod(e.occurred_at))
        .reduce((sum, e) => (e.amount ? addMoney(sum, e.amount) : sum), zeroMoney("USD"));
      const litres = db.fuelMovements
        .filter((m) => m.kind === "issue" && inPeriod(m.occurred_at))
        .reduce((sum, m) => sum + m.litres, 0);
      const total = addMoney(cash, money((litres * DIESEL_USD_PER_L).toFixed(2), "USD"));
      const processed = db.materialRecords.filter((m) => m.stage === "processed" && m.unit === "t" && inPeriod(m.occurred_at));
      const processedT = processed.length > 0 ? processed.reduce((s, m) => s + m.quantity, 0) : null;
      const report: CostPerTonne = {
        ...period,
        total_cost: total,
        // INV-19: measured processed tonnes of the same period; null (no figure) when none.
        processed_t: processedT,
        cost_per_tonne: processedT ? money((Number(total.amount) / processedT).toFixed(2), "USD") : null,
        included_costs: [
          `Cash spend: verified receipts (${cash.amount} USD)`,
          `Diesel issued: ${litres} L at ${DIESEL_USD_PER_L.toFixed(2)} USD/L (mock rate)`,
        ],
      };
      return ok(report);
    }),
  ];
}
