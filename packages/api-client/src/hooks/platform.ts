import type { AuditEntry, AuditListParams, FeatureFlag, Page, PageParams, PlatformUser, PlatformUserListParams, Tenant } from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { listAuditEntries, listFeatureFlags, listPlatformUsers, listTenants } from "../endpoints/platform";
import { queryKeys } from "../query-keys";
import type { QueryOptions } from "./shared";

export function useTenants(params?: PageParams, options?: QueryOptions<Page<Tenant>>) {
  return useQuery({ ...options, queryKey: queryKeys.platform.tenants(params), queryFn: ({ signal }) => listTenants(params, { signal }) });
}

export function usePlatformUsers(params?: PlatformUserListParams, options?: QueryOptions<Page<PlatformUser>>) {
  return useQuery({ ...options, queryKey: queryKeys.platform.users(params), queryFn: ({ signal }) => listPlatformUsers(params, { signal }) });
}

export function useAuditEntries(params?: AuditListParams, options?: QueryOptions<Page<AuditEntry>>) {
  return useQuery({ ...options, queryKey: queryKeys.platform.audit(params), queryFn: ({ signal }) => listAuditEntries(params, { signal }) });
}

export function useFeatureFlags(params?: PageParams, options?: QueryOptions<Page<FeatureFlag>>) {
  return useQuery({ ...options, queryKey: queryKeys.platform.flags(params), queryFn: ({ signal }) => listFeatureFlags(params, { signal }) });
}
