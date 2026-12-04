import { z } from "zod";
import { Id, IsoDateTime, PageParams } from "./common";

export const NotificationSeverity = z.enum(["info", "warning", "critical"]);
export type NotificationSeverity = z.infer<typeof NotificationSeverity>;

export const Notification = z.object({
  id: Id,
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  severity: NotificationSeverity,
  link: z.string().nullish(),
  created_at: IsoDateTime,
  acked_at: IsoDateTime.nullish(),
});
export type Notification = z.infer<typeof Notification>;

export const NotificationListParams = PageParams;
export type NotificationListParams = z.infer<typeof NotificationListParams>;
