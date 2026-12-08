import { ExecutiveSummary, MachineDay, type ExecutivePeriodParams, type MachineDayParams } from "@mine360/schemas";
import { call, requestConfig, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-70): Phase 6 of addons-4.md, the Executive portal.
export function getExecutiveSummary(params: ExecutivePeriodParams, options?: RequestOptions) {
  return call("GET /executive/summary", ExecutiveSummary, { ...requestConfig(options), method: "get", url: "/executive/summary", params });
}

export function getMachineDay(params: MachineDayParams, options?: RequestOptions) {
  return call("GET /executive/machines", MachineDay, { ...requestConfig(options), method: "get", url: "/executive/machines", params });
}
