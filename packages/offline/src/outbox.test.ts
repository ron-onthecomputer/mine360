import { createProblemReport, ProblemError } from "@mine360/api-client";
import type { CreateDelayNoteRequest, CreateProblemReportRequest } from "@mine360/schemas";
import { v7 as uuidv7 } from "uuid";
import { afterEach, describe, expect, it } from "vitest";
import { Outbox } from "./outbox";
import { outboxDatabaseName, type OutboxItem } from "./outbox-db";
import { fitWithin } from "./photo";
import { isRetryableFailure, retryDelay, type SendItem } from "./sync-engine";
import { mockApi, server, setOnline, signIn } from "./test/setup";

const opened: Outbox[] = [];
function outboxFor(userId: string, options: ConstructorParameters<typeof Outbox>[2] = {}) {
  const outbox = new Outbox("ten_riverbed", userId, { intervalMs: 60_000, ...options });
  opened.push(outbox);
  return outbox;
}
afterEach(async () => {
  for (const o of opened.splice(0)) {
    o.close();
    await o.db.delete({ disableAutoOpen: false });
  }
});

const problem = (description = "Hydraulic hose leaking on EX 01"): CreateProblemReportRequest => ({
  client_id: uuidv7(),
  description,
  occurred_at: new Date(Date.now() - 60_000).toISOString(),
});

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`Timed out; last value ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Records every POST to the field-report endpoints with its Idempotency-Key. */
function recordPosts() {
  const posts: { path: string; key: string | null }[] = [];
  const listener = ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    if (request.method === "POST" && /problem-reports|delay-notes/.test(url.pathname)) {
      posts.push({ path: url.pathname, key: request.headers.get("idempotency-key") });
    }
  };
  server.events.on("request:start", listener);
  return { posts, stop: () => server.events.removeListener("request:start", listener) };
}

describe("outbox (INV-22)", () => {
  it("names the database per tenant and user", () => {
    expect(outboxDatabaseName("ten_riverbed", "usr_tinashe")).toBe("mine360-outbox-ten_riverbed-usr_tinashe");
  });

  it("queues while offline, then sends once with the same key when back online", async () => {
    const me = await signIn("employee");
    setOnline(false);
    const outbox = outboxFor(me.id);
    outbox.start();
    const recorder = recordPosts();
    try {
      const item = await outbox.enqueue("problem-reports", problem(), "Hydraulic hose leaking");
      await new Promise((r) => setTimeout(r, 100));
      expect((await outbox.db.items.get(item.id))?.status).toBe("pending");
      expect(recorder.posts).toHaveLength(0);

      setOnline(true);
      const sent = await until(() => outbox.db.items.get(item.id), (i) => i?.status === "sent");
      expect(sent?.serverId).toMatch(/^prb_/);
      expect(sent?.attempts).toBe(1);
      expect(recorder.posts).toEqual([{ path: "/api/v1/problem-reports", key: item.idempotencyKey }]);
      expect(mockApi.runtime.db().problemReports.filter((p) => p.id !== "prb_tt02_tyre")).toHaveLength(1); // the seed holds one breakdown report
    } finally {
      recorder.stop();
    }
  });

  it("marks Sent ✓ only after a 2xx: a lost response is retried with the same key and makes one report", async () => {
    const me = await signIn("employee");
    let calls = 0;
    const keys: string[] = [];
    // First attempt reaches the server but the answer is lost on the way back.
    const send: SendItem = async (item) => {
      calls += 1;
      keys.push(item.idempotencyKey);
      if (item.endpoint !== "problem-reports") throw new Error("unexpected");
      const receipt = await createProblemReport(item.payload, { idempotencyKey: item.idempotencyKey });
      if (calls === 1) throw new ProblemError({ status: 0, code: "NETWORK_ERROR", title: "No connection" });
      return receipt;
    };
    const outbox = outboxFor(me.id, { send, backoff: { initialMs: 10 } });
    outbox.start();
    const item = await outbox.enqueue("problem-reports", problem(), "Hose");

    const afterFirst = await until(() => outbox.db.items.get(item.id), (i) => (i?.attempts ?? 0) >= 1);
    expect(afterFirst?.status).toBe("pending");
    expect(afterFirst?.lastError).toBe("No connection to the server");

    await new Promise((r) => setTimeout(r, 30));
    await outbox.engine.syncNow();
    const sent = await until(() => outbox.db.items.get(item.id), (i) => i?.status === "sent");
    expect(sent?.attempts).toBe(2);
    expect(new Set(keys)).toEqual(new Set([item.idempotencyKey]));
    expect(mockApi.runtime.db().problemReports.filter((p) => p.id !== "prb_tt02_tyre")).toHaveLength(1); // the seed holds one breakdown report
  });

  it("rejects a 4xx with the server's message, and does not retry it", async () => {
    const me = await signIn("employee");
    const outbox = outboxFor(me.id);
    outbox.start();
    const note: CreateDelayNoteRequest = { client_id: uuidv7(), deployment_id: "dep_ex02", reason: "Waiting for trucks", occurred_at: new Date(Date.now() - 60_000).toISOString() };
    const item = await outbox.enqueue("delay-notes", note, "EX 02: Waiting for trucks");
    const rejected = await until(() => outbox.db.items.get(item.id), (i) => i?.status === "rejected");
    expect(rejected?.lastError).toContain("Not one of your deployments");
    await outbox.engine.syncNow();
    expect((await outbox.db.items.get(item.id))?.attempts).toBe(1);
  });

  it("retries 408, 429 and 5xx with exponential backoff; other 4xx are final", async () => {
    expect([0, 401, 408, 429, 500, 503].every(isRetryableFailure)).toBe(true);
    expect([400, 403, 404, 409, 422].some(isRetryableFailure)).toBe(false);
    expect([1, 2, 3, 4].map((a) => retryDelay(a))).toEqual([5000, 10_000, 20_000, 40_000]);
    expect(retryDelay(20)).toBe(600_000);

    let now = 1_000_000;
    let calls = 0;
    const send: SendItem = async () => {
      calls += 1;
      throw new ProblemError({ status: 503, code: "UNAVAILABLE", title: "Service unavailable" });
    };
    const outbox = outboxFor("usr_backoff", { send, now: () => now });
    outbox.start();
    const item = await outbox.enqueue("problem-reports", problem(), "x");
    const first = await until(() => outbox.db.items.get(item.id), (i) => (i?.attempts ?? 0) === 1);
    expect(first?.nextAttemptAt).toBe(now + 5000);
    await outbox.engine.syncNow();
    expect(calls).toBe(1); // not due yet
    now += 5000;
    await outbox.engine.syncNow();
    const second = await outbox.db.items.get(item.id);
    expect(second?.attempts).toBe(2);
    expect(second?.nextAttemptAt).toBe(now + 10_000);
  });

  it("keeps two users' items apart on one device", async () => {
    const offline = { isOnline: () => false };
    const tinashe = outboxFor("usr_tinashe", offline);
    const farai = outboxFor("usr_farai", offline);
    await tinashe.enqueue("problem-reports", problem("Tinashe's report"), "Tinashe's report");
    expect(await tinashe.db.items.count()).toBe(1);
    expect(await farai.db.items.count()).toBe(0);
    expect(tinashe.db.name).not.toBe(farai.db.name);
  });

  it("puts items left 'sending' by a closed app back in the queue", async () => {
    const outbox = outboxFor("usr_crash", { isOnline: () => false });
    const item = { ...(await outbox.enqueue("problem-reports", problem(), "x")) } as OutboxItem;
    await outbox.db.items.update(item.id, { status: "sending" });
    outbox.start();
    await until(() => outbox.db.items.get(item.id), (i) => i?.status === "pending");
  });

  it("only removes rejected or sent items", async () => {
    const outbox = outboxFor("usr_remove", { isOnline: () => false });
    const item = await outbox.enqueue("problem-reports", problem(), "x");
    await outbox.remove(item.id);
    expect(await outbox.db.items.get(item.id)).toBeDefined();
    await outbox.db.items.update(item.id, { status: "rejected" });
    await outbox.remove(item.id);
    expect(await outbox.db.items.get(item.id)).toBeUndefined();
  });
});

describe("photo sizing", () => {
  it("fits the long side within 1600 px and never enlarges", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

describe("ordered trip counts (ADD-49)", () => {
  it("never sends an undo before the tap it reverses, while that tap waits to be retried", async () => {
    const sent: string[] = [];
    let failTap = true;
    const send: SendItem = async (item) => {
      if (item.endpoint === "trip-counts" && item.payload.kind === "trip" && failTap) {
        failTap = false;
        throw new ProblemError({ type: "about:blank", title: "Down", status: 503, code: "UNAVAILABLE", detail: "Try later" });
      }
      sent.push(`${item.endpoint}:${item.endpoint === "trip-counts" ? item.payload.kind : "report"}`);
      return { id: `srv_${item.id}` };
    };
    const outbox = outboxFor("usr_kudzai", { send, backoff: { initialMs: 60_000 } });
    const tap = { client_id: uuidv7(), pile_id: "pile_hg1", kind: "trip" as const, tapped_at: new Date().toISOString() };
    await outbox.enqueue("trip-counts", tap, "+1 trip HG-1");
    await outbox.enqueue("trip-counts", { client_id: uuidv7(), pile_id: "pile_hg1", kind: "undo", reverses_client_id: tap.client_id, tapped_at: new Date().toISOString() }, "Undo HG-1");
    await outbox.enqueue("problem-reports", problem(), "Report");
    await outbox.engine.syncNow();

    // The report is not held up; the undo waits behind the failed tap.
    expect(sent).toEqual(["problem-reports:report"]);
    await outbox.engine.syncNow(true);
    expect(sent).toEqual(["problem-reports:report", "trip-counts:trip", "trip-counts:undo"]);
  });
});
