import type { Camera, CvObservation, CvObservationListParams, Geofence, Page, PageParams, ReviewObservationRequest } from "@mine360/schemas";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { listCameras, listCvObservations, reviewCvObservation } from "../endpoints/cameras";
import { listGeofences } from "../endpoints/telematics";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useGeofences(params?: PageParams, options?: QueryOptions<Page<Geofence>>) {
  return useQuery({ ...options, queryKey: queryKeys.geofences.list(params), queryFn: ({ signal }) => listGeofences(params, { signal }) });
}

export function useCameras(params?: PageParams, options?: QueryOptions<Page<Camera>>) {
  return useQuery({ ...options, queryKey: queryKeys.cameras.list(params), queryFn: ({ signal }) => listCameras(params, { signal }) });
}

export function useCvObservations(params?: CvObservationListParams, options?: QueryOptions<Page<CvObservation>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.cvObservations.list(params),
    queryFn: ({ signal }) => listCvObservations(params, { signal }),
  });
}

/**
 * Observations page by page (newest first), following next_cursor. For long lists such as the
 * Cameras page table, where the oldest observations of the day are beyond the first page.
 */
export function useCvObservationPages(params?: Omit<CvObservationListParams, "cursor">) {
  return useInfiniteQuery({
    queryKey: queryKeys.cvObservations.pages(params),
    queryFn: ({ pageParam, signal }) => listCvObservations({ ...params, ...(pageParam ? { cursor: pageParam } : {}) }, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: Page<CvObservation>) => last.next_cursor,
  });
}

export interface ReviewObservationVariables extends IdempotentVariables {
  observationId: string;
  body: ReviewObservationRequest;
}

/** An accepted departure/return observation becomes camera evidence on a deployment timeline. */
export function useReviewCvObservationMutation(options?: CommandOptions<CvObservation, ReviewObservationVariables>) {
  return useCommand(
    ({ observationId, body }, idempotencyKey) => reviewCvObservation(observationId, body, { idempotencyKey }),
    (queryClient) => invalidate(queryClient, queryKeys.cvObservations.all(), queryKeys.deployments.details()),
    options,
  );
}
