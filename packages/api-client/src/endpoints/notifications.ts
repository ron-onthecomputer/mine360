import { Notification, OverviewSummary, Paginated, PlatformHealth, type NotificationListParams, type OverviewParams } from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

export function listNotifications(params?: NotificationListParams, options?: RequestOptions) {
  return call("GET /notifications", Paginated(Notification), { ...requestConfig(options), method: "get", url: "/notifications", params });
}

// CONTRACT-PROPOSAL: response not given; proposed = the acknowledged Notification.
export function ackNotification(notificationId: string, options?: RequestOptions) {
  return call("POST /notifications/{id}/ack", Notification, {
    ...requestConfig(options),
    method: "post",
    url: `/notifications/${seg(notificationId)}/ack`,
  });
}

export function getOverview(params?: OverviewParams, options?: RequestOptions) {
  return call("GET /overview", OverviewSummary, { ...requestConfig(options), method: "get", url: "/overview", params });
}

export function getPlatformHealth(options?: RequestOptions) {
  return call("GET /platform/health", PlatformHealth, { ...requestConfig(options), method: "get", url: "/platform/health" });
}
