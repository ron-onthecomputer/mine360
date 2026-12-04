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
    element: <ProtectedRoute workspace="management" />,
    errorElement: <RouteError />,
    children: [
      {
        element: <AppLayout />,
        children: [
      guard("/", "overview.view", "Overview", [{ index: true, lazy: () => import("../routes/overview") }]),
      guard("/map", "map.view", "Live Map", [{ index: true, lazy: () => import("../routes/map") }]),
      guard("/equipment", "equipment.view", "Equipment", [
        {
          lazy: () => import("../routes/equipment/layout"),
          children: [
            { index: true, element: <Navigate to="register" replace /> },
            { path: "register", lazy: () => import("../routes/equipment/register") },
            { path: "allocations", lazy: () => import("../routes/equipment/allocations") },
            { path: "shift-work", lazy: () => import("../routes/equipment/shift-work") },
            { path: "reports", lazy: () => import("../routes/equipment/reports") },
          ],
        },
      ]),
      guard("/cameras", "camera.view", "Cameras", [{ index: true, lazy: () => import("../routes/cameras") }]),
      guard("/project-control", "shift.view", "Project control", [{ index: true, lazy: () => import("../routes/project-control") }]),
      guard("/production", "production.view", "Production", [{ index: true, lazy: () => import("../routes/production") }]),
      guard("/cash", "cash.view", "Cash", [{ index: true, lazy: () => import("../routes/cash") }]),
      guard("/fuel", "fuel.view", "Fuel", [
        {
          lazy: () => import("../routes/fuel/layout"),
          children: [
            { index: true, element: <Navigate to="ledger" replace /> },
            { path: "ledger", lazy: () => import("../routes/fuel/ledger") },
            { path: "reconciliation", lazy: () => import("../routes/fuel/reconciliation") },
            { path: "requests", lazy: () => import("../routes/fuel/requests") },
          ],
        },
      ]),
      guard("/people", "people.view", "People", [{ index: true, lazy: () => import("../routes/people") }]),
      guard("/reports", "report.view", "Reports", [{ index: true, lazy: () => import("../routes/reports") }]),
      guard("/corrections/:correctionId", "shift.view", "Corrections", [{ index: true, lazy: () => import("../routes/correction-link") }]),
      guard("/chat", "chat.use", "Site chat", [{ index: true, lazy: () => import("../routes/chat") }]),
      guard("/settings", "settings.manage", "Settings", [{ index: true, lazy: () => import("../routes/settings") }]),
          { path: "*", lazy: () => import("../routes/not-found") },
        ],
      },
    ],
  },
];
