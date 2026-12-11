import { PermissionRoute, ProtectedRoute } from "@mine360/auth";
import type { Permission } from "@mine360/schemas";
import { RouteError } from "@mine360/ui";
import type { RouteObject } from "react-router";
import { AppLayout } from "./app-layout";
import { ALL_PAGES, DECISION_PERMISSIONS } from "./navigation";

/** A page that needs a permission; without it the user goes to the first page they may use. */
function guard(path: string, permission: Permission | readonly Permission[] | undefined, title: string, children: RouteObject[]): RouteObject {
  return { path, element: <PermissionRoute perm={permission} nav={ALL_PAGES} title={title} />, errorElement: <RouteError variant="inline" />, children };
}

/** ADD-59: the Boss's portal. Everyone else sees the wrong-workspace screen with a link to their app. */
export const routes: RouteObject[] = [
  // Lazy: the login form (React Hook Form, Zod resolver) stays out of the initial bundle.
  { path: "/login", lazy: () => import("../routes/login"), errorElement: <RouteError /> },
  {
    element: <ProtectedRoute workspace="executive" />,
    errorElement: <RouteError />,
    children: [
      {
        element: <AppLayout />,
        children: [
          guard("/", "executive.view", "Summary", [{ index: true, lazy: () => import("../routes/summary") }]),
          guard("/decisions", DECISION_PERMISSIONS, "Decisions", [{ index: true, lazy: () => import("../routes/decisions") }]),
          guard("/machines", "executive.view", "Machines", [{ index: true, lazy: () => import("../routes/machines") }]),
          guard("/cash", "executive.view", "Cash", [{ index: true, lazy: () => import("../routes/cash") }]),
          guard("/pay", "pay.approve", "Pay", [{ index: true, lazy: () => import("../routes/pay") }]),
          guard("/cash-book", "executive.view", "Cash book", [{ index: true, lazy: () => import("../routes/cash-book") }]),
          guard("/plan", "production.view", "Plan and forecast", [{ index: true, lazy: () => import("../routes/plan") }]),
          guard("/problems", "overview.view", "Where performance is lost", [{ index: true, lazy: () => import("../routes/problems") }]),
          guard("/plans", "production.view", "The five plans", [{ index: true, lazy: () => import("../routes/plans") }]),
          guard("/production", "executive.view", "Production", [{ index: true, lazy: () => import("../routes/production") }]),
          guard("/cameras", "camera.view", "Cameras", [{ index: true, lazy: () => import("../routes/cameras") }]),
          guard("/map", "map.view", "Live Map", [{ index: true, lazy: () => import("../routes/map") }]),
          guard("/reports", "report.view", "Reports", [{ index: true, lazy: () => import("../routes/reports") }]),
          { path: "*", lazy: () => import("../routes/not-found") },
        ],
      },
    ],
  },
];
