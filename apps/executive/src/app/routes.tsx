import { PermissionRoute, ProtectedRoute } from "@mine360/auth";
import type { Permission } from "@mine360/schemas";
import { RouteError } from "@mine360/ui";
import type { RouteObject } from "react-router";
import { AppLayout } from "./app-layout";
import { NAV } from "./navigation";

/** A page that needs a permission; without it the user goes to the first page they may use. */
function guard(path: string, permission: Permission | readonly Permission[] | undefined, title: string, children: RouteObject[]): RouteObject {
  return { path, element: <PermissionRoute perm={permission} nav={NAV} title={title} />, errorElement: <RouteError variant="inline" />, children };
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
          guard("/decisions", ["budget.approve", "cash.approve", "fuel.request.decide"], "Decisions", [{ index: true, lazy: () => import("../routes/decisions") }]),
          guard("/machines", "executive.view", "Machines", [{ index: true, lazy: () => import("../routes/machines") }]),
          guard("/cash", "executive.view", "Cash", [{ index: true, lazy: () => import("../routes/cash") }]),
          guard("/plan", "production.view", "Plan and forecast", [{ index: true, lazy: () => import("../routes/plan") }]),
          guard("/problems", "overview.view", "Problems", [{ index: true, lazy: () => import("../routes/problems") }]),
          { path: "*", lazy: () => import("../routes/not-found") },
        ],
      },
    ],
  },
];
