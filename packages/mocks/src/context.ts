import { harareDate, systemClock, type Clock } from "./clock";
import { runCameraScript, toFreshDay, type MockScenario } from "./scenarios";
import { createSeed } from "./seed";
import type { MockContext, MockDb } from "./types";

/** A stored 2xx response for idempotency replay (INV-09). */
export interface StoredResponse {
  fingerprint: string;
  status: number;
  body: unknown;
}

/** Where the browser keeps the mock database between page loads (optional). */
export interface MockStorage {
  load: () => PersistedState | null;
  save: (state: PersistedState) => void;
  clear: () => void;
}

export interface PersistedState {
  version: number;
  db: MockDb;
  idempotency: [string, StoredResponse][];
}

// 9: accounts and chat. 8: safety rules. 7: shift kinds, hours and targets. 6: request escalation, photos and delay notes. 5: platform admin data (tenants, users, flags), scenarios and the camera script.
const STATE_VERSION = 22; // 22: additions.md §L (limits, after release, cash book, fuel prices, cook, overtime); 21: payroll (CQ-78) and weather (CQ-79); 20: kitchen (CQ-77); 19: timed tasks, operator change, losses (CQ-75) and hire agreements (CQ-76); 18: wash plant targets and clean production (CQ-74); 17: cash approvals and exchange rates (CQ-72); 12: manager clock-in (ADD-40) and budget plans (ADD-38); 13: production plan (Phase 4); 15: fuel within the plan (CQ-71); 16: a week of history (Executive trends)

function seedFor(clock: Clock, scenario: MockScenario): MockDb {
  const db = createSeed(clock);
  return scenario === "fresh-day" ? toFreshDay(db) : db;
}

/** A deliberate failure for the next matching request (E2E and demos; mocks only). */
export interface MockFault {
  method: string;
  /** Path under the API base, e.g. "/material-records" or "/deployments/{id}/start" ({id} matches any segment). */
  path: string;
  /**
   * "lose-response": the change is saved, then the answer is lost (network error), so a retry with
   * the same Idempotency-Key must replay it (INV-09). "server-error": refused with a 503.
   */
  mode: "lose-response" | "server-error";
}

export interface MockRuntime extends MockContext {
  /** Responses by `${personId} ${Idempotency-Key}`. Cleared on reset. */
  idempotency: Map<string, StoredResponse>;
  /** Restores the seed (fresh "today" from the clock) and forgets idempotency keys. */
  reset: (scenario?: MockScenario) => void;
  /** Queued deliberate failures, consumed in order by matching requests. */
  faults: MockFault[];
  /** Plays scripted simulated cameras up to now; true when the database changed. */
  simulate: () => boolean;
  /** Saves the state after a change (no-op without storage). */
  persist: () => void;
}

export function createRuntime(clock: Clock = systemClock, storage?: MockStorage): MockRuntime {
  const saved = storage?.load();
  // A saved state from an earlier day is dropped: the seed is always "today".
  const usable = saved && saved.version === STATE_VERSION && saved.db.today === harareDate(clock()) ? saved : null;
  let db: MockDb = usable?.db ?? seedFor(clock, "riverbed");
  const idempotency = new Map<string, StoredResponse>(usable?.idempotency ?? []);

  const runtime: MockRuntime = {
    gps: null,
    faults: [],
    simulate: () => runCameraScript(db, clock(), runtime.newId),
    db: () => db,
    clock,
    idempotency,
    newId: (prefix) => {
      const n = db.nextId;
      db.nextId += 1;
      return `${prefix}_m${n.toString(36)}`;
    },
    reset: (scenario = "riverbed") => {
      db = seedFor(clock, scenario);
      runtime.faults = [];
      idempotency.clear();
      storage?.clear();
      runtime.gps?.reset();
    },
    persist: () => {
      storage?.save({ version: STATE_VERSION, db, idempotency: [...idempotency] });
    },
  };
  return runtime;
}
