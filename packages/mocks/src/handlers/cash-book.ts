// additions.md §L (CQ-83): the site cash book. Backend: app/modules/cashbook.
import { CreateCashBookEntryRequest } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { cashBook, entryLine, ENTRY_TEXT } from "../cash-book";
import { parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";

const MAX_DAYS = 370;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FUTURE_SLACK_MS = 5 * 60_000;

export function cashBookHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/cash-book", { permission: ["cash.view", "executive.view"] }, ({ ctx, url }) => {
      const from = url.searchParams.get("from") ?? "";
      const to = url.searchParams.get("to") ?? "";
      if (!DATE.test(from)) throw problem("VALIDATION_ERROR", "Choose the period.", [{ field: "from", message: "A date is required" }]);
      if (!DATE.test(to)) throw problem("VALIDATION_ERROR", "Choose the period.", [{ field: "to", message: "A date is required" }]);
      if (to <= from) throw problem("VALIDATION_ERROR", "The period is empty.", [{ field: "to", message: "Must be after from" }]);
      if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_DAYS) throw problem("VALIDATION_ERROR", "At most a year at a time.", [{ field: "to", message: `At most ${MAX_DAYS} days` }]);
      return ok(cashBook(ctx.db(), from, to));
    }),

    r.post("/cash-book/entries", { permission: "cash.release" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateCashBookEntryRequest, body);
      if (!(Number(input.amount.amount) > 0)) throw problem("VALIDATION_ERROR", "More than zero.", [{ field: "amount.amount", message: "Must be more than zero" }]);
      if (Date.parse(input.occurred_at) > ctx.clock().getTime() + FUTURE_SLACK_MS) throw problem("VALIDATION_ERROR", "That has not happened yet.", [{ field: "occurred_at", message: "Cannot be in the future" }]);
      const opening = db.cashBookEntries.find((e) => e.kind === "opening" && e.amount.currency === input.amount.currency);
      if (input.kind === "opening" && opening) {
        throw problem("SEQUENCE_VIOLATION", `The ${input.amount.currency} opening balance was recorded by ${opening.recorded_by_name}. Record a transfer in or out for any difference.`);
      }
      if (input.kind !== "opening" && !opening) throw problem("VALIDATION_ERROR", `Record the ${input.amount.currency} opening balance first.`, [{ field: "kind", message: "Opening balance first" }]);
      if (input.kind !== "opening" && opening && Date.parse(input.occurred_at) < Date.parse(opening.occurred_at)) {
        throw problem("VALIDATION_ERROR", "Before the opening balance.", [{ field: "occurred_at", message: "After the opening balance" }]);
      }
      if (input.kind !== "opening" && !input.reference?.trim()) throw problem("VALIDATION_ERROR", "Enter the transfer reference.", [{ field: "reference", message: "Bank or voucher reference" }]);
      const entry = {
        id: ctx.newId("cb"), kind: input.kind, amount: { amount: Number(input.amount.amount).toFixed(2), currency: input.amount.currency }, occurred_at: input.occurred_at,
        reference: input.reference?.trim() || null, note: input.note?.trim() || null, recorded_by_id: user.person.id, recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(),
      };
      db.cashBookEntries.push(entry);
      const line = entryLine(entry);
      return created({
        id: line.id, kind: line.kind, direction: line.direction, amount: entry.amount, occurred_at: line.at, description: ENTRY_TEXT[entry.kind] + (entry.note ? `: ${entry.note}` : ""),
        reference: line.reference, recorded_by_name: line.by, link: null, balance_after: null,
      });
    }),
  ];
}
