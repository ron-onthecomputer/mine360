import {
  AuditEntry,
  FeatureFlag,
  Paginated,
  PlatformUser,
  Tenant,
  type AuditListParams,
  type PageParams,
  type PlatformUserListParams,
} from "@mine360/schemas";
import { call, requestConfig, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL endpoints for the Admin app (see CONTRACT_QUESTIONS.md CQ-30).

export function listTenants(params?: PageParams, options?: RequestOptions) {
  return call("GET /platform/tenants", Paginated(Tenant), { ...requestConfig(options), method: "get", url: "/platform/tenants", params });
}

export function listPlatformUsers(params?: PlatformUserListParams, options?: RequestOptions) {
  return call("GET /platform/users", Paginated(PlatformUser), { ...requestConfig(options), method: "get", url: "/platform/users", params });
}

export function listAuditEntries(params?: AuditListParams, options?: RequestOptions) {
  return call("GET /platform/audit", Paginated(AuditEntry), { ...requestConfig(options), method: "get", url: "/platform/audit", params });
}

export function listFeatureFlags(params?: PageParams, options?: RequestOptions) {
  return call("GET /platform/feature-flags", Paginated(FeatureFlag), {
    ...requestConfig(options),
    method: "get",
    url: "/platform/feature-flags",
    params,
  });
}
