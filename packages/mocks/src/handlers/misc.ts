import {
  addMoney,
  CreateDelayNoteRequest,
  CreateProblemReportRequest,
  OverviewParams,
  zeroMoney,
  type FieldReportReceipt,
  type OverviewSummary,
  type PlatformHealth,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { addSeconds, harareDate, harareDayBounds } from "../clock";
import { computeEstimates } from "../estimates";
import { canSeeDeployment, canSeeSection, paginate, personName } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { MockContext } from "../types";
import { reconciliationRows } from "./fuel";

function receiptFor(ctx: MockContext, prefix: string, clientId: string): FieldReportReceipt {
  return { id: ctx.newId(prefix), client_id: clientId, received_at: ctx.clock().toISOString() };
}

export function miscHandlers(r: Router): HttpHandler[] {
  return [
    /* ------------------------------ offline-capable reports (INV-22) ---------------------- */
    r.post("/problem-reports", { permission: "field_report.create" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateProblemReportRequest, body);
      // client_id makes a resend safe even if the outbox lost the idempotency key.
      const existing = db.problemReports.find((p) => p.client_id === input.client_id && p.reported_by_id === user.person.id);
      if (existing) return ok({ id: existing.id, client_id: existing.client_id, received_at: existing.received_at });
      const receipt = receiptFor(ctx, "prb", input.client_id);
      const kind = input.kind ?? "problem";
      const machine = input.equipment_id ? db.equipment.find((e) => e.id === input.equipment_id) : undefined;
      if (input.equipment_id && !machine) {
        throw problem("VALIDATION_ERROR", "Choose one of the site's machines.", [{ field: "equipment_id", message: "Unknown machine" }]);
      }
      // The reporter's machine today, when they did not name one (a Safety stop or breakdown from the cab).
      const ownDeployment = db.deployments.find(
        (d) => d.operator.id === user.person.id && ["released", "departed", "working", "paused", "finished"].includes(d.status),
      );
      const equipmentId = machine?.id ?? (kind === "safety_stop" || kind === "breakdown" ? ownDeployment?.primary_equipment.id : undefined);
      const sectionId = machine?.section_id ?? ownDeployment?.section_id ?? user.person.section_ids[0];
      db.problemReports.push({
        ...receipt,
        kind,
        equipment_id: equipmentId,
        section_id: sectionId,
        status: "open",
        description: input.description.trim(),
        reported_by_id: user.person.id,
        occurred_at: input.occurred_at,
        lat: input.lat,
        lon: input.lon,
        has_photo: Boolean(input.photo),
        photo: input.photo,
      });
      const code = equipmentId ? db.equipment.find((e) => e.id === equipmentId)?.code : undefined;
      const TITLES = {
        safety_stop: `SAFETY STOP by ${user.person.name}${code ? ` (${code})` : ""}`,
        breakdown: `Breakdown reported by ${user.person.name}${code ? ` (${code})` : ""}`,
        unsafe_condition: `Unsafe condition reported by ${user.person.name}`,
        problem: `Problem reported by ${user.person.name}`,
      } as const;
      db.notifications.unshift({
        id: ctx.newId("ntf"),
        kind: kind === "problem" ? "problem_report" : kind,
        title: TITLES[kind],
        body: input.description.trim().slice(0, 140),
        // SCP-13: a Safety stop is always critical.
        severity: kind === "safety_stop" ? "critical" : "warning",
        link: "/shift/problem-reports",
        created_at: receipt.received_at,
        acked_at: null,
      });
      return created(receipt);
    }),

    r.post("/delay-notes", { permission: "field_report.create" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateDelayNoteRequest, body);
      const deployment = db.deployments.find((d) => d.id === input.deployment_id);
      if (!deployment || !canSeeDeployment(user, deployment)) {
        throw problem("VALIDATION_ERROR", "Choose one of your deployments.", [{ field: "deployment_id", message: "Not one of your deployments" }]);
      }
      const existing = db.delayNotes.find((n) => n.client_id === input.client_id && n.reported_by_id === user.person.id);
      if (existing) return ok({ id: existing.id, client_id: existing.client_id, received_at: existing.received_at });
      const receipt = receiptFor(ctx, "dly", input.client_id);
      db.delayNotes.push({
        ...receipt,
        deployment_id: deployment.id,
        reason: input.reason.trim(),
        reported_by_id: user.person.id,
        occurred_at: input.occurred_at,
        late: Date.parse(receipt.received_at) - Date.parse(input.occurred_at) > 15 * 60_000,
      });
      db.notifications.unshift({
        id: ctx.newId("ntf"),
        kind: "delay_note",
        title: `Delay note for ${deployment.primary_equipment.code} by ${user.person.name}`,
        body: input.reason.trim().slice(0, 140),
        severity: "info",
        link: `/deployments/${deployment.id}`,
        created_at: receipt.received_at,
        acked_at: null,
      });
      return created(receipt);
    }),

    // ADD-04: what held each machine up; employees see their own notes.
    r.get("/delay-notes", { permission: ["field_report.create", "overview.view"] }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const wantedDeployment = url.searchParams.get("deployment_id");
      const wantedSection = url.searchParams.get("section_id");
      const items = db.delayNotes
        .flatMap((note) => {
          const d = db.deployments.find((x) => x.id === note.deployment_id);
          if (!d) return [];
          const visible = user.person.role === "employee" ? note.reported_by_id === user.person.id : canSeeSection(user, d.section_id);
          if (!visible || (wantedDeployment && d.id !== wantedDeployment) || (wantedSection && d.section_id !== wantedSection)) return [];
          return [
            {
              id: note.id,
              deployment_id: d.id,
              equipment_code: d.primary_equipment.code,
              section_id: d.section_id,
              reason: note.reason,
              reported_by_name: personName(db, note.reported_by_id),
              occurred_at: note.occurred_at,
              received_at: note.received_at,
              late: note.late,
            },
          ];
        })
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
      return ok(paginate(items, url));
    }),

    /* ------------------------------------ notifications ----------------------------------- */
    r.get("/notifications", {}, ({ ctx, url }) =>
      ok(paginate([...ctx.db().notifications].sort((a, b) => b.created_at.localeCompare(a.created_at)), url)),
    ),

    r.post("/notifications/:id/ack", {}, ({ ctx, params }) => {
      const notification = ctx.db().notifications.find((n) => n.id === params.id);
      if (!notification) throw notFound("Notification");
      notification.acked_at ??= ctx.clock().toISOString();
      return ok(notification);
    }),

    /* -------------------------------------- overview -------------------------------------- */
    r.get("/overview", { permission: "overview.view" }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const params = parseBody(OverviewParams, { date: url.searchParams.get("date") ?? undefined });
      const date = params.date ?? harareDate(ctx.clock());
      const { from, to } = harareDayBounds(date);
      const inDay = (iso: string) => iso >= from && iso < to;
      const deployments = db.deployments.filter(
        (d) => d.status !== "cancelled" && canSeeDeployment(user, d) && inDay(d.planned_start_at),
      );
      const cash = db.cashRequests.filter((c) => canSeeSection(user, c.section_id));
      const spend = cash
        .flatMap((c) => c.events)
        .filter((e) => e.kind === "released" && e.amount?.currency === "USD" && inDay(e.occurred_at))
        .reduce((sum, e) => (e.amount ? addMoney(sum, e.amount) : sum), zeroMoney("USD"));
      const unexplained = cash
        .filter((c) => c.unexplained.currency === "USD")
        .reduce((sum, c) => addMoney(sum, c.unexplained), zeroMoney("USD"));

      // Machine states from deployment status; a stale tracker overrides (INV-14).
      const machines = { working: 0, idle: 0, travelling: 0, off: 0, stale: 0 };
      for (const machine of db.equipment) {
        const tracker = db.platform.devices.find((d) => d.kind === "gps_tracker" && d.name === `Tracker ${machine.code}`);
        if (tracker?.status === "stale") {
          machines.stale += 1;
          continue;
        }
        const active = db.deployments.find(
          (d) =>
            ["released", "departed", "working", "paused", "finished"].includes(d.status) &&
            (d.primary_equipment.id === machine.id || d.support_equipment.some((s) => s.id === machine.id)),
        );
        const state = active?.status;
        if (state === "working") machines.working += 1;
        else if (state === "departed" || state === "finished") machines.travelling += 1;
        else if (state === "paused" || state === "released") machines.idle += 1;
        else machines.off += 1;
      }

      const estimates = deployments.map((d) => computeEstimates(db, d, ctx.clock()));
      const expected = estimates.map((e) => e.output.expected_t.value).filter((v): v is number => v !== null);
      const measured = estimates.map((e) => e.output.measured_t.value).filter((v): v is number => v !== null);
      const summary: OverviewSummary = {
        spend_today: spend,
        cash_unexplained: unexplained,
        fuel_concerns: reconciliationRows(db, ctx.clock()).filter((row) => row.date === date && row.variance_flag).length,
        machines,
        output: {
          expected_t: expected.length > 0 ? Math.round(expected.reduce((a, b) => a + b, 0) * 100) / 100 : null,
          // INV-10: null until something is measured; never filled with the estimate.
          measured_t: measured.length > 0 ? Math.round(measured.reduce((a, b) => a + b, 0) * 100) / 100 : null,
        },
        open_alerts: db.notifications.filter((n) => !n.acked_at && n.severity !== "info").length,
      };
      return ok(summary);
    }),

    /* -------------------------------------- platform -------------------------------------- */
    r.get("/platform/health", { permission: "platform.health" }, ({ ctx }) => {
      const now = ctx.clock().toISOString();
      const platform = ctx.db().platform;
      const health: PlatformHealth = {
        ...platform,
        ws_connections: 7,
        devices: platform.devices.map((d) => (d.status === "ok" ? { ...d, last_seen_at: addSeconds(now, -15) } : d)),
      };
      return ok(health);
    }),
  ];
}
