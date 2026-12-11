import { CreateFuelCountRequest, CreateFuelMovementRequest, FuelPriceInput, type FuelMovement, type FuelReconRow, type IssueEstimate } from "@mine360/schemas";
import { priceView, pricesOf, stockValue, type MockFuelPrice } from "../fuel-pricing";
import type { HttpHandler } from "msw/http";
import { assertFuelAllowed, issuedLitres, plannedLitres } from "../planning";
import { harareDate, harareDayBounds } from "../clock";
import { computeEstimates } from "../estimates";
import { byNewest, paginate, periodFilter } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { AuthedUser, MockContext, MockDb } from "../types";

/** A variance is flagged when issued and estimated litres differ by more than 15 % (min 10 L). */
function varianceFlag(issued: number, estimated: number, fieldRecorded: number): boolean {
  return Math.abs(issued - estimated) > Math.max(10, 0.15 * estimated) || fieldRecorded > issued;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Reconciliation rows (INV-18): issued (official ledger), field-recorded (fuel_added notes) and
 * estimated (planned burn) stay separate; sensor_l is null because no sensors are fitted.
 * Rows are per primary machine and Harare day.
 */
export function reconciliationRows(db: MockDb, now: Date): FuelReconRow[] {
  const groups = new Map<string, { code: string; date: string; estimated: number; field: number }>();
  for (const d of db.deployments.filter((x) => x.status !== "cancelled")) {
    const date = harareDate(new Date(d.planned_start_at));
    const key = `${d.primary_equipment.code}|${date}`;
    const group = groups.get(key) ?? { code: d.primary_equipment.code, date, estimated: 0, field: 0 };
    group.estimated += computeEstimates(db, d, now).fuel.total_l.value ?? 0;
    group.field += db.events
      .filter((e) => e.deployment_id === d.id && e.kind === "fuel_added")
      .reduce((sum, e) => sum + (typeof e.payload.litres === "number" ? e.payload.litres : 0), 0);
    groups.set(key, group);
  }
  const computed = [...groups.values()].map((g): FuelReconRow => {
    const issued = db.fuelMovements
      .filter((m) => m.kind === "issue" && m.equipment_code === g.code && harareDate(new Date(m.occurred_at)) === g.date)
      .reduce((sum, m) => sum + m.litres, 0);
    const estimated = round1(g.estimated);
    return {
      equipment_code: g.code,
      date: g.date,
      issued_l: issued,
      field_recorded_l: g.field,
      estimated_l: estimated,
      sensor_l: null,
      variance_flag: varianceFlag(issued, estimated, g.field),
    };
  });
  const computedKeys = new Set(computed.map((r) => `${r.equipment_code}|${r.date}`));
  return [...db.fuelReconHistory.filter((r) => !computedKeys.has(`${r.equipment_code}|${r.date}`)), ...computed].sort(
    (a, b) => b.date.localeCompare(a.date) || a.equipment_code.localeCompare(b.equipment_code),
  );
}

const fmt = (v: number) => String(Math.round(v * 10) / 10);
const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * ADD-26 (CQ-61): what one issue buys, from the machine's operating figures and its deployment
 * (mirrors backend fuel.service.issue_estimate). An estimate, never a ledger figure (INV-18).
 */
export function issueEstimate(db: MockDb, m: FuelMovement): IssueEstimate | null {
  if (m.kind !== "issue" || !m.equipment_code) return null;
  const machine = db.equipment.find((e) => e.code === m.equipment_code);
  if (!machine) return null;
  const notes: string[] = [];
  let level: number;
  if (m.level_after_l != null) {
    level = Math.min(m.level_after_l, machine.tank_capacity_l);
    notes.push(`${fmt(level)} L in the tank after the issue (read by the issuer)`);
  } else {
    level = Math.min(m.litres, machine.tank_capacity_l);
    notes.push(`Assumes the tank held only the ${fmt(level)} L issued; enter the level after the issue for a better figure`);
  }
  const profile = db.profiles
    .filter((p) => p.equipment_id === machine.id && p.valid_from <= m.occurred_at)
    .sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0];
  if (!profile) {
    return { level_after_l: level, usable_l: 0, travel_l: 0, idle_l: 0, working_h: null, next_refill_at: null, expected_output_t: null, assumptions: [...notes, `No operating figures for ${machine.code}`], available: false };
  }
  const at = Date.parse(m.occurred_at);
  const deployment =
    (m.deployment_id ? db.deployments.find((d) => d.id === m.deployment_id) : undefined) ??
    db.deployments
      .filter((d) => d.primary_equipment.id === machine.id && d.status !== "cancelled" && Date.parse(d.planned_start_at) <= at + 12 * 3_600_000 && Date.parse(d.planned_finish_at) >= at)
      .sort((a, b) => a.planned_start_at.localeCompare(b.planned_start_at))[0];
  const distance = deployment?.one_way_distance_km ?? 0;
  const idleH = deployment?.planned_idle_h ?? 0;
  const usable = Math.max(0, level - profile.min_reserve_l);
  const travel = 2 * distance * profile.travel_fuel_l_per_km;
  const idle = idleH * profile.idle_fuel_l_per_h;
  notes.push(`− ${fmt(profile.min_reserve_l)} L low-fuel threshold = ${fmt(usable)} L usable`);
  notes.push(
    deployment
      ? `− ${fmt(travel)} L travel camp ⇄ work area (${fmt(distance)} km each way × ${fmt(profile.travel_fuel_l_per_km)} L/km)`
      : "No deployment found for this issue: no travel or idle time counted",
  );
  if (idle) notes.push(`− ${fmt(idle)} L idle (${fmt(idleH)} h × ${fmt(profile.idle_fuel_l_per_h)} L/h)`);
  const workingH = profile.working_fuel_l_per_h > 0 ? Math.max(0, (usable - travel - idle) / profile.working_fuel_l_per_h) : null;
  let output: number | null = null;
  if (workingH !== null) {
    notes.push(`= ${fmt(workingH)} working hours at ${fmt(profile.working_fuel_l_per_h)} L/h`);
    if (profile.normal_cycle_s && profile.bucket_size_m3 && profile.material_density_t_per_m3) {
      const fill = (profile.typical_fill_pct ?? 100) / 100;
      output = ((workingH * 3600) / profile.normal_cycle_s) * profile.bucket_size_m3 * fill * profile.material_density_t_per_m3;
      notes.push(`Output: ${fmt(3600 / profile.normal_cycle_s)} cycles/h × ${fmt(profile.bucket_size_m3)} m³ × ${fmt(fill * 100)} % × ${fmt(profile.material_density_t_per_m3)} t/m³`);
    } else notes.push("No bucket, cycle or density figures: no output estimate");
  }
  const travelH = profile.travel_speed_kmh > 0 ? (2 * distance) / profile.travel_speed_kmh : 0;
  const next = workingH === null ? null : new Date(at + Math.round((travelH + idleH + workingH) * 60) * 60_000).toISOString();
  notes.push("Estimate from the operating figures: check the gauge before relying on it");
  return {
    level_after_l: r1(level), usable_l: r1(usable), travel_l: r1(travel), idle_l: r1(idle), working_h: workingH === null ? null : r1(workingH),
    next_refill_at: next, expected_output_t: output === null ? null : r1(output), assumptions: notes, available: true,
  };
}

const withEstimate = (db: MockDb, m: FuelMovement): FuelMovement => ({
  ...m,
  issue_estimate: issueEstimate(db, m),
  // additions.md §L (CQ-84): a delivery's prices, oldest first.
  ...(m.kind === "delivery" ? { prices: pricesOf(db, m.id).map(priceView) } : {}),
});

function newPrice(ctx: MockContext, user: AuthedUser, movementId: string, input: FuelPriceInput): MockFuelPrice {
  if (!(Number(input.usd_per_l) > 0)) throw problem("VALIDATION_ERROR", "More than zero.", [{ field: "usd_per_l", message: "Must be more than zero" }]);
  if (input.document_date > harareDate(ctx.clock())) throw problem("VALIDATION_ERROR", "Not in the future.", [{ field: "document_date", message: "Cannot be in the future" }]);
  const price: MockFuelPrice = {
    id: ctx.newId("fp"), movement_id: movementId, kind: input.kind, supplier: input.supplier.trim(), reference: input.reference.trim(), document_date: input.document_date,
    usd_per_l: String(Number(input.usd_per_l)), recorded_by_name: user.person.name, recorded_by_id: user.person.id, recorded_at: ctx.clock().toISOString(),
    verified_by_name: null, verified_at: null,
  };
  ctx.db().fuelPrices.push(price);
  return price;
}

export function fuelHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/fuel/tanks", { permission: "fuel.view" }, ({ ctx, url }) => ok(paginate(ctx.db().fuelTanks, url))),

    r.get("/fuel/movements", { permission: "fuel.view" }, ({ ctx, url }) => {
      const tankId = url.searchParams.get("tank_id");
      const inPeriod = periodFilter(url);
      const items = ctx.db().fuelMovements
        .filter((m) => (tankId === null || m.tank_id === tankId) && inPeriod(m.occurred_at))
        .sort(byNewest("occurred_at"))
        .map((m) => withEstimate(ctx.db(), m));
      return ok(paginate(items, url));
    }),

    r.post("/fuel/movements", { permission: "fuel.issue" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateFuelMovementRequest, body);
      // SCP-07: the Site manager records fuel issues only while the site allows it (CQ-43, ADD-37).
      if (input.kind === "issue" && user.person.role === "site_manager" && !db.settings.operating_rules.pm_may_record_fuel_issue) {
        throw problem("FORBIDDEN", "On this site only the Fuel Controller records fuel issues (Settings → Operating rules).");
      }
      const tank = db.fuelTanks.find((t) => t.id === input.tank_id);
      if (!tank) throw problem("VALIDATION_ERROR", "No such tank.", [{ field: "tank_id", message: "No such tank" }]);
      const machine = input.equipment_id ? db.equipment.find((e) => e.id === input.equipment_id) : undefined;
      if (input.equipment_id && !machine) {
        throw problem("VALIDATION_ERROR", "No such machine.", [{ field: "equipment_id", message: "No such machine" }]);
      }
      if (input.kind === "issue" && !machine) {
        throw problem("VALIDATION_ERROR", "Choose the machine receiving the fuel.", [
          { field: "equipment_id", message: "Required for an issue" },
        ]);
      }
      if (input.deployment_id && !db.deployments.some((d) => d.id === input.deployment_id)) {
        throw problem("VALIDATION_ERROR", "No such deployment.", [{ field: "deployment_id", message: "No such deployment" }]);
      }
      if (input.kind === "issue" && input.litres > tank.book_balance_l) {
        throw problem("VALIDATION_ERROR", `Only ${tank.book_balance_l} L in ${tank.name} by the book.`, [
          { field: "litres", message: `More than the ${tank.book_balance_l} L book balance` },
        ]);
      }
      // ADD-58 (CQ-71): nothing is issued beyond the machine's plan for the day unless the Boss
      // approved the extra, and nothing at all on a day with no plan.
      if (input.kind === "issue" && machine) {
        const date = harareDate(new Date(input.occurred_at));
        assertFuelAllowed(db, machine, date, input.litres, issuedLitres(db, machine.code, date));
      }
      if (input.kind === "delivery" && tank.book_balance_l + input.litres > tank.capacity_l) {
        throw problem("VALIDATION_ERROR", `${tank.name} holds ${tank.capacity_l} L.`, [
          { field: "litres", message: "More than the tank can hold" },
        ]);
      }
      const movement: FuelMovement = {
        id: ctx.newId("fm"),
        tank_id: tank.id,
        kind: input.kind,
        litres: input.litres,
        equipment_code: machine?.code ?? null,
        deployment_id: input.deployment_id ?? null,
        occurred_at: input.occurred_at,
        recorded_by_name: user.person.name,
        evidence: input.evidence ?? null,
        level_after_l: input.kind === "issue" ? (input.level_after_l ?? null) : null,
      };
      // ADD-58: past the plan line it can only be fuel the Boss approved; it is marked so.
      if (input.kind === "issue" && machine) {
        const date = harareDate(new Date(input.occurred_at));
        movement.beyond_plan = issuedLitres(db, machine.code, date) + input.litres > (plannedLitres(db, machine.id, date) ?? 0);
      }
      if (input.price && input.kind !== "delivery") throw problem("VALIDATION_ERROR", "Prices are for deliveries.", [{ field: "price", message: "Only for a delivery" }]);
      db.fuelMovements.push(movement);
      tank.book_balance_l += input.kind === "delivery" ? input.litres : -input.litres;
      if (input.price) newPrice(ctx, user, movement.id, input.price);
      return created(withEstimate(db, movement));
    }),

    // additions.md §L (CQ-84): a delivery's price; the cashier verifies it; stock at its prices.
    r.post("/fuel/movements/:id/prices", { permission: "fuel.issue" }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const movement = db.fuelMovements.find((m) => m.id === params.id);
      if (!movement) throw notFound("Fuel movement");
      if (movement.kind !== "delivery") throw problem("VALIDATION_ERROR", "Prices are for deliveries.", [{ field: "movement_id", message: "Not a delivery" }]);
      return created(priceView(newPrice(ctx, user, movement.id, parseBody(FuelPriceInput, body))));
    }),

    r.post("/fuel/prices/:id/verify", { permission: "receipt.verify" }, ({ ctx, params, user }) => {
      const price = ctx.db().fuelPrices.find((p) => p.id === params.id);
      if (!price) throw notFound("Fuel price");
      if (price.verified_at) throw problem("SEQUENCE_VIOLATION", `Already verified by ${price.verified_by_name ?? "someone"}.`);
      if (price.recorded_by_id === user.person.id) throw problem("FORBIDDEN", "You recorded this price: the cashier verifies it.");
      price.verified_by_name = user.person.name;
      price.verified_at = ctx.clock().toISOString();
      return ok(priceView(price));
    }),

    r.get("/fuel/stock-value", { permission: "fuel.view" }, ({ ctx }) => ok(stockValue(ctx.db()))),

    r.post("/fuel/counts", { permission: "fuel.count" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateFuelCountRequest, body);
      const tank = db.fuelTanks.find((t) => t.id === input.tank_id);
      if (!tank) throw notFound("Tank");
      if (input.litres > tank.capacity_l) {
        throw problem("VALIDATION_ERROR", `${tank.name} holds ${tank.capacity_l} L.`, [
          { field: "litres", message: "More than the tank can hold" },
        ]);
      }
      const difference = round1(input.litres - tank.book_balance_l);
      if (difference !== 0) {
        db.fuelMovements.push({
          id: ctx.newId("fm"),
          tank_id: tank.id,
          kind: "count_adjustment",
          litres: difference,
          equipment_code: null,
          deployment_id: null,
          occurred_at: input.counted_at,
          recorded_by_name: user.person.name,
          evidence: `Count ${input.litres} L vs book ${tank.book_balance_l} L`,
        });
      }
      tank.book_balance_l = input.litres;
      tank.last_count = { litres: input.litres, counted_at: input.counted_at };
      return ok(tank);
    }),

    r.get("/fuel/reconciliation", { permission: "fuel.view" }, ({ ctx, url }) => {
      const inPeriod = periodFilter(url);
      const items = reconciliationRows(ctx.db(), ctx.clock()).filter((row) => {
        const { from, to } = harareDayBounds(row.date);
        return inPeriod(from) || inPeriod(new Date(Date.parse(to) - 1).toISOString());
      });
      return ok(paginate(items, url));
    }),
  ];
}
