import { PermissionRoute, ProtectedRoute } from "@mine360/auth";
import type { Permission } from "@mine360/schemas";
import { type RouteObject } from "react-router";
import { RouteError } from "@mine360/ui";
import { MORE_NAV, NAV } from "./navigation";

/** A page that needs a permission; without it the user goes to the first page they may use. */
function guard(path: string, permission: Permission | readonly Permission[] | undefined, title: string, children: RouteObject[]): RouteObject {
  return { path, element: <PermissionRoute perm={permission} nav={[...NAV, ...MORE_NAV]} title={title} />, errorElement: <RouteError variant="inline" />, children };
}

export const routes: RouteObject[] = [
  // Lazy: the login form (React Hook Form, Zod resolver) stays out of the initial bundle.
  { path: "/login", lazy: () => import("../routes/login"), errorElement: <RouteError /> },
  {
    element: <ProtectedRoute workspace="supervisor" />,
    errorElement: <RouteError />,
    children: [
      {
        // Lazy: the signed-in shell (menus, sheet, outbox chip) is not needed for the sign-in screen.
        lazy: () => import("./app-layout").then((m) => ({ Component: m.AppLayout })),
        children: [
          guard("/", "shift.view", "Shift board", [{ index: true, lazy: () => import("../routes/shift-board") }]),
          guard("/attendance", "attendance.view", "Attendance", [{ index: true, lazy: () => import("../routes/attendance") }]),
          guard("/deployments", "deployment.view", "Deployments", [{ index: true, lazy: () => import("../routes/deployments") }]),
          guard("/deployments/release", "deployment.release", "Release a machine", [
            { index: true, lazy: () => import("../routes/deployments/release") },
          ]),
          guard("/deployments/:deploymentId", "deployment.view", "Deployment", [
            { index: true, lazy: () => import("../routes/deployments/detail") },
          ]),
          guard("/cash", "cash.view", "Cash", [{ index: true, lazy: () => import("../routes/cash") }]),
          guard("/map", "map.view", "Map", [{ index: true, lazy: () => import("../routes/map") }]),
          guard("/more", undefined, "More", [{ index: true, lazy: () => import("../routes/more") }]),
          guard("/crew", "attendance.view", "Crew list", [{ index: true, lazy: () => import("../routes/crew") }]),
          guard("/more/checklists", "attendance.view", "Checklists", [{ index: true, lazy: () => import("../routes/more/checklists") }]),
          guard("/more/fuel", "fuel.view", "Fuel by machine", [{ index: true, lazy: () => import("../routes/more/fuel") }]),
          guard("/more/machines", "equipment.view", "Machines", [{ index: true, lazy: () => import("../routes/more/machines") }]),
          guard("/more/inspections", "deployment.view", "Inspections", [{ index: true, lazy: () => import("../routes/more/inspections") }]),
          guard("/more/requests", ["request.create", "request.escalate"] as const, "Requests", [{ index: true, lazy: () => import("../routes/more/requests") }]),
          guard("/more/fuel-requests", ["fuel.request", "fuel.view"] as const, "Fuel requests", [
            { index: true, lazy: () => import("../routes/more/fuel-requests") },
          ]),
          guard("/shift/plan", "shift.plan", "Plan a shift", [{ index: true, lazy: () => import("../routes/plan-shift") }]),
          guard("/shift/close", "shift.view", "Close the shift", [{ index: true, lazy: () => import("../routes/close-shift") }]),
          guard("/more/delay-notes", "field_report.create", "Delay notes", [{ index: true, lazy: () => import("../routes/more/delay-notes") }]),
          guard("/more/problem-reports", "field_report.create", "Problem reports", [{ index: true, lazy: () => import("../routes/more/problem-reports") }]),
          guard("/more/corrections", ["correction.request", "correction.decide"] as const, "Corrections", [{ index: true, lazy: () => import("../routes/more/corrections") }]),
          guard("/corrections/:correctionId", ["correction.request", "correction.decide"] as const, "Corrections", [{ index: true, lazy: () => import("../routes/correction-link") }]),
          guard("/chat", "chat.use", "Site chat", [{ index: true, lazy: () => import("../routes/chat") }]),
          guard("/more/accounts", "user.manage.crew", "Crew accounts", [{ index: true, lazy: () => import("../routes/more/accounts") }]),
      guard("/outbox", "field_report.create", "Outbox", [{ index: true, lazy: () => import("../routes/outbox") }]),
          { path: "*", lazy: () => import("../routes/not-found") },
        ],
      },
    ],
  },
];
