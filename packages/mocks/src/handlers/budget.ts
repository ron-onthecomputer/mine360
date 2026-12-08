import {
  AddBudgetLineRequest,
  BUDGET_MAX_DAYS,
  BudgetLineDecisionRequest,
  CreateBudgetPlanRequest,
  isPositiveMoney,
  type BudgetLineInput,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { budgetPlanView, categoryLabel, periodLabel } from "../budget";
import { harareDate } from "../clock";
import { paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { AuthedUser, MockBudgetLine, MockBudgetPlan, MockContext, MockDb } from "../types";

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

function findPlan(db: MockDb, id: string): MockBudgetPlan {
  const plan = db.budgetPlans.find((p) => p.id === id);
  if (!plan) throw notFound("Budget plan");
  return plan;
}

function newLine(ctx: MockContext, user: AuthedUser, input: BudgetLineInput): MockBudgetLine {
  return {
    id: ctx.newId("bl"), category: input.category, amount: input.amount, state: "pending",
    proposed_by_name: user.person.name, proposed_by_id: user.person.id, proposed_at: ctx.clock().toISOString(),
    decided_by_name: null, decided_at: null, decision_note: null,
  };
}

function checkLine(input: BudgetLineInput, currency: string, prefix: string) {
  const field = prefix ? `${prefix}.` : "";
  if (input.amount.currency !== currency) {
    throw problem("VALIDATION_ERROR", `Use ${currency} for this plan.`, [{ field: `${field}amount.currency`, message: `Use ${currency}` }]);
  }
  if (!isPositiveMoney(input.amount)) {
    throw problem("VALIDATION_ERROR", "The amount must be more than zero.", [{ field: `${field}amount.amount`, message: "Must be more than zero" }]);
  }
}

function tellTheBoss(ctx: MockContext, plan: MockBudgetPlan, what: string) {
  ctx.db().notifications.unshift({
    id: ctx.newId("ntf"), kind: "budget_approval_needed", severity: "info", created_at: ctx.clock().toISOString(), acked_at: null,
    title: `Budget to approve: ${periodLabel(plan.starts_on, plan.ends_on)}`, body: what, link: "/cash/budget",
  });
}

/** ADD-38: the Site manager plans, the Boss approves or rejects each line. Needs the server (INV-23). */
export function budgetHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/budget-plans", { permission: ["budget.plan", "budget.approve", "cash.release"] }, ({ ctx, url }) => {
      const db = ctx.db();
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const items = db.budgetPlans
        .filter((p) => (from === null || p.ends_on >= from) && (to === null || p.starts_on <= to))
        .sort((a, b) => b.starts_on.localeCompare(a.starts_on))
        .map((p) => budgetPlanView(db, p));
      return ok(paginate(items, url));
    }),

    r.post("/budget-plans", { permission: "budget.plan" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateBudgetPlanRequest, body);
      const days = dayNumber(input.ends_on) - dayNumber(input.starts_on) + 1;
      if (days < 1) throw problem("VALIDATION_ERROR", "The last day is before the first.", [{ field: "ends_on", message: "Cannot be before the first day" }]);
      if (days > BUDGET_MAX_DAYS) throw problem("VALIDATION_ERROR", "A plan covers at most 31 days.", [{ field: "ends_on", message: `At most ${BUDGET_MAX_DAYS} days` }]);
      if (input.ends_on < harareDate(ctx.clock())) {
        throw problem("VALIDATION_ERROR", "That period is over.", [{ field: "ends_on", message: "Cannot be in the past" }]);
      }
      const overlap = db.budgetPlans.find((p) => p.currency === input.currency && p.starts_on <= input.ends_on && input.starts_on <= p.ends_on);
      if (overlap) {
        const message = `Overlaps the plan for ${periodLabel(overlap.starts_on, overlap.ends_on)}`;
        throw problem("VALIDATION_ERROR", `${message}.`, [{ field: "starts_on", message }]);
      }
      const seen = new Set<string>();
      input.lines.forEach((line, i) => {
        checkLine(line, input.currency, `lines[${i}]`);
        if (seen.has(line.category)) {
          throw problem("VALIDATION_ERROR", "One line per category.", [{ field: `lines[${i}].category`, message: "Already in this plan" }]);
        }
        seen.add(line.category);
      });
      const plan: MockBudgetPlan = {
        id: ctx.newId("bp"), starts_on: input.starts_on, ends_on: input.ends_on, currency: input.currency,
        note: input.note?.trim() || null, created_by_name: user.person.name, created_by_id: user.person.id,
        created_at: ctx.clock().toISOString(), lines: input.lines.map((line) => newLine(ctx, user, line)),
      };
      db.budgetPlans.push(plan);
      tellTheBoss(ctx, plan, `${user.person.name} planned ${plan.lines.length} ${plan.lines.length === 1 ? "line" : "lines"}.`);
      return created(budgetPlanView(db, plan));
    }),

    r.post("/budget-plans/:id/lines", { permission: "budget.plan" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const plan = findPlan(db, params.id ?? "");
      const input = parseBody(AddBudgetLineRequest, body);
      if (plan.ends_on < harareDate(ctx.clock())) throw problem("SEQUENCE_VIOLATION", "This plan's period is over.");
      checkLine(input, plan.currency, "");
      const open = plan.lines.find((l) => l.category === input.category && l.state !== "rejected");
      if (open) {
        const message = `${categoryLabel(input.category)} already has ${open.state === "approved" ? "an approved" : "a pending"} line`;
        throw problem("VALIDATION_ERROR", `${message}.`, [{ field: "category", message }]);
      }
      const line = newLine(ctx, user, input);
      plan.lines.push(line);
      tellTheBoss(ctx, plan, `${user.person.name} proposed ${categoryLabel(input.category)}: ${input.amount.amount} ${input.amount.currency}.`);
      return created(budgetPlanView(db, plan));
    }),

    r.post("/budget-plans/:id/lines/:lineId/decision", { permission: "budget.approve" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const plan = findPlan(db, params.id ?? "");
      const line = plan.lines.find((l) => l.id === params.lineId);
      if (!line) throw notFound("Budget line");
      const input = parseBody(BudgetLineDecisionRequest, body);
      // INV-21: nobody decides what they proposed.
      if (line.proposed_by_id === user.person.id) throw problem("FORBIDDEN", "You proposed this line: someone else decides it.");
      if (line.state !== "pending") throw problem("SEQUENCE_VIOLATION", `This line is already ${line.state}.`);
      const note = input.note?.trim() || null;
      if (input.decision === "rejected" && !note) throw problem("VALIDATION_ERROR", "Say why the line is rejected.", [{ field: "note", message: "A reason is required" }]);
      line.state = input.decision;
      line.decided_by_name = user.person.name;
      line.decided_at = ctx.clock().toISOString();
      line.decision_note = note;
      return ok(budgetPlanView(db, plan));
    }),
  ];
}
