import type { ExecutivePeriodParams, ExecutiveSummary, MachineDay, MachineDayParams } from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { getExecutiveSummary, getMachineDay } from "../endpoints/executive";
import { queryKeys } from "../query-keys";
import type { QueryOptions } from "./shared";

/** ADD-54, ADD-56: the Boss's day, week or month. */
export function useExecutiveSummary(params: ExecutivePeriodParams, options?: QueryOptions<ExecutiveSummary>) {
  return useQuery({ ...options, queryKey: queryKeys.executive.summary(params), queryFn: ({ signal }) => getExecutiveSummary(params, { signal }) });
}

/** ADD-55: who ran each machine on a day. */
export function useMachineDay(params: MachineDayParams, options?: QueryOptions<MachineDay>) {
  return useQuery({ ...options, queryKey: queryKeys.executive.machines(params), queryFn: ({ signal }) => getMachineDay(params, { signal }) });
}
