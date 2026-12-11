// additions.md §L (CQ-82): changes after release, closing what will never arrive, and what suppliers owe.
// Backend: app/modules/cash/followups.py. Same cases as backend/tests/test_cash_followups.py.
import {
  AmendCashRequestRequest,
  DecisionRequest,
  ProposeClosureRequest,
  RaiseObligationRequest,
  SettleObligationRequest,
  WaiveObligationRequest,
  type CashRequest,
  type SupplierObligation,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { APPROVAL_LIMIT_USD, inUsd } from "../approvals";
import { checkBudget } from "../budget";
import { harareDate } from "../clock";
import { closedQuantities, lineTotals } from "../deliveries";
import { lineValue, pendingAmendment, RELEASED_STATES } from "../followups";
import { paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { ok, type Router } from "../route";
import type { AuthedUser, MockContext, MockDb } from "../types";
import { addCashEvent, findCash, save } from "./cash";

const fmt = (n: number) => n.toFixed(2);

function notifyBoss(ctx: MockContext, kind: string, title: string, body: string, request: CashRequest) {
  ctx.db().notifications.unshift({ id: ctx.newId("ntf"), kind, severity: "info", created_at: ctx.clock().toISOString(), acked_at: null, title, body, link: `/cash?request=${request.id}` });
}

function findObligation(db: MockDb, id: string): { obligation: SupplierObligation; request: CashRequest } {
  for (const request of db.cashRequests) {
    const obligation = (request.obligations ?? []).find((o) => o.id === id);
    if (obligation) {
      if (obligation.status !== "open") throw problem("SEQUENCE_VIOLATION", `Already ${obligation.status}.`);
      return { obligation, request };
    }
  }
  throw notFound("Supplier obligation");
}

function approveAmendment(ctx: MockContext, request: CashRequest, a: NonNullable<CashRequest["amendments"]>[number], user: AuthedUser | null, note: string | undefined) {
  a.status = "approved";
  a.decided_by_name = user ? user.person.name : "System";
  a.decided_at = ctx.clock().toISOString();
  a.decision_note = note?.trim() || null;
  request.amount = a.new_total;
  if (a.lines) request.lines = [...(request.lines ?? []), ...a.lines];
  if (a.charges) request.charges = [...(request.charges ?? []), ...a.charges];
  addCashEvent(ctx, request, "amendment_approved", user, a.extra, note);
}

export function cashFollowupHandlers(r: Router): HttpHandler[] {
  return [
    r.post("/cash-requests/:id/amendments", { permission: "cash.request" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      const input = parseBody(AmendCashRequestRequest, body);
      if (!RELEASED_STATES.includes(request.state)) {
        throw problem("SEQUENCE_VIOLATION", "Changes after release are for released money. Before release, change the request itself (a new version).");
      }
      if (pendingAmendment(request)) throw problem("SEQUENCE_VIOLATION", "A change is already waiting: it is decided and released first.");
      if (input.extra.currency !== request.amount.currency) throw problem("VALIDATION_ERROR", `Use ${request.amount.currency}.`, [{ field: "extra.currency", message: `Use ${request.amount.currency}` }]);
      const extra = Number(input.extra.amount);
      if (!(extra > 0)) throw problem("VALIDATION_ERROR", "The extra must be more than zero.", [{ field: "extra.amount", message: "More than zero" }]);
      const parts = [...(input.lines ?? []), ...(input.charges ?? [])];
      if (parts.length > 0) {
        const total = Math.round(parts.reduce((s, p) => s + Number(p.amount.amount), 0) * 100) / 100;
        if (parts.some((p) => p.amount.currency !== input.extra.currency) || total !== extra) {
          throw problem("VALIDATION_ERROR", "The extra must be its items plus its charges.", [{ field: "extra.amount", message: `Items and charges add up to ${fmt(total)}` }]);
        }
      }
      const newTotal = Math.round((Number(request.amount.amount) + extra) * 100) / 100;
      const today = harareDate(ctx.clock());
      const lineId = request.budget_check?.line_id ?? null;
      const check = lineId && request.category ? checkBudget(db, request.category, input.extra, today) : null;
      const within = Boolean(check?.within && check.line_id === lineId);
      const usd = inUsd(db, { amount: fmt(newTotal), currency: request.amount.currency }, today).usd;
      const required = within ? 0 : usd === null || Number(usd.amount) > Number(APPROVAL_LIMIT_USD.amount) ? 2 : 1;
      const version = (request.amendments ?? []).length + 1;
      const now = ctx.clock().toISOString();
      const amendment = {
        id: ctx.newId("am"), version, extra: { amount: fmt(extra), currency: input.extra.currency }, new_total: { amount: fmt(newTotal), currency: request.amount.currency },
        reason: input.reason.trim(), lines: input.lines ?? null, charges: input.charges ?? null, requested_by_name: user.person.name, requested_at: now,
        status: "requested" as const, approvals_required: required, approvals: [], total_usd: usd, within_budget: within, decided_by_name: null, decided_at: null, decision_note: null,
      };
      request.amendments = [...(request.amendments ?? []), amendment];
      db.amendmentPeople[amendment.id] = { requested_by: user.person.id, approvers: [] };
      addCashEvent(ctx, request, "amendment_requested", user, amendment.extra, `Change ${version}: +${fmt(extra)} ${request.amount.currency}, new total ${fmt(newTotal)}. ${input.reason.trim()}`);
      if (within) approveAmendment(ctx, request, amendment, null, "Within budget");
      else notifyBoss(ctx, "cash_amendment_needs_approval", `Change after release: +${fmt(extra)} ${request.amount.currency}`, `${user.person.name}: ${request.purpose}. New total ${fmt(newTotal)} ${request.amount.currency}.${required === 2 ? " Needs two different executives." : ""}`, request);
      return ok(save(db, request));
    }),

    r.post("/cash-requests/:id/amendments/:amendmentId/:decision", { permission: "cash.approve" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      if (params.decision !== "approve" && params.decision !== "reject") throw notFound("Action");
      const input = parseBody(DecisionRequest, body ?? {});
      const a = (request.amendments ?? []).find((x) => x.id === params.amendmentId);
      if (!a) throw notFound("Change");
      if (a.status !== "requested") throw problem("SEQUENCE_VIOLATION", `This change is already ${a.status}.`);
      const people = db.amendmentPeople[a.id] ?? { requested_by: "", approvers: [] };
      // INV-21: whoever asked for the change, or for the money, never decides it.
      if (user.person.id === people.requested_by || user.person.id === db.cashRequesters[request.id]) throw problem("FORBIDDEN", "You asked for this: a different executive decides it.");
      if (params.decision === "reject") {
        if (!input.note?.trim()) throw problem("VALIDATION_ERROR", "Say why.", [{ field: "note", message: "A reason is required" }]);
        Object.assign(a, { status: "rejected", decided_by_name: user.person.name, decided_at: ctx.clock().toISOString(), decision_note: input.note.trim() });
        addCashEvent(ctx, request, "amendment_rejected", user, null, input.note);
        return ok(save(db, request));
      }
      if (people.approvers.includes(user.person.id)) throw problem("APPROVAL_ALREADY_GIVEN", "You approved this change: a different executive gives the second.");
      people.approvers.push(user.person.id);
      db.amendmentPeople[a.id] = people;
      a.approvals = [...a.approvals, { by_name: user.person.name, at: ctx.clock().toISOString() }];
      if (a.approvals.length < a.approvals_required) {
        addCashEvent(ctx, request, "amendment_approval_given", user, a.extra, input.note);
        notifyBoss(ctx, "cash_amendment_second_approval", "Change after release: second approval needed", `${request.purpose}. First approved by ${user.person.name}; a different executive must approve.`, request);
      } else {
        approveAmendment(ctx, request, a, user, input.note);
      }
      return ok(save(db, request));
    }),

    r.post("/cash-requests/:id/closures", { permission: "delivery.receive" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      const input = parseBody(ProposeClosureRequest, body);
      if (request.state === "requested" || request.state === "rejected") throw problem("SEQUENCE_VIOLATION", "Nothing is ordered yet: reject or change the request instead.");
      if ((request.closures ?? []).some((c) => c.status === "proposed")) throw problem("SEQUENCE_VIOLATION", "A closure is already waiting for an executive.");
      const totals = lineTotals(request);
      const closed = closedQuantities(request);
      const errors: { field: string; message: string }[] = [];
      input.lines.forEach((l, i) => {
        const t = totals[l.line_index];
        if (!t || t.ordered === null) return errors.push({ field: `lines[${i}].line_index`, message: "No such item with a quantity" });
        const outstanding = t.ordered - t.accepted - (closed.get(l.line_index) ?? 0);
        if (l.quantity > outstanding + 1e-9) errors.push({ field: `lines[${i}].quantity`, message: `At most ${outstanding} outstanding` });
      });
      if (errors.length > 0) throw problem("VALIDATION_ERROR", "Check the quantities to close.", errors);
      const values = input.lines.map((l) => lineValue(request, l.line_index, l.quantity));
      const value = values.some((v) => v !== null) ? values.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
      const closure = {
        id: ctx.newId("cl"), lines: input.lines, reason: input.reason.trim(), value: value === null ? null : { amount: fmt(value), currency: request.amount.currency },
        proposed_by_name: user.person.name, proposed_at: ctx.clock().toISOString(), status: "proposed" as const, decided_by_name: null, decided_at: null, decision_note: null,
      };
      request.closures = [...(request.closures ?? []), closure];
      db.closureProposers[closure.id] = user.person.id;
      const what = input.lines.map((l) => `${l.quantity} × ${request.lines?.[l.line_index]?.description ?? "item"}`).join(", ");
      addCashEvent(ctx, request, "closure_proposed", user, closure.value, `${what}: ${closure.reason}`);
      notifyBoss(ctx, "cash_closure_proposed", `Close undelivered goods: ${request.purpose}`, `${user.person.name} proposes closing ${what}.`, request);
      return ok(save(db, request));
    }),

    r.post("/cash-requests/:id/closures/:closureId/:decision", { permission: "cash.approve" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      if (params.decision !== "approve" && params.decision !== "reject") throw notFound("Action");
      const input = parseBody(DecisionRequest, body ?? {});
      const c = (request.closures ?? []).find((x) => x.id === params.closureId);
      if (!c) throw notFound("Closure");
      if (c.status !== "proposed") throw problem("SEQUENCE_VIOLATION", `This closure is already ${c.status}.`);
      if (db.closureProposers[c.id] === user.person.id) throw problem("FORBIDDEN", "You proposed this closure: an executive who did not decides it.");
      const note = input.note?.trim() || null;
      if (params.decision === "reject" && !note) throw problem("VALIDATION_ERROR", "Say why.", [{ field: "note", message: "A reason is required" }]);
      const status = params.decision === "approve" ? ("approved" as const) : ("rejected" as const);
      Object.assign(c, { status, decided_by_name: user.person.name, decided_at: ctx.clock().toISOString(), decision_note: note });
      addCashEvent(ctx, request, `closure_${status}`, user, null, note ?? undefined);
      if (status === "approved" && c.value && request.fulfilment === "direct_purchase" && Number(request.released.amount) > 0) {
        // Paid to the supplier for goods that will not come: the supplier owes the money back.
        const obligation: SupplierObligation = {
          id: ctx.newId("so"), cash_request_id: request.id, purpose: request.purpose, supplier: request.supplier ?? null, kind: "refund", line_index: null, item: null, quantity: null,
          amount: c.value, reason: `Paid for goods closed as not delivered: ${c.reason}`, status: "open", raised_by_name: user.person.name, raised_at: ctx.clock().toISOString(),
          settlement: null, settled_by_name: null, settled_at: null, settlement_note: null, settlement_reference: null, into_site_cash: false,
        };
        request.obligations = [...(request.obligations ?? []), obligation];
        db.obligationRaisers[obligation.id] = user.person.id;
      }
      return ok(save(db, request));
    }),

    r.post("/cash-requests/:id/obligations", { permission: "delivery.receive" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const request = findCash(db, user, params.id ?? "");
      const input = parseBody(RaiseObligationRequest, body);
      if (request.state === "requested" || request.state === "rejected") throw problem("SEQUENCE_VIOLATION", "Nothing is paid or ordered yet.");
      let amount: SupplierObligation["amount"] = null;
      if (input.kind === "replacement") {
        if (input.line_index === undefined || input.quantity === undefined) {
          throw problem("VALIDATION_ERROR", "Say which item and how many.", [{ field: input.line_index === undefined ? "line_index" : "quantity", message: "Required for a replacement" }]);
        }
        if (input.line_index >= (request.lines ?? []).length) throw problem("VALIDATION_ERROR", "No such item.", [{ field: "line_index", message: "No such item" }]);
      } else {
        if (!input.amount) throw problem("VALIDATION_ERROR", "How much is owed?", [{ field: "amount.amount", message: "Required for a refund or credit" }]);
        if (input.amount.currency !== request.amount.currency || !(Number(input.amount.amount) > 0)) throw problem("VALIDATION_ERROR", `A ${request.amount.currency} amount above zero.`, [{ field: "amount.amount", message: "Check" }]);
        if (Number(input.amount.amount) > Number(request.amount.amount)) throw problem("VALIDATION_ERROR", "More than the request.", [{ field: "amount.amount", message: `At most ${request.amount.amount}` }]);
        amount = { amount: Number(input.amount.amount).toFixed(2), currency: input.amount.currency };
      }
      const replacement = input.kind === "replacement";
      const obligation: SupplierObligation = {
        id: ctx.newId("so"), cash_request_id: request.id, purpose: request.purpose, supplier: request.supplier ?? null, kind: input.kind,
        line_index: replacement ? (input.line_index ?? null) : null, item: replacement ? (request.lines?.[input.line_index ?? 0]?.description ?? null) : null,
        quantity: replacement ? (input.quantity ?? null) : null, amount, reason: input.reason.trim(), status: "open", raised_by_name: user.person.name,
        raised_at: ctx.clock().toISOString(), settlement: null, settled_by_name: null, settled_at: null, settlement_note: null, settlement_reference: null, into_site_cash: false,
      };
      request.obligations = [...(request.obligations ?? []), obligation];
      db.obligationRaisers[obligation.id] = user.person.id;
      addCashEvent(ctx, request, "obligation_raised", user, amount, `${input.kind}: ${input.reason.trim()}`);
      return ok(save(db, request));
    }),

    r.get("/supplier-obligations", { permission: "cash.view" }, ({ ctx, url }) => {
      const status = url.searchParams.get("status");
      const items = ctx
        .db()
        .cashRequests.flatMap((c) => c.obligations ?? [])
        .filter((o) => status === null || o.status === status)
        .sort((a, b) => b.raised_at.localeCompare(a.raised_at));
      return ok(paginate(items, url));
    }),

    r.post("/supplier-obligations/:id/settle", { permission: ["delivery.receive", "cash.release"] }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(SettleObligationRequest, body);
      const { obligation: o, request } = findObligation(db, params.id ?? "");
      const expected = { replacement: "replaced", refund: "refunded", credit: "credited" }[o.kind];
      const allowed = o.kind === "replacement" ? ["replaced"] : ["refunded", "credited"];
      if (!allowed.includes(input.settlement)) throw problem("VALIDATION_ERROR", `This is settled as ${expected}.`, [{ field: "settlement", message: `Use ${expected}` }]);
      if (input.settlement === "replaced" && !user.permissions.includes("delivery.receive")) throw problem("FORBIDDEN", "A Site manager confirms a replacement was received.");
      if (input.settlement !== "replaced" && !user.permissions.includes("cash.release")) throw problem("FORBIDDEN", "The cashier records a refund or a credit.");
      if (input.settlement === "refunded" && !input.reference?.trim() && !input.into_site_cash) throw problem("VALIDATION_ERROR", "How was it refunded?", [{ field: "reference", message: "A reference, or tick 'handed to the cashier'" }]);
      Object.assign(o, {
        status: "settled", settlement: input.settlement, settled_by_name: user.person.name, settled_at: ctx.clock().toISOString(),
        settlement_note: input.note?.trim() || null, settlement_reference: input.reference?.trim() || null, into_site_cash: input.settlement === "refunded" && Boolean(input.into_site_cash),
      });
      addCashEvent(ctx, request, "obligation_settled", user, o.amount, `${input.settlement}. ${input.note ?? ""}`);
      save(db, request);
      return ok(o);
    }),

    r.post("/supplier-obligations/:id/waive", { permission: "cash.approve" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(WaiveObligationRequest, body);
      const { obligation: o, request } = findObligation(db, params.id ?? "");
      if (db.obligationRaisers[o.id] === user.person.id) throw problem("FORBIDDEN", "You raised this: a different executive waives it.");
      Object.assign(o, { status: "waived", settlement: "waived", settled_by_name: user.person.name, settled_at: ctx.clock().toISOString(), settlement_note: input.reason.trim() });
      addCashEvent(ctx, request, "obligation_waived", user, o.amount, input.reason);
      save(db, request);
      return ok(o);
    }),
  ];
}
