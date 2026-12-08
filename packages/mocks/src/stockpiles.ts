// Phase 5 of addons-4.md: stockpiles from the guard's trip counts (ADD-46, ADD-49), the tippers'
// designed carry capacity (ADD-50) and the day's actual tonnes per litre (ADD-53).
// Backend: app/modules/stockpiles.
import type { ActualTonnesPerLitre, CarryCapacity, EstimateValue, StockpileDay, StockpileSummary, TripCount } from "@mine360/schemas";
import { harareDate } from "./clock";
import type { MockDb, MockTripCount } from "./types";

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
/** ADD-53: a day this far below the baseline is flagged. */
export const BELOW_BASELINE_MARGIN = 0.1;

const onDay = (iso: string, date: string) => harareDate(new Date(iso)) === date;

function estimate(kind: EstimateValue["kind"], value: number | null, unit: string, assumptions: string[]): EstimateValue {
  return { kind, value: value === null ? null : round(value), unit, assumptions, available: value !== null };
}

/** Trips of a day that a later undo reversed. */
function undoneIds(db: MockDb): Set<string> {
  return new Set(db.tripCounts.filter((t) => t.kind === "undo" && t.reverses_id).map((t) => t.reverses_id as string));
}

export function tripView(db: MockDb, trip: MockTripCount): TripCount {
  const { counted_by_id: _by, ...rest } = trip;
  return { ...rest, undone: trip.kind === "trip" && undoneIds(db).has(trip.id) };
}

/** Net trips per pile on a date (trips not undone). */
export function netTrips(db: MockDb, date: string): Map<string, MockTripCount[]> {
  const undone = undoneIds(db);
  const byPile = new Map<string, MockTripCount[]>();
  for (const t of db.tripCounts) {
    if (t.kind !== "trip" || undone.has(t.id) || !onDay(t.tapped_at, date)) continue;
    byPile.set(t.pile_id, [...(byPile.get(t.pile_id) ?? []), t]);
  }
  return byPile;
}

/** ADD-50: the tippers released that day and their designed capacity, averaged over those known. */
export function carryCapacity(db: MockDb, date: string): CarryCapacity {
  const ids = new Set(
    db.deployments
      .filter((d) => d.status !== "cancelled" && onDay(d.planned_start_at, date))
      .flatMap((d) => d.support_equipment.map((s) => s.id)),
  );
  const tippers = db.equipment.filter((e) => e.category === "tipper" && ids.has(e.id)).sort((a, b) => a.code.localeCompare(b.code));
  const known = tippers.filter((t) => t.designed_capacity_t);
  const avg = known.length > 0 ? round(known.reduce((s, t) => s + (t.designed_capacity_t ?? 0), 0) / known.length) : null;
  const assumptions =
    tippers.length === 0
      ? ["No tipper released this day: no carry capacity to estimate with"]
      : [
          `Tippers released this day: ${tippers.map((t) => `${t.code} ${t.designed_capacity_t ?? "?"} t`).join(", ")}`,
          ...(avg === null ? [] : [`Average designed load ${avg} t; tippers are filled, so one trip ≈ ${avg} t`]),
          ...(tippers.length > known.length ? ["A tipper has no designed capacity in the register: it is left out"] : []),
        ];
  return { avg_t: avg, tippers: tippers.map((t) => ({ code: t.code, designed_capacity_t: t.designed_capacity_t ?? null })), assumptions };
}

/** A measured survey of a pile: stockpiled records with a method, on that date. */
function measuredOn(db: MockDb, pileId: string | null, date: string): number | null {
  const records = db.materialRecords.filter((m) => m.stage === "stockpiled" && (pileId === null || m.pile?.id === pileId) && m.reporting_period === date);
  return records.length > 0 ? round(records.reduce((s, m) => s + m.quantity, 0)) : null;
}

export function stockpileSummary(db: MockDb, date: string): StockpileSummary {
  const capacity = carryCapacity(db, date);
  const trips = netTrips(db, date);
  const piles: StockpileDay[] = db.stockpiles
    .filter((p) => p.active || (trips.get(p.id)?.length ?? 0) > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((pile) => {
      const mine = trips.get(pile.id) ?? [];
      const count = mine.length;
      const measured = measuredOn(db, pile.id, date);
      const fed = db.materialRecords.filter((m) => m.stage === "plant_fed" && m.pile?.id === pile.id && m.reporting_period === date);
      return {
        pile,
        trips: count,
        last_trip_at: mine.map((t) => t.tapped_at).sort().at(-1) ?? null,
        estimated_t: estimate("count_estimate", capacity.avg_t === null ? null : count * capacity.avg_t, "t", [
          `${count} trips counted by the gate guard`,
          ...capacity.assumptions,
        ]),
        measured_t: estimate("measured", measured, "t", measured === null ? ["No survey of this pile recorded"] : ["Stockpiled records (survey or weighbridge)"]),
        fed_t: fed.length > 0 ? round(fed.reduce((s, m) => s + m.quantity, 0)) : null,
      };
    });
  const total = piles.reduce((s, p) => s + p.trips, 0);
  const measuredTotal = measuredOn(db, null, date);
  return {
    date,
    carry_capacity: capacity,
    piles,
    totals: {
      trips: total,
      estimated_t: estimate("count_estimate", capacity.avg_t === null ? null : total * capacity.avg_t, "t", [`${total} trips × ${capacity.avg_t ?? "?"} t`, ...capacity.assumptions]),
      measured_t: estimate("measured", measuredTotal, "t", measuredTotal === null ? ["No survey recorded"] : ["Stockpiled records (survey or weighbridge)"]),
    },
  };
}

/** ADD-53: stockpile tonnes (the trip estimate) ÷ fuel issued that day, against the baseline. */
export function actualTonnesPerLitre(db: MockDb, date: string): ActualTonnesPerLitre {
  const summary = stockpileSummary(db, date);
  const issues = db.fuelMovements.filter((m) => m.kind === "issue" && onDay(m.occurred_at, date) && m.equipment_code);
  const byMachine = new Map<string, number>();
  for (const m of issues) byMachine.set(m.equipment_code ?? "", (byMachine.get(m.equipment_code ?? "") ?? 0) + Math.abs(m.litres));
  const fuel = round([...byMachine.values()].reduce((s, l) => s + l, 0));
  const tonnes = summary.totals.estimated_t.value;
  const tpl = tonnes !== null && fuel > 0 ? round(tonnes / fuel) : null;
  const baseline = db.settings.operating_rules.baseline_t_per_l ?? null;
  return {
    stockpile_t: summary.totals.estimated_t,
    fuel_issued_l: fuel,
    actual_t_per_l: tpl,
    below_baseline: tpl !== null && baseline !== null && tpl < baseline * (1 - BELOW_BASELINE_MARGIN),
    top_fuel: [...byMachine.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([equipment_code, litres]) => ({ equipment_code, litres: round(litres) })),
  };
}
