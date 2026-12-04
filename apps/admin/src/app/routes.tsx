import { PermissionRoute, ProtectedRoute } from "@mine360/auth";
import type { Permission } from "@mine360/schemas";
import { Navigate, type RouteObject } from "react-router";
import { RouteError } from "@mine360/ui";
import { AppLayout } from "./app-layout";
import { NAV } from "./navigation";

/** A page that needs a permission; without it the user goes to the first page they may use. */
function guard(path: string, permission: Permission | readonly Permission[] | undefined, title: string, children: RouteObject[]): RouteObject {
  return { path, element: <PermissionRoute perm={permission} nav={NAV} title={title} />, errorElement: <RouteError variant="inline" />, children };
}

export const routes: RouteObject[] = [
  // Lazy: the login form (React Hook Form, Zod resolver) stays out of the initial bundle.
  { path: "/login", lazy: () => import("../routes/login"), errorElement: <RouteError /> },
  {
    element: <ProtectedRoute workspace="admin" />,
    errorElement: <RouteError />,
    children: [
      {
        element: <AppLayout />,
        children: [
      guard("/", "platform.health", "Health", [{ index: true, lazy: () => import("../routes/health") }]),
      guard("/devices", "platform.devices", "Devices", [
        {
          lazy: () => import("../routes/devices/layout"),
          children: [
            { index: true, element: <Navigate to="trackers" replace /> },
            { path: "trackers", lazy: () => import("../routes/devices/trackers") },
            { path: "cameras", lazy: () => import("../routes/devices/cameras") },
          ],
        },
      ]),
      guard("/tenants", "platform.tenants", "Tenants & users", [{ index: true, lazy: () => import("../routes/tenants") }]),
      guard("/audit", "platform.audit", "Audit", [{ index: true, lazy: () => import("../routes/audit") }]),
      guard("/flags", "platform.flags", "Feature flags", [{ index: true, lazy: () => import("../routes/flags") }]),
      guard("/roadmap", undefined, "Roadmap", [{ index: true, lazy: () => import("../routes/roadmap") }]),
          { path: "*", lazy: () => import("../routes/not-found") },
        ],
      },
    ],
  },
];
