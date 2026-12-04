import type { AuditEntry, PlatformUser, Role } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { byNewest, paginate } from "../helpers";
import { ok, type Router } from "../route";
import type { MockDb } from "../types";

const EVENT_LABEL: Record<string, string> = {
  released: "released",
  departed: "departure recorded",
  work_started: "work start recorded",
  paused: "paused",
  resumed: "resumed",
  fuel_added: "fuel added",
  finished: "finish recorded",
  returned: "return recorded",
  cancelled: "release cancelled",
};

/**
 * The audit log, built from what the mock database already holds: every record a person entered
 * (deployment times, cash steps, fuel movements, material records, correction requests).
 */
export function auditEntries(db: MockDb): AuditEntry[] {
  const roleOf = (name: string): Role | null => db.people.find((p) => p.name === name)?.role ?? null;
  const entry = (e: Omit<AuditEntry, "tenant_id" | "actor_role">): AuditEntry => ({ ...e, tenant_id: db.tenantId, actor_role: roleOf(e.actor_name) });
  const code = (deploymentId: string) => db.deployments.find((d) => d.id === deploymentId)?.primary_equipment.code ?? deploymentId;

  const entries: AuditEntry[] = [
    ...db.events
      .filter((e) => e.reported_by_name)
      .map((e) =>
        entry({
          id: `aud_${e.id}`,
          occurred_at: e.recorded_at,
          actor_name: e.reported_by_name ?? "",
          action: `deployment.${e.kind}`,
          target_type: "deployment",
          target_id: e.deployment_id,
          summary: `${code(e.deployment_id)}: ${EVENT_LABEL[e.kind] ?? e.kind} (${e.source})`,
        }),
      ),
    ...db.cashRequests.flatMap((c) =>
      c.events.map((e) =>
        entry({
          id: `aud_${e.id}`,
          occurred_at: e.occurred_at,
          actor_name: e.actor_name,
          action: `cash.${e.kind}`,
          target_type: "cash_request",
          target_id: c.id,
          summary: `${c.purpose}: ${e.kind.replace(/_/g, " ")}${e.amount ? ` ${e.amount.amount} ${e.amount.currency}` : ""}`,
        }),
      ),
    ),
    ...db.fuelMovements.map((m) =>
      entry({
        id: `aud_${m.id}`,
        occurred_at: m.occurred_at,
        actor_name: m.recorded_by_name,
        action: `fuel.${m.kind}`,
        target_type: "fuel_movement",
        target_id: m.id,
        summary: `${m.kind.replace(/_/g, " ")} ${m.litres} L${m.equipment_code ? ` to ${m.equipment_code}` : ""}`,
      }),
    ),
    ...db.materialRecords.map((m) =>
      entry({
        id: `aud_${m.id}`,
        occurred_at: m.occurred_at,
        actor_name: m.confirmed_by_name,
        action: "production.record",
        target_type: "material_record",
        target_id: m.id,
        summary: `${m.stage.replace(/_/g, " ")} ${m.quantity} ${m.unit} (${m.method})`,
      }),
    ),
    ...db.corrections.map((c) =>
      entry({
        id: `aud_${c.id}`,
        occurred_at: c.requested_at,
        actor_name: c.requested_by_name,
        action: "correction.requested",
        target_type: c.target_type,
        target_id: c.target_id,
        summary: `Asked to change ${c.field}: ${c.reason}`,
      }),
    ),
  ];
  return entries.sort(byNewest("occurred_at"));
}

function platformUsers(db: MockDb): PlatformUser[] {
  return [
    ...db.people.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      tenant_id: db.tenantId,
      status: "active" as const,
      last_sign_in_at: db.lastSignIn[p.id] ?? null,
    })),
    ...db.otherTenantUsers.map((u) => ({ ...u, status: "active" as const })),
  ];
}

// CONTRACT-PROPOSAL endpoints (CQ-30): read-only views for the platform team.
export function platformHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/platform/tenants", { permission: "platform.tenants" }, ({ ctx, url }) => {
      const db = ctx.db();
      const users = platformUsers(db);
      return ok(paginate(db.tenants.map((t) => ({ ...t, user_count: users.filter((u) => u.tenant_id === t.id).length })), url));
    }),

    r.get("/platform/users", { permission: "platform.tenants" }, ({ ctx, url }) => {
      const tenantId = url.searchParams.get("tenant_id");
      const users = platformUsers(ctx.db()).filter((u) => tenantId === null || u.tenant_id === tenantId);
      return ok(paginate(users, url));
    }),

    r.get("/platform/audit", { permission: "platform.audit" }, ({ ctx, url }) => {
      const tenantId = url.searchParams.get("tenant_id");
      const q = url.searchParams.get("q")?.trim().toLowerCase() ?? "";
      const items = auditEntries(ctx.db())
        .filter((e) => tenantId === null || e.tenant_id === tenantId)
        .filter((e) => !q || [e.actor_name, e.action, e.summary, e.target_type, e.target_id].some((v) => v.toLowerCase().includes(q)));
      return ok(paginate(items, url));
    }),

    r.get("/platform/feature-flags", { permission: "platform.flags" }, ({ ctx, url }) => ok(paginate(ctx.db().featureFlags, url))),
  ];
}
