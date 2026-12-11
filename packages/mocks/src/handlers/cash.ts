import {
  addMoney,
  CashActionRequest,
  CashRequestState,
  compareMoney,
  CreateCashRequestRequest,
  CreateExchangeRateRequest,
  RecordDeliveryRequest,
  ReceiveDeliveryRequest,
  Currency,
  DecimalString,
  isPositiveMoney,
  ReceiptDecisionRequest,
  ReviseCashRequestRequest,
  type BudgetCategory,
  type CashCharge,
  type CashFieldChange,
  type CashLine,
  type CashRequest,
  type Money,
  type Receipt,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { assessApproval, openPurchase } from "../approvals";
import { approvedAmount, checkBudget, openCashRequest } from "../budget";
import { harareDate } from "../clock";
import { lineTotals } from "../deliveries";
import { releaseExtra } from "../followups";
import { assertSection, canSeeSection, paginate, recomputeCash } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type AuthedRouteRequest, type Router } from "../route";
import type { AuthedUser, MockContext, MockDb } from "../types";

function canSeeCash(db: MockDb, user: AuthedUser, request: CashRequest): boolean {
  if (user.person.role === "employee") return db.cashRequesters[request.id] === user.person.id;
  return canSeeSection(user, request.section_id);
}

export function findCash(db: MockDb, user: AuthedUser, id: string): CashRequest {
  const request = db.cashRequests.find((c) => c.id === id);
  if (!request) throw notFound("Cash request");
  if (!canSeeCash(db, user, request)) {
    if (user.person.role === "employee") throw problem("FORBIDDEN", "This is not your cash request.");
    assertSection(db, user, request.section_id);
  }
  return request;
}

export function save(db: MockDb, request: CashRequest): CashRequest {
  const next = recomputeCash(request);
  const index = db.cashRequests.findIndex((c) => c.id === request.id);
  db.cashRequests[index] = next;
  return next;
}

export function addCashEvent(
  ctx: MockContext, request: CashRequest, kind: string, user: AuthedUser | null, amount: Money | null, note?: string,
  extra: { version?: number; changes?: CashFieldChange[] } = {},
) {
  request.events.push({
    id: ctx.newId("ce"),
    kind,
    amount,
    actor_name: user ? user.person.name : "System",
    occurred_at: ctx.clock().toISOString(),
    note: note?.trim() || null,
    version: extra.version ?? null,
    changes: extra.changes ?? null,
  });
}

/** ADD-62: when items or charges are given, the amount must be their sum. */
function checkTotal(amount: Money, lines: readonly CashLine[] | undefined, charges: readonly CashCharge[] | undefined) {
  const parts = [...(lines ?? []), ...(charges ?? [])];
  if (parts.length === 0) return;
  if (parts.some((p) => p.amount.currency !== amount.currency)) {
    throw problem("VALIDATION_ERROR", `Use ${amount.currency} for every item and charge.`, [{ field: "amount.currency", message: "One currency per request" }]);
  }
  const sum = parts.reduce((s, p) => addMoney(s, p.amount), { amount: "0.00", currency: amount.currency } as Money);
  if (compareMoney(sum, amount) !== 0) {
    throw problem("VALIDATION_ERROR", `The total must be the items plus the charges: ${sum.amount} ${sum.currency}.`, [
      { field: "amount.amount", message: `Items and charges add up to ${sum.amount}` },
    ]);
  }
}

const moneyText = (m: Money | null | undefined) => (m ? `${m.amount} ${m.currency}` : null);
const linesText = (lines: readonly { description?: string | null; kind?: string; amount: Money }[] | null | undefined) =>
  lines && lines.length > 0 ? lines.map((l) => `${l.description ?? l.kind ?? ""} ${l.amount.amount}`.trim()).join("; ") : null;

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

const SPLIT_NOTICE_AFTER = 5;
const SPLIT_NOTICE_DAYS = 30;

/**
 * ADD-62 (additions.md §L): one purchase is not split. A request from the same requester, category and
 * named supplier within 48 h of an open one that executives decide is refused; the refusal is kept, and
 * the fifth in 30 days (and every one after it) tells the executives.
 */
function refuseSplit(ctx: MockContext, user: AuthedUser, input: { category: BudgetCategory; amount: Money; supplier?: string }) {
  const db = ctx.db();
  const now = ctx.clock().toISOString();
  if (checkBudget(db, input.category, input.amount, harareDate(ctx.clock())).within) return;
  const existing = openPurchase(db, { requesterId: user.person.id, category: input.category, supplier: input.supplier, now });
  if (!existing) return;
  db.splitAttempts.push({ id: ctx.newId("sa"), user_id: user.person.id, user_name: user.person.name, attempted_at: now, open_request_id: existing.id, amount: input.amount });
  const since = Date.parse(now) - SPLIT_NOTICE_DAYS * 86_400_000;
  const count = db.splitAttempts.filter((a) => a.user_id === user.person.id && Date.parse(a.attempted_at) > since).length;
  if (count >= SPLIT_NOTICE_AFTER) {
    db.notifications.unshift({
      id: ctx.newId("ntf"), kind: "cash_split_attempts", severity: "warning", created_at: now, acked_at: null,
      title: `Split requests refused: ${user.person.name}`,
      body: `${user.person.name} has been refused ${count} times in ${SPLIT_NOTICE_DAYS} days for splitting one purchase into smaller requests. Latest: ${input.amount.amount} ${input.amount.currency} beside "${existing.purpose}".`,
      link: `/cash?request=${existing.id}`,
    });
  }
  // The refusal is kept although the request is not created (the mock has no transaction to undo).
  throw problem(
    "SPLIT_PURCHASE",
    `You asked for ${existing.category ?? "this"} from this supplier within 48 hours ("${existing.purpose}", ${existing.amount.amount} ${existing.amount.currency}). Change that request instead of making a new one.`,
    [{ field: "supplier", message: `Add it to "${existing.purpose}" instead: one purchase is not split into smaller requests` }],
  );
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

    // ADD-39: within the remaining approved budget it is approved at once; otherwise it waits for the Boss.
    r.post("/cash-requests", { permission: "cash.request" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateCashRequestRequest, body);
      assertSection(db, user, input.section_id);
      if (!isPositiveMoney(input.amount)) {
        throw problem("VALIDATION_ERROR", "The amount must be more than zero.", [{ field: "amount.amount", message: "Must be more than zero" }]);
      }
      checkTotal(input.amount, input.lines, input.charges);
      // additions.md §L: salaries are paid by pay runs from the salaries line, never by a cash request.
      if ((input.category as string) === "salaries") throw problem("VALIDATION_ERROR", "Salaries are paid through pay runs.", [{ field: "category", message: "Use a pay run" }]);
      // ADD-64: a direct purchase pays a named supplier.
      if (input.fulfilment === "direct_purchase" && !input.supplier?.trim()) {
        throw problem("VALIDATION_ERROR", "Name the supplier for a direct purchase.", [{ field: "supplier", message: "Who is paid" }]);
      }
      refuseSplit(ctx, user, input);
      const request = openCashRequest(ctx, {
        section_id: input.section_id, purpose: input.purpose, amount: input.amount, category: input.category,
        requested_by: { id: user.person.id, name: user.person.name }, requested_at: ctx.clock().toISOString(),
        supplier: input.supplier, lines: input.lines, charges: input.charges,
      });
      request.fulfilment = input.fulfilment ?? "cash_release";
      return created(save(db, request));
    }),

    // ADD-60/61: one executive up to the limit, two different executives above it. The first
    // approval is recorded and the request waits; the last one approves it.
    r.post(
      "/cash-requests/:id/approve",
      { permission: "cash.approve" },
      action(({ ctx, user }, request, input) => {
        const db = ctx.db();
        requireState(request, ["requested"], "approve");
        if (db.cashRequesters[request.id] === user.person.id) {
          throw problem("FORBIDDEN", "You cannot approve your own cash request.");
        }
        const version = request.version ?? 1;
        let status = request.approval ?? assessApproval(db, request);
        if (status.blocked_reason) {
          // A rate may have been recorded since: assess again.
          status = assessApproval(db, request, status.approvals);
          request.approval = status;
          if (status.blocked_reason) throw problem("EXCHANGE_RATE_MISSING", status.blocked_reason);
        }
        const mine = status.approvals.find((a) => a.by_id === user.person.id && a.version === version);
        if (mine) {
          throw problem("APPROVAL_ALREADY_GIVEN", "You already approved this request. A different executive must give the second approval.");
        }
        const required = Math.max(status.required, 1);
        const amount = input.amount ?? request.amount;
        sameCurrency(request, amount, "amount.amount");
        if (compareMoney(amount, request.amount) > 0) {
          throw problem("VALIDATION_ERROR", "You cannot approve more than was requested.", [
            { field: "amount.amount", message: `At most ${request.amount.amount}` },
          ]);
        }
        if (required > 1 && compareMoney(amount, request.amount) !== 0) {
          throw problem("VALIDATION_ERROR", "Two executives approve the same amount. To change it, the request is revised (a new version).", [
            { field: "amount.amount", message: `Approve ${request.amount.amount} or ask for a revision` },
          ]);
        }
        const at = ctx.clock().toISOString();
        const approvals = [...status.approvals, { by_id: user.person.id, by_name: user.person.name, at, version }];
        request.approval = { ...status, approvals };
        const first = status.approvals[0];
        if (approvals.length < required) {
          addCashEvent(ctx, request, "approval_given", user, amount, input.note, { version });
          db.notifications.unshift({
            id: ctx.newId("ntf"), kind: "cash_second_approval_needed", severity: "info", created_at: at, acked_at: null,
            title: `Second approval needed: ${request.amount.amount} ${request.amount.currency}`,
            body: `${request.purpose}. First approved by ${user.person.name} at ${at.slice(11, 16)} UTC; a different executive must approve.`,
            link: `/decisions`,
          });
          return;
        }
        request.state = "approved";
        addCashEvent(ctx, request, "approved", user, amount, input.note, { version });
        if (first) {
          db.notifications.unshift({
            id: ctx.newId("ntf"), kind: "cash_second_approval_given", severity: "info", created_at: at, acked_at: null,
            title: `Second approval given: ${request.purpose}`,
            body: `${user.person.name} gave the second approval after ${first.by_name}.`, link: `/decisions`,
          });
        }
      }),
    ),

    // ADD-63: a material change makes a new version that needs fresh approval; history is kept.
    r.post("/cash-requests/:id/revise", { permission: "cash.request" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      const input = parseBody(ReviseCashRequestRequest, body ?? {});
      if (["released", "partially_accounted", "accounted", "closed"].includes(request.state)) {
        throw problem("SEQUENCE_VIOLATION", "Money has already been released for this request. Ask for a change after release instead: the released money and its receipts stay as recorded.");
      }
      requireState(request, ["requested", "approved"], "change");
      const amount = input.amount ?? request.amount;
      if (amount.currency !== request.amount.currency) {
        throw problem("VALIDATION_ERROR", `Use ${request.amount.currency} for this request.`, [{ field: "amount.currency", message: `Use ${request.amount.currency}` }]);
      }
      if (!isPositiveMoney(amount)) throw problem("VALIDATION_ERROR", "The amount must be more than zero.", [{ field: "amount.amount", message: "Must be more than zero" }]);
      const lines = input.lines ?? request.lines ?? undefined;
      const charges = input.charges ?? request.charges ?? undefined;
      checkTotal(amount, lines, charges);
      const next = {
        purpose: input.purpose?.trim() ?? request.purpose,
        supplier: input.supplier !== undefined ? input.supplier.trim() || null : (request.supplier ?? null),
      };
      const changes: CashFieldChange[] = [];
      const diff = (field: string, before: string | null, after: string | null) => {
        if (before !== after) changes.push({ field, old: before, new: after });
      };
      diff("amount", moneyText(request.amount), moneyText(amount));
      diff("purpose", request.purpose, next.purpose);
      diff("supplier", request.supplier ?? null, next.supplier);
      diff("items", linesText(request.lines), linesText(lines));
      diff("charges", linesText(request.charges), linesText(charges));
      if (changes.length === 0) {
        throw problem("VALIDATION_ERROR", "Nothing changed. Change the amount, items, charges, supplier or purpose.", [{ field: "reason", message: "Nothing to change" }]);
      }
      const version = (request.version ?? 1) + 1;
      request.version = version;
      request.amount = amount;
      request.purpose = next.purpose;
      request.supplier = next.supplier;
      request.lines = lines ?? null;
      request.charges = charges ?? null;
      // A new version is checked against the budget again and needs fresh approval (ADD-63).
      const check = request.category ? checkBudget(db, request.category, amount, harareDate(ctx.clock())) : request.budget_check;
      request.budget_check = check ?? null;
      addCashEvent(ctx, request, "revised", user, amount, input.reason, { version, changes });
      request.approval = assessApproval(db, request);
      if (request.approval.required === 0) {
        request.state = "approved";
        addCashEvent(ctx, request, "approved", null, amount, "Within budget after the change", { version });
      } else {
        request.state = "requested";
        db.notifications.unshift({
          id: ctx.newId("ntf"), kind: "cash_approval_needed", severity: "info", created_at: ctx.clock().toISOString(), acked_at: null,
          title: `Changed request to approve: ${amount.amount} ${amount.currency}`,
          body: `${user.person.name} changed ${request.purpose} (version ${version}): ${input.reason.trim()}`, link: `/cash?request=${request.id}`,
        });
      }
      return ok(save(db, request));
    }),

    // ADD-65 (CQ-73): goods delivered on site. Partial deliveries are allowed; never more than ordered.
    r.post("/cash-requests/:id/deliveries", { permission: "delivery.record" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      const input = parseBody(RecordDeliveryRequest, body ?? {});
      requireState(request, ["approved", "released", "partially_accounted", "accounted", "closed"], "record a delivery on");
      const totals = lineTotals(request);
      const errors: { field: string; message: string }[] = [];
      input.lines.forEach((l, i) => {
        const line = totals[l.line_index];
        if (!line || line.ordered === null) errors.push({ field: `lines[${i}].line_index`, message: "No such item with a quantity" });
        else if (line.delivered + l.quantity > line.ordered) errors.push({ field: `lines[${i}].quantity`, message: `At most ${line.ordered - line.delivered} still to deliver` });
      });
      if (errors.length > 0) throw problem("VALIDATION_ERROR", "Check the quantities delivered.", errors);
      const at = ctx.clock().toISOString();
      const id = ctx.newId("dl");
      request.deliveries = [...(request.deliveries ?? []), { id, delivered_by_name: user.person.name, delivered_at: at, note: input.note?.trim() || null, lines: input.lines, received: null }];
      db.deliveryRecorders[id] = user.person.id;
      addCashEvent(ctx, request, "delivered", user, null, [input.lines.map((l) => `${l.quantity} × ${request.lines?.[l.line_index]?.description ?? "item"}`).join(", "), input.note?.trim()].filter(Boolean).join(". "));
      db.notifications.unshift({
        id: ctx.newId("ntf"), kind: "delivery_awaiting_receipt", severity: "info", created_at: at, acked_at: null,
        title: `Delivered on site: ${request.purpose}`, body: `${user.person.name} recorded a delivery; a Site manager confirms what was received.`,
        link: `/cash?request=${request.id}`,
      });
      return ok(save(db, request));
    }),

    // ADD-65: the Site manager's check: accepted, damaged, short. Not by whoever recorded the delivery.
    r.post("/cash-requests/:id/deliveries/:deliveryId/receive", { permission: "delivery.receive" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      const input = parseBody(ReceiveDeliveryRequest, body ?? {});
      const delivery = (request.deliveries ?? []).find((d) => d.id === params.deliveryId);
      if (!delivery) throw notFound("Delivery");
      if (delivery.received) throw problem("SEQUENCE_VIOLATION", "This delivery has already been checked.");
      if (db.deliveryRecorders[delivery.id] === user.person.id) {
        throw problem("FORBIDDEN", "You recorded this delivery: a different person confirms what was received.");
      }
      const errors: { field: string; message: string }[] = [];
      const lines = delivery.lines.map((d) => {
        const i = input.lines.findIndex((l) => l.line_index === d.line_index);
        const given = input.lines[i];
        if (!given) {
          errors.push({ field: "lines", message: `Check item ${d.line_index + 1}` });
          return { line_index: d.line_index, accepted: 0, damaged: 0, short: d.quantity };
        }
        if (given.accepted + given.damaged > d.quantity) errors.push({ field: `lines[${i}].accepted`, message: `At most ${d.quantity} were delivered` });
        return { line_index: d.line_index, accepted: given.accepted, damaged: given.damaged, short: Math.max(d.quantity - given.accepted - given.damaged, 0) };
      });
      if (errors.length > 0) throw problem("VALIDATION_ERROR", "Check the quantities received.", errors);
      if (lines.some((l) => l.damaged > 0 || l.short > 0) && !input.note?.trim()) {
        throw problem("VALIDATION_ERROR", "Say what is damaged or missing.", [{ field: "note", message: "A note is required when anything is damaged or short" }]);
      }
      const at = ctx.clock().toISOString();
      delivery.received = { received_by_name: user.person.name, received_at: at, note: input.note?.trim() || null, lines };
      addCashEvent(ctx, request, "received", user, null, [lines.map((l) => `${request.lines?.[l.line_index]?.description ?? "item"}: ${l.accepted} accepted, ${l.damaged} damaged, ${l.short} short`).join("; "), input.note?.trim()].filter(Boolean).join(". "));
      return ok(save(db, request));
    }),

    // ADD-62a: the RBZ rate for a day (CQ-72).
    r.get("/exchange-rates", { permission: "cash.view" }, ({ ctx, url }) => {
      const items = [...ctx.db().exchangeRates].sort((a, b) => b.date.localeCompare(a.date) || b.recorded_at.localeCompare(a.recorded_at));
      return ok(paginate(items, url));
    }),
    r.post("/exchange-rates", { permission: ["cash.release", "budget.approve"] }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateExchangeRateRequest, body);
      if (input.date > harareDate(ctx.clock())) {
        throw problem("VALIDATION_ERROR", "A rate cannot be for a future day.", [{ field: "date", message: "Today or earlier" }]);
      }
      const rate = {
        id: ctx.newId("fx"), date: input.date, zwg_per_usd: input.zwg_per_usd, source: input.source.trim(),
        recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(),
      };
      db.exchangeRates.push(rate);
      // Requests that waited for a rate can now be assessed.
      for (const c of db.cashRequests.filter((x) => x.state === "requested" && x.approval?.blocked_reason)) {
        c.approval = assessApproval(db, c, c.approval?.approvals ?? []);
      }
      return created(rate);
    }),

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
        // additions.md §L: the approved extra of a change after release.
        if (releaseExtra(request, input.reference, (amount, note) => addCashEvent(ctx, request, "released", user, amount, [note, input.note?.trim()].filter(Boolean).join(". ")))) return;
        requireState(request, ["approved"], "release");
        const approved = approvedAmount(request);
        const amount = input.amount ?? approved;
        sameCurrency(request, amount, "amount.amount");
        if (compareMoney(amount, approved) > 0) {
          throw problem("VALIDATION_ERROR", "You cannot release more than was approved.", [
            { field: "amount.amount", message: `At most ${approved.amount}` },
          ]);
        }
        // ADD-64: a direct purchase is paid to the supplier, with its payment reference.
        const direct = request.fulfilment === "direct_purchase";
        if (direct && !input.reference?.trim()) {
          throw problem("VALIDATION_ERROR", "Enter the payment reference.", [{ field: "reference", message: "Bank, mobile-money or cheque reference" }]);
        }
        request.released = amount;
        request.state = "released";
        request.payment_reference = input.reference?.trim() || null;
        const note = direct ? [`Paid to ${request.supplier ?? "the supplier"}, ref ${input.reference?.trim()}`, input.note?.trim()].filter(Boolean).join(". ") : input.note;
        addCashEvent(ctx, request, "released", user, amount, note);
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
