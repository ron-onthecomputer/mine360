import type { Notification, NotificationListParams, OverviewParams, OverviewSummary, Page, PlatformHealth } from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { ackNotification, getOverview, getPlatformHealth, listNotifications } from "../endpoints/notifications";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useNotifications(params?: NotificationListParams, options?: QueryOptions<Page<Notification>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.notifications.list(params),
    queryFn: ({ signal }) => listNotifications(params, { signal }),
  });
}

export interface AckNotificationVariables extends IdempotentVariables {
  notificationId: string;
}

export function useAckNotificationMutation(options?: CommandOptions<Notification, AckNotificationVariables>) {
  return useCommand(
    ({ notificationId }, idempotencyKey) => ackNotification(notificationId, { idempotencyKey }),
    (queryClient) => invalidate(queryClient, queryKeys.notifications.all(), queryKeys.overview.all(), queryKeys.dashboard.all(), queryKeys.myDay.all()),
    options,
  );
}

export function useOverview(params?: OverviewParams, options?: QueryOptions<OverviewSummary>) {
  return useQuery({ ...options, queryKey: queryKeys.overview.summary(params), queryFn: ({ signal }) => getOverview(params, { signal }) });
}

export function usePlatformHealth(options?: QueryOptions<PlatformHealth>) {
  return useQuery({ ...options, queryKey: queryKeys.platform.health(), queryFn: ({ signal }) => getPlatformHealth({ signal }) });
}
