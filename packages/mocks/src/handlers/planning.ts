import { CreateOreGradingRequest, IsoDate, SetDailyPlanRequest, SetTaskPlanRequest, type DeploymentTaskPlan } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { addDays, harareDate } from "../clock";
import { canSeeDeployment, paginate } from "../helpers";
import { dailyPlanView, gradingView, planPeriod } from "../planning";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { MockDb } from "../types";
import { harareClock } from "./deployments";

const PLAN_READERS = ["production.view", "shift.plan", "fuel.view"] as const;
const MAX_PERIOD_DAYS = 62;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

function workArea(db: MockDb, id: string, field: string) {
  const area = db.geofences.find((g) => g.id === id && g.kind === "work_area");
  if (!area) throw problem("VALIDATION_ERROR", "Choose one of the site's work areas.", [{ field, message: "Choose one of the site's work areas" }]);
  return area;
}

function taskPlanView(db: MockDb, deploymentId: string): DeploymentTaskPlan {
  const plan = db.taskPlans[deploymentId];
  return { deployment_id: deploymentId, tasks: plan?.tasks ?? [], set_by_name: plan?.set_by_name ?? null, set_at: plan?.set_at ?? null };
}

/** Phase 4 of addons-4.md: ore grading, the daily production and fuel plan, the excavator task plan. */
export function planningHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/ore-gradings", { permission: [...PLAN_READERS, "deployment.release"] }, ({ ctx, url }) => {
      const db = ctx.db();
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const items = db.oreGradings
        .filter((g) => (from === null || g.date >= from) && (to === null || g.date <= to))
        .sort((a, b) => b.date.localeCompare(a.date) || b.entered_at.localeCompare(a.entered_at))
        .map((g) => gradingView(db, g));
      return ok(paginate(items, url));
    }),

    // ADD-43: the Site manager enters what the geologist said. A later grading replaces it for planning.
    r.post("/ore-gradings", { permission: "shift.plan" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateOreGradingRequest, body);
      const area = workArea(db, input.work_area_id, "work_area_id");
      const today = harareDate(ctx.clock());
      if (input.date < today) throw problem("VALIDATION_ERROR", "That day is over.", [{ field: "date", message: "Cannot be in the past" }]);
      if (input.date > addDays(today, 31)) throw problem("VALIDATION_ERROR", "Too far ahead.", [{ field: "date", message: "At most 31 days ahead" }]);
      const grading = {
        id: ctx.newId("og"),
        date: input.date,
        work_area: { id: area.id, name: area.name },
        sand_pct: input.sand_pct,
        rock_pct: Math.round((100 - input.sand_pct) * 100) / 100,
        grade_g_per_t: input.grade_g_per_t,
        label: input.label,
        geologist_name: input.geologist_name.trim(),
        note: input.note?.trim() || null,
        entered_by_name: user.person.name,
        entered_at: ctx.clock().toISOString(),
      };
      db.oreGradings.push(grading);
      return created(gradingView(db, grading));
    }),

    r.get("/production-plans", { permission: [...PLAN_READERS] }, ({ ctx, url }) => {
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      if (!IsoDate.safeParse(from).success || !IsoDate.safeParse(to).success) {
        throw problem("VALIDATION_ERROR", "Give the period.", [{ field: "from", message: "from and to are dates (YYYY-MM-DD)" }]);
      }
      const span = dayNumber(to ?? "") - dayNumber(from ?? "") + 1;
      if (span < 1 || span > MAX_PERIOD_DAYS) throw problem("VALIDATION_ERROR", "Choose up to 62 days.", [{ field: "to", message: `1 to ${MAX_PERIOD_DAYS} days` }]);
      return ok(planPeriod(ctx.db(), from ?? "", to ?? "", ctx.clock()));
    }),

    // ADD-44, ADD-51: the day's plan, replaced as a whole until the day is over.
    r.put("/production-plans/:date", { permission: "shift.plan" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const date = params.date ?? "";
      if (!IsoDate.safeParse(date).success) throw notFound("Production plan");
      if (date < harareDate(ctx.clock())) throw problem("SEQUENCE_VIOLATION", "This day is over; its plan can no longer change.");
      const input = parseBody(SetDailyPlanRequest, body);
      if (input.fuel_lines.length === 0 && input.area_lines.length === 0) {
        throw problem("VALIDATION_ERROR", "Plan at least one machine or work area.", [{ field: "area_lines", message: "Plan at least one machine or work area" }]);
      }
      const seen = new Set<string>();
      input.fuel_lines.forEach((line, i) => {
        if (!db.equipment.some((e) => e.id === line.equipment_id)) {
          throw problem("VALIDATION_ERROR", "Unknown machine.", [{ field: `fuel_lines[${i}].equipment_id`, message: "No such machine" }]);
        }
        if (seen.has(line.equipment_id)) throw problem("VALIDATION_ERROR", "One line per machine.", [{ field: `fuel_lines[${i}].equipment_id`, message: "Already planned" }]);
        seen.add(line.equipment_id);
        if (line.fuel_l + line.oil_l + line.grease_kg === 0) {
          throw problem("VALIDATION_ERROR", "Plan some fuel, oil or grease.", [{ field: `fuel_lines[${i}].fuel_l`, message: "Plan some fuel, oil or grease" }]);
        }
      });
      const areas = new Set<string>();
      input.area_lines.forEach((line, i) => {
        workArea(db, line.work_area_id, `area_lines[${i}].work_area_id`);
        if (areas.has(line.work_area_id)) throw problem("VALIDATION_ERROR", "One line per work area.", [{ field: `area_lines[${i}].work_area_id`, message: "Already planned" }]);
        areas.add(line.work_area_id);
      });
      const plan = {
        date,
        note: input.note?.trim() || null,
        set_by_name: user.person.name,
        set_at: ctx.clock().toISOString(),
        fuel_lines: input.fuel_lines,
        area_lines: input.area_lines,
      };
      const index = db.dailyPlans.findIndex((p) => p.date === date);
      if (index >= 0) db.dailyPlans[index] = plan;
      else db.dailyPlans.push(plan);
      return ok(dailyPlanView(db, plan, ctx.clock()));
    }),

    r.get("/deployments/:id/task-plan", { permission: "deployment.view" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const deployment = db.deployments.find((d) => d.id === params.id);
      if (!deployment || !canSeeDeployment(user, deployment)) throw notFound("Deployment");
      return ok(taskPlanView(db, deployment.id));
    }),

    // ADD-48: what the excavator does when; set after release and adjustable during the shift.
    r.put("/deployments/:id/task-plan", { permission: "deployment.release" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const deployment = db.deployments.find((d) => d.id === params.id);
      if (!deployment || !canSeeDeployment(user, deployment)) throw notFound("Deployment");
      if (deployment.status === "returned" || deployment.status === "cancelled") {
        throw problem("SEQUENCE_VIOLATION", `This deployment is ${deployment.status}; its task plan can no longer change.`);
      }
      const input = parseBody(SetTaskPlanRequest, body);
      const start = Date.parse(deployment.planned_start_at);
      const finish = Date.parse(deployment.planned_finish_at);
      let previousEnd = Number.NEGATIVE_INFINITY;
      const tasks = input.tasks.map((task, i) => {
        const from = Date.parse(task.from_at);
        const to = Date.parse(task.to_at);
        const field = (name: string) => `tasks[${i}].${name}`;
        if (task.kind === "other" && !task.other_text?.trim()) throw problem("VALIDATION_ERROR", "Say what the task is.", [{ field: field("other_text"), message: "Say what the task is" }]);
        if (to <= from) throw problem("VALIDATION_ERROR", "A task ends after it starts.", [{ field: field("to_at"), message: "Must end after it starts" }]);
        if (from < start) throw problem("VALIDATION_ERROR", "Before the planned start.", [{ field: field("from_at"), message: `Before the planned start (${harareClock(deployment.planned_start_at)})` }]);
        if (to > finish) throw problem("VALIDATION_ERROR", "After the planned finish.", [{ field: field("to_at"), message: `After the planned finish (${harareClock(deployment.planned_finish_at)})` }]);
        if (from < previousEnd) throw problem("VALIDATION_ERROR", "Tasks overlap.", [{ field: field("from_at"), message: "Overlaps the task before" }]);
        previousEnd = to;
        return { id: ctx.newId("tk"), kind: task.kind, other_text: task.kind === "other" ? (task.other_text?.trim() ?? null) : null, from_at: new Date(from).toISOString(), to_at: new Date(to).toISOString() };
      });
      db.taskPlans[deployment.id] = { tasks, set_by_name: user.person.name, set_at: ctx.clock().toISOString() };
      return ok(taskPlanView(db, deployment.id));
    }),
  ];
}
