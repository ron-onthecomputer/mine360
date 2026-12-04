import type {
  CreateEquipmentRequest,
  CreateOperatingProfileRequest,
  Equipment,
  EquipmentListParams,
  EquipmentReportParams,
  OperatingProfile,
  Page,
  PageParams,
  Track,
  TrackParams,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import {
  createEquipment,
  createOperatingProfile,
  downloadEquipmentReport,
  getEquipment,
  getEquipmentTrack,
  listEquipment,
  listOperatingProfiles,
} from "../endpoints/equipment";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useEquipmentList(params?: EquipmentListParams, options?: QueryOptions<Page<Equipment>>) {
  return useQuery({ ...options, queryKey: queryKeys.equipment.list(params), queryFn: ({ signal }) => listEquipment(params, { signal }) });
}

export function useEquipment(equipmentId: string, options?: QueryOptions<Equipment>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.equipment.detail(equipmentId),
    queryFn: ({ signal }) => getEquipment(equipmentId, { signal }),
  });
}

export function useOperatingProfiles(equipmentId: string, params?: PageParams, options?: QueryOptions<Page<OperatingProfile>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.equipment.operatingProfiles(equipmentId, params),
    queryFn: ({ signal }) => listOperatingProfiles(equipmentId, params, { signal }),
  });
}

export function useEquipmentTrack(equipmentId: string, params: TrackParams, options?: QueryOptions<Track>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.equipment.track(equipmentId, params),
    queryFn: ({ signal }) => getEquipmentTrack(equipmentId, params, { signal }),
  });
}

export interface CreateOperatingProfileVariables extends IdempotentVariables {
  equipmentId: string;
  body: CreateOperatingProfileRequest;
}

export interface CreateEquipmentVariables extends IdempotentVariables {
  body: CreateEquipmentRequest;
}

/** ADD-23: the new machine appears in the register and the release form. */
export function useCreateEquipmentMutation(options?: CommandOptions<Equipment, CreateEquipmentVariables>) {
  return useCommand(({ body }, idempotencyKey) => createEquipment(body, { idempotencyKey }), (queryClient) => invalidate(queryClient, queryKeys.equipment.all()), options);
}

export function useCreateOperatingProfileMutation(
  options?: CommandOptions<OperatingProfile, CreateOperatingProfileVariables>,
) {
  return useCommand(
    ({ equipmentId, body }, idempotencyKey) => createOperatingProfile(equipmentId, body, { idempotencyKey }),
    (queryClient, _data, { equipmentId }) => invalidate(queryClient, queryKeys.equipment.detail(equipmentId)),
    options,
  );
}

/** Downloads the equipment CSV (not cached; first rows carry period and limit, INV-26). */
export function useDownloadEquipmentReportMutation(options?: CommandOptions<Blob, { params: EquipmentReportParams } & IdempotentVariables>) {
  return useCommand(({ params }) => downloadEquipmentReport(params), () => undefined, options);
}
