import { PermissionRoute, ProtectedRoute } from "@mine360/auth";
import type { Permission } from "@mine360/schemas";
import { type RouteObject } from "react-router";
import { RouteError } from "@mine360/ui";
import { NAV } from "./navigation";

/**
 * Where someone lands without a page's permission: the worker screens first, then the gate guard's and
 * the cook's own homes (additions.md §L: the cook lands on the Kitchen, not on Site chat), then the rest.
 */
const LANDING = [...NAV.filter((item) => item.to === "/" || item.to === "/trips" || item.to === "/kitchen"), ...NAV];

/** A page that needs a permission; without it the user goes to the first page they may use. */
function guard(path: string, permission: Permission | readonly Permission[] | undefined, title: string, children: RouteObject[]): RouteObject {
  return { path, element: <PermissionRoute perm={permission} nav={LANDING} title={title} />, errorElement: <RouteError variant="inline" />, children };
}

export const routes: RouteObject[] = [
  // Lazy: the login form (React Hook Form, Zod resolver) stays out of the initial bundle.
  { path: "/login", lazy: () => import("../routes/login"), errorElement: <RouteError /> },
  {
    element: <ProtectedRoute workspace="employee" />,
    errorElement: <RouteError />,
    children: [
      {
        // Lazy: the signed-in shell (menus, sheet, outbox chip) is not needed for the sign-in screen.
        lazy: () => import("./app-layout").then((m) => ({ Component: m.AppLayout })),
        children: [
      guard("/", ["deployment.view", "clock.self"] as const, "Today", [{ index: true, lazy: () => import("../routes/today") }]),
      guard("/my-work", "deployment.view", "My work", [{ index: true, lazy: () => import("../routes/my-work") }]),
      guard("/requests", ["request.create", "receipt.upload"] as const, "Requests", [{ index: true, lazy: () => import("../routes/requests") }]),
      guard("/receipts", "receipt.upload", "Receipts", [{ index: true, lazy: () => import("../routes/receipts") }]),
      guard("/report-problem", "field_report.create", "Report problem", [{ index: true, lazy: () => import("../routes/report-problem") }]),
      guard("/history", "clock.self", "History", [{ index: true, lazy: () => import("../routes/history") }]),
      guard("/my-pay", "clock.self", "My pay", [{ index: true, lazy: () => import("../routes/my-pay") }]),
      guard("/chat", "chat.use", "Site chat", [{ index: true, lazy: () => import("../routes/chat") }]),
      guard("/trips", "trip.count", "Trip counter", [{ index: true, lazy: () => import("../routes/trips") }]),
      guard("/kitchen", "kitchen.cook", "Kitchen", [{ index: true, lazy: () => import("../routes/kitchen") }]),
      guard("/outbox", ["field_report.create", "trip.count"] as const, "Outbox", [{ index: true, lazy: () => import("../routes/outbox") }]),
          { path: "*", lazy: () => import("../routes/not-found") },
        ],
      },
    ],
  },
];
