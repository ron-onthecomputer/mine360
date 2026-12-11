// additions.md §L (CQ-84): diesel prices and the cost of fuel in the tanks. Backend: app/modules/fuel/pricing.py.
// - Each delivery's price comes from its supplier document; the cashier (never the recorder) verifies it.
//   The newest invoice wins over a quotation; both are kept.
// - Fuel leaves a tank oldest delivery first (the client's choice). Litres with no recorded price are
//   "not recorded", never 0.
// - Fuel beyond the plan is valued at the next litres to leave the main tank and put through the approval
//   limits in USD; it is approved on the fuel request (issuing depot fuel is not a new supplier payment).
import type { FuelMoneyCheck, FuelPrice, FuelTank, Money, TankStockValue } from "@mine360/schemas";
import { APPROVAL_LIMIT_USD } from "./approvals";
import type { MockDb } from "./types";

export interface MockFuelPrice extends FuelPrice {
  recorded_by_id: string;
}

interface Layer {
  movement_id: string | null;
  delivered_at: string | null;
  litres: number;
  price: MockFuelPrice | null;
}

const EPSILON = 1e-6;

export const priceView = ({ recorded_by_id: _r, ...p }: MockFuelPrice): FuelPrice => p;

export function pricesOf(db: MockDb, movementId: string): MockFuelPrice[] {
  return db.fuelPrices.filter((p) => p.movement_id === movementId).sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
}

/** The newest invoice, else the newest quotation. */
export function effectivePrice(prices: MockFuelPrice[]): MockFuelPrice | null {
  const invoices = prices.filter((p) => p.kind === "invoice");
  const pool = invoices.length > 0 ? invoices : prices;
  return pool.reduce<MockFuelPrice | null>((best, p) => (!best || p.recorded_at > best.recorded_at ? p : best), null);
}

/** What is still in the tank, oldest delivery first. */
export function layers(db: MockDb, tank: FuelTank): Layer[] {
  const movements = db.fuelMovements
    .map((m, index) => ({ m, index }))
    .filter(({ m }) => m.tank_id === tank.id)
    .sort((a, b) => a.m.occurred_at.localeCompare(b.m.occurred_at) || a.index - b.index)
    .map(({ m }) => m);
  const net = movements.reduce((s, m) => s + (m.kind === "issue" ? -m.litres : m.litres), 0);
  const queue: Layer[] = [];
  const before = tank.book_balance_l - net;
  if (before > EPSILON) queue.push({ movement_id: null, delivered_at: null, litres: before, price: null });
  const take = (litres: number) => {
    while (litres > EPSILON && queue.length > 0) {
      const head = queue[0]!;
      const used = Math.min(head.litres, litres);
      head.litres -= used;
      litres -= used;
      if (head.litres <= EPSILON) queue.shift();
    }
  };
  for (const m of movements) {
    if (m.kind === "delivery") queue.push({ movement_id: m.id, delivered_at: m.occurred_at, litres: m.litres, price: effectivePrice(pricesOf(db, m.id)) });
    else if (m.kind === "issue") take(m.litres);
    else if (m.litres < 0) take(-m.litres);
    else if (m.litres > 0) queue.push({ movement_id: null, delivered_at: m.occurred_at, litres: m.litres, price: null });
  }
  return queue;
}

/** Litres × USD/L to the cent, half up (litres to 0.1 L, as the ledger). */
function value(litres: number, price: MockFuelPrice | null): number | null {
  if (!price) return null;
  const l = Math.round(litres * 10) / 10;
  return Math.round(Number((l * Number(price.usd_per_l) * 100).toFixed(6))) / 100;
}

const usd = (n: number): Money => ({ amount: n.toFixed(2), currency: "USD" });
const trim = (s: string) => String(Number(s));

export function stockValue(db: MockDb): TankStockValue[] {
  return [...db.fuelTanks]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((tank) => {
      const rows = layers(db, tank);
      const priced = rows.filter((x) => x.price).reduce((s, x) => s + x.litres, 0);
      const total = rows.reduce((s, x) => s + (value(x.litres, x.price) ?? 0), 0);
      return {
        tank_id: tank.id, name: tank.name, book_balance_l: tank.book_balance_l, priced_l: Math.round(priced * 10) / 10,
        unpriced_l: Math.round((rows.reduce((s, x) => s + x.litres, 0) - priced) * 10) / 10, value: usd(Math.round(total * 100) / 100),
        layers: rows.map((x) => {
          const v = value(x.litres, x.price);
          return {
            movement_id: x.movement_id, delivered_at: x.delivered_at, supplier: x.price?.supplier ?? null, reference: x.price?.reference ?? null,
            litres: Math.round(x.litres * 10) / 10, usd_per_l: x.price ? trim(x.price.usd_per_l) : null, price_kind: x.price?.kind ?? null,
            verified: Boolean(x.price?.verified_at), value: v === null ? null : usd(v),
          };
        }),
      };
    });
}

export function mainTank(db: MockDb): FuelTank | undefined {
  return [...db.fuelTanks].sort((a, b) => b.capacity_l - a.capacity_l || a.id.localeCompare(b.id))[0];
}

/** The USD value of `litres` leaving the main tank next (oldest first) and who must approve. */
export function moneyCheck(db: MockDb, litres: number): FuelMoneyCheck {
  const tank = mainTank(db);
  const queue = tank ? layers(db, tank) : [];
  let left = litres;
  let total: number | null = 0;
  const basis: string[] = [];
  for (const x of queue) {
    if (left <= EPSILON) break;
    const used = Math.min(x.litres, left);
    left -= used;
    const part = value(used, x.price);
    if (!x.price || part === null) {
      total = null;
      basis.push(`${trim(String(used))} L with no recorded price (fuel before priced deliveries)`);
    } else {
      total = total === null ? null : Math.round((total + part) * 100) / 100;
      basis.push(`${trim(String(used))} L at USD ${trim(x.price.usd_per_l)}/L (${x.price.kind} ${x.price.reference}, ${x.price.supplier})`);
    }
  }
  if (left > EPSILON) {
    total = null;
    basis.push(`${trim(String(left))} L more than is in the tank`);
  }
  basis.unshift(tank ? "Oldest delivery first, from the main tank" : "No fuel tank recorded");
  if (total === null) basis.push("No complete price: two executives approve");
  return {
    usd_per_l: total !== null && litres > 0 ? (total / litres).toFixed(4) : null,
    value: total === null ? null : usd(total),
    basis,
    required: total === null || total > Number(APPROVAL_LIMIT_USD.amount) ? 2 : 1,
    limit_usd: APPROVAL_LIMIT_USD,
    approvals: [],
  };
}
