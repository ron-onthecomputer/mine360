import {
  addMoney,
  CashActionRequest,
  CashRequestState,
  compareMoney,
  CreateCashRequestRequest,
  Currency,
  DecimalString,
  isPositiveMoney,
  ReceiptDecisionRequest,
  zeroMoney,
  type CashRequest,
  type Money,
  type Receipt,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { assertSection, canSeeSection, paginate, recomputeCash } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type AuthedRouteRequest, type Router } from "../route";
import type { AuthedUser, MockContext, MockDb } from "../types";

function canSeeCash(db: MockDb, user: AuthedUser, request: CashRequest): boolean {
  if (user.person.role === "employee") return db.cashRequesters[request.id] === user.person.id;
  return canSeeSection(user, request.section_id);
}

function findCash(db: MockDb, user: AuthedUser, id: string): CashRequest {
  const request = db.cashRequests.find((c) => c.id === id);
  if (!request) throw notFound("Cash request");
  if (!canSeeCash(db, user, request)) {
    if (user.person.role === "employee") throw problem("FORBIDDEN", "This is not your cash request.");
    assertSection(db, user, request.section_id);
  }
  return request;
}

function save(db: MockDb, request: CashRequest): CashRequest {
  const next = recomputeCash(request);
  const index = db.cashRequests.findIndex((c) => c.id === request.id);
  db.cashRequests[index] = next;
  return next;
}

function addCashEvent(ctx: MockContext, request: CashRequest, kind: string, user: AuthedUser, amount: Money | null, note?: string) {
  request.events.push({
    id: ctx.newId("ce"),
    kind,
    amount,
    actor_name: user.person.name,
    occurred_at: ctx.clock().toISOString(),
    note: note?.trim() || null,
  });
}

function requireState(request: CashRequest, allowed: readonly CashRequest["state"][], action: string) {
  if (!allowed.includes(request.state)) {
    throw problem("SEQUENCE_VIOLATION", `This request is ${request.state.replace(/_/g, " ")}; you cannot ${action} it.`);
  }
}

function sameCurrency(request: CashRequest, amount: Money, field: string) {
  if (amount.currency !== request.amount.currency) {
    throw problem("VALIDATION_ERROR", `Use ${request.amount.currency} for this request.`, [{ field, message: `Use ${request.amount.currency}` }]);
  }
  if (!isPositiveMoney(amount)) {
    throw problem("VALIDATION_ERROR", "The amount must be more than zero.", [{ field, message: "Must be more than zero" }]);
  }
}

/**
 * Small files become data URLs, so they survive the browser mock's saved state; bigger ones use an
 * object URL (the page and the mock share one JS context in the browser).
 */
async function fileUrl(file: Blob): Promise<string> {
  if (file.size <= 300_000) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `data:${file.type || "application/octet-stream"};base64,${btoa(binary)}`;
  }
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "about:blank";
}

/** The last approved amount (approval may lower the requested amount). */
function approvedAmount(request: CashRequest): Money {
  return [...request.events].reverse().find((e) => e.kind === "approved")?.amount ?? request.amount;
}

export function cashHandlers(r: Router): HttpHandler[] {
  const action =
    (handle: (req: AuthedRouteRequest, request: CashRequest, input: CashActionRequest) => void) =>
    (req: AuthedRouteRequest) => {
      const db = req.ctx.db();
      const request = findCash(db, req.user, req.params.id ?? "");
      const input = parseBody(CashActionRequest, req.body ?? {});
      handle(req, request, input);
      return ok(save(db, request));
    };

  return [
    r.get("/cash-requests", { permission: "cash.view" }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const sectionId = url.searchParams.get("section_id");
      const state = url.searchParams.get("state");
      if (state !== null && !CashRequestState.safeParse(state).success) {
        throw problem("VALIDATION_ERROR", "Unknown state.", [{ field: "state", message: "Unknown state" }]);
      }
      if (sectionId !== null && user.person.role !== "employee") assertSection(db, user, sectionId);
      const lastActivity = (c: CashRequest) => c.events.at(-1)?.occurred_at ?? "";
      const items = db.cashRequests
        .filter((c) => canSeeCash(db, user, c))
        .filter((c) => (sectionId === null || c.section_id === sectionId) && (state === null || c.state === state))
        .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
      return ok(paginate(items, url));
    }),

    r.post("/cash-requests", { permission: "cash.request" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateCashRequestRequest, body);
      assertSection(db, user, input.section_id);
      if (!isPositiveMoney(input.amount)) {
        throw problem("VALIDATION_ERROR", "The amount must be more than zero.", [{ field: "amount.amount", message: "Must be more than zero" }]);
      }
      const zero = zeroMoney(input.amount.currency);
      const request: CashRequest = {
        id: ctx.newId("cr"),
        section_id: input.section_id,
        requested_by_name: user.person.name,
        purpose: input.purpose.trim(),
        amount: input.amount,
        state: "requested",
        released: zero,
        verified: zero,
        returned: zero,
        unexplained: zero,
        events: [],
        receipts: [],
      };
      addCashEvent(ctx, request, "requested", user, input.amount);
      db.cashRequests.push(request);
      db.cashRequesters[request.id] = user.person.id;
      return created(recomputeCash(request));
    }),

    r.post(
      "/cash-requests/:id/approve",
      { permission: "cash.approve" },
      action(({ ctx, user }, request, input) => {
        requireState(request, ["requested"], "approve");
        if (ctx.db().cashRequesters[request.id] === user.person.id) {
          throw problem("FORBIDDEN", "You cannot approve your own cash request.");
        }
        const amount = input.amount ?? request.amount;
        sameCurrency(request, amount, "amount.amount");
        if (compareMoney(amount, request.amount) > 0) {
          throw problem("VALIDATION_ERROR", "You cannot approve more than was requested.", [
            { field: "amount.amount", message: `At most ${request.amount.amount}` },
          ]);
        }
        request.state = "approved";
        addCashEvent(ctx, request, "approved", user, amount, input.note);
      }),
    ),

    r.post(
      "/cash-requests/:id/reject",
      { permission: "cash.approve" },
      action(({ ctx, user }, request, input) => {
        requireState(request, ["requested", "approved"], "reject");
        request.state = "rejected";
        addCashEvent(ctx, request, "rejected", user, null, input.note);
      }),
    ),

    r.post(
      "/cash-requests/:id/release",
      { permission: "cash.release" },
      action(({ ctx, user }, request, input) => {
        requireState(request, ["approved"], "release");
        const approved = approvedAmount(request);
        const amount = input.amount ?? approved;
        sameCurrency(request, amount, "amount.amount");
        if (compareMoney(amount, approved) > 0) {
          throw problem("VALIDATION_ERROR", "You cannot release more than was approved.", [
            { field: "amount.amount", message: `At most ${approved.amount}` },
          ]);
        }
        request.released = amount;
        request.state = "released";
        addCashEvent(ctx, request, "released", user, amount, input.note);
      }),
    ),

    r.post(
      "/cash-requests/:id/return-balance",
      { permission: "cash.release" },
      action(({ ctx, user }, request, input) => {
        requireState(request, ["released", "partially_accounted"], "return a balance on");
        if (!input.amount) {
          throw problem("VALIDATION_ERROR", "Enter the amount returned.", [{ field: "amount.amount", message: "Required" }]);
        }
        sameCurrency(request, input.amount, "amount.amount");
        const open = recomputeCash(request).unexplained;
        if (compareMoney(input.amount, open) > 0) {
          throw problem("VALIDATION_ERROR", `Only ${open.amount} ${open.currency} is unexplained.`, [
            { field: "amount.amount", message: `At most ${open.amount}` },
          ]);
        }
        request.returned = addMoney(request.returned, input.amount);
        addCashEvent(ctx, request, "balance_returned", user, input.amount, input.note);
      }),
    ),

    // ADD-06, INV-17: closing never clears the shortfall; it stays the unexplained balance.
    r.post(
      "/cash-requests/:id/acknowledge-shortfall",
      { permission: "receipt.verify" },
      action(({ ctx, user }, request, input) => {
        requireState(request, ["released", "partially_accounted"], "close");
        if (ctx.db().cashRequesters[request.id] === user.person.id) {
          throw problem("FORBIDDEN", "You received this cash: someone else acknowledges the shortfall.");
        }
        if (request.receipts.some((rc) => rc.status === "submitted")) {
          throw problem("SEQUENCE_VIOLATION", "Verify or reject the waiting receipts first.");
        }
        if (!input.note?.trim()) throw problem("VALIDATION_ERROR", "Say why the money is short.", [{ field: "note", message: "A reason is required" }]);
        const short = recomputeCash(request).unexplained;
        request.state = "closed";
        addCashEvent(ctx, request, "shortfall_acknowledged", user, short, input.note);
      }),
    ),

    r.post("/cash-requests/:id/receipts", { permission: "receipt.upload" }, async ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      requireState(request, ["released", "partially_accounted"], "add receipts to");
      const fields = (body ?? {}) as Record<string, unknown>;
      const errors = [];
      if (!(fields.file instanceof Blob)) errors.push({ field: "file", message: "Attach a photo of the receipt" });
      if (!DecimalString.safeParse(fields.amount).success) errors.push({ field: "amount", message: "Enter the amount, e.g. 180.00" });
      if (!Currency.safeParse(fields.currency).success) errors.push({ field: "currency", message: "USD or ZWG" });
      // ADD-28: a receipt or a supplier's invoice.
      if (fields.kind !== undefined && fields.kind !== "" && fields.kind !== "receipt" && fields.kind !== "invoice") errors.push({ field: "kind", message: "Receipt or invoice" });
      if (errors.length > 0) throw problem("VALIDATION_ERROR", "Check the highlighted fields.", errors);
      const amount = { amount: String(fields.amount), currency: Currency.parse(fields.currency) };
      sameCurrency(request, amount, "amount");
      const file = fields.file as Blob;
      const receipt: Receipt = {
        id: ctx.newId("rc"),
        amount,
        file_url: await fileUrl(file),
        status: "submitted",
        verified_by_name: null,
        kind: fields.kind === "invoice" ? "invoice" : "receipt",
      };
      request.receipts.push(receipt);
      addCashEvent(ctx, request, "receipt_submitted", user, amount);
      save(db, request);
      return created(receipt);
    }),

    r.post("/receipts/:id/:action", { permission: "receipt.verify" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const verb = params.action;
      if (verb !== "verify" && verb !== "reject") throw notFound("Receipt action");
      const request = db.cashRequests.find((c) => c.receipts.some((rc) => rc.id === params.id));
      const receipt = request?.receipts.find((rc) => rc.id === params.id);
      if (!request || !receipt) throw notFound("Receipt");
      const input = parseBody(ReceiptDecisionRequest, body ?? {});
      if (receipt.status !== "submitted") throw problem("SEQUENCE_VIOLATION", `This receipt is already ${receipt.status}.`);
      if (db.cashRequesters[request.id] === user.person.id) throw problem("FORBIDDEN", "You handed in this receipt: someone else checks it.");
      if (verb === "verify") {
        if (input.compared !== true) {
          throw problem("VALIDATION_ERROR", "Open the receipt and confirm you compared it with the request.", [
            { field: "compared", message: "Confirm you compared the receipt" },
          ]);
        }
        const open = recomputeCash(request).unexplained;
        if (compareMoney(receipt.amount, open) > 0) {
          throw problem("VALIDATION_ERROR", `The receipt is more than the ${open.amount} ${open.currency} unexplained.`);
        }
        receipt.status = "verified";
        receipt.verified_by_name = user.person.name;
      } else {
        receipt.status = "rejected";
      }
      addCashEvent(ctx, request, verb === "verify" ? "receipt_verified" : "receipt_rejected", user, receipt.amount, input.note);
      save(db, request);
      return ok(receipt);
    }),
  ];
}
