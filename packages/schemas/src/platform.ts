import { z } from "zod";
import { Id, IsoDateTime, PageParams } from "./common";
import { Role } from "./enums";

export const PlatformDevice = z.object({
  id: Id,
  kind: z.string(),
  name: z.string(),
  last_seen_at: IsoDateTime.nullable(),
  status: z.string(),
  // CONTRACT-PROPOSAL: true when the device's data comes from a simulator (MVP camera feed, GPS
  // route simulator). The Admin app labels it (INV-25). Omitted = a real device.
  simulated: z.boolean().optional(),
});
export type PlatformDevice = z.infer<typeof PlatformDevice>;

export const PlatformHealth = z.object({
  api: z.object({ p95_ms: z.number().nonnegative(), error_rate: z.number().min(0) }),
  db: z.object({ ok: z.boolean(), disk_pct: z.number().min(0).max(100) }),
  ingest_lag_s: z.number().nonnegative(),
  ws_connections: z.number().int().nonnegative(),
  last_backup_at: IsoDateTime.nullable(),
  devices: z.array(PlatformDevice),
});
export type PlatformHealth = z.infer<typeof PlatformHealth>;

// CONTRACT-PROPOSAL: GET /platform/tenants (paginated). The contract names the Admin app's
// "Tenants & users" page but no endpoint. Read-only in the MVP.
export const TENANT_STATUSES = ["active", "trial", "suspended"] as const;
export const Tenant = z.object({
  id: Id,
  name: z.string(),
  status: z.enum(TENANT_STATUSES),
  sites: z.array(z.object({ id: Id, name: z.string() })),
  user_count: z.number().int().nonnegative(),
  created_at: IsoDateTime,
});
export type Tenant = z.infer<typeof Tenant>;

// CONTRACT-PROPOSAL: GET /platform/users?tenant_id= (paginated). No phone numbers or emails: the
// platform team does not need them to support a tenant.
export const PlatformUser = z.object({
  id: Id,
  name: z.string(),
  role: Role,
  tenant_id: Id,
  status: z.enum(["active", "disabled"]),
  last_sign_in_at: IsoDateTime.nullable(),
});
export type PlatformUser = z.infer<typeof PlatformUser>;

export const PlatformUserListParams = PageParams.extend({ tenant_id: Id.optional() });
export type PlatformUserListParams = z.infer<typeof PlatformUserListParams>;

// CONTRACT-PROPOSAL: GET /platform/audit?tenant_id=&q= (paginated, newest first). One entry per
// command a person or the system ran. actor_role is null for the system.
export const AuditEntry = z.object({
  id: Id,
  occurred_at: IsoDateTime,
  tenant_id: Id,
  actor_name: z.string(),
  actor_role: Role.nullable(),
  action: z.string(),
  target_type: z.string(),
  target_id: Id,
  summary: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

export const AuditListParams = PageParams.extend({ tenant_id: Id.optional(), q: z.string().optional() });
export type AuditListParams = z.infer<typeof AuditListParams>;

// CONTRACT-PROPOSAL: GET /platform/feature-flags (paginated). Read-only in the MVP.
export const FeatureFlag = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  scope: z.enum(["global", "tenant"]),
  tenant_id: Id.nullable(),
  updated_at: IsoDateTime,
  updated_by_name: z.string(),
});
export type FeatureFlag = z.infer<typeof FeatureFlag>;
