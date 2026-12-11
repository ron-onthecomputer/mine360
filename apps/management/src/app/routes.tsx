import { PermissionRoute, ProtectedRoute } from "@mine360/auth";
import type { Permission } from "@mine360/schemas";
import { Navigate, type RouteObject } from "react-router";
import { RouteError } from "@mine360/ui";
import { AppLayout } from "./app-layout";
import { ALL_PAGES, SHIFT_PERMISSIONS, SHIFT_TABS, type AppNavItem } from "./navigation";

/** A page that needs a permission; without it the user goes to the first page they may use. */
function guard(
  path: string,
  permission: Permission | readonly Permission[] | undefined,
  title: string,
  children: RouteObject[],
  nav: readonly AppNavItem[] = ALL_PAGES,
): RouteObject {
  return { path, element: <PermissionRoute perm={permission} nav={nav} title={title} />, errorElement: <RouteError variant="inline" />, children };
}

/**
 * ADD-37: where someone without the Overview lands: the Shift board, else their own work (the Fuel
 * Controller's Fuel, the cashier's Cash), else the first page in the sidebar they may use.
 */
const LANDING: AppNavItem[] = [
  ...ALL_PAGES.filter((item) => item.to === "/shift").map((item) => ({ ...item, permission: "shift.view" as const })),
  // The cashier also sees Fuel (to verify diesel prices, additions.md §L) but lands on Cash.
  ...ALL_PAGES.filter((item) => item.to === "/cash"),
  ...ALL_PAGES.filter((item) => item.to === "/fuel"),
  ...ALL_PAGES,
];

/** A Shift tab: without its permission the user goes to the first Shift tab they may use. */
function shiftTab(path: string, permission: Permission | readonly Permission[], title: string, module: RouteObject["lazy"]): RouteObject {
  return { path, element: <PermissionRoute perm={permission} nav={SHIFT_TABS} title={title} />, errorElement: <RouteError variant="inline" />, children: [{ index: true, lazy: module }] };
}

/** ADD-37: old Supervisor-app addresses (bookmarks, notification links) open their new page. */
const MOVED: Record<string, string> = {
  "/attendance": "/shift/attendance",
  "/crew": "/shift/crew",
  "/more": "/shift",
  "/more/checklists": "/shift/checklists",
  "/more/inspections": "/shift/inspections",
  "/more/requests": "/shift/requests",
  "/more/delay-notes": "/shift/delay-notes",
  "/more/problem-reports": "/shift/problem-reports",
  "/more/fuel": "/fuel/machines",
  "/more/fuel-requests": "/fuel/requests",
  "/more/machines": "/equipment/register",
  "/more/accounts": "/people",
  "/more/corrections": "/project-control#corrections",
};
const movedRoutes: RouteObject[] = Object.entries(MOVED).map(([path, to]) => ({ path, element: <Navigate to={to} replace /> }));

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
      guard("/", "overview.view", "Overview", [{ index: true, lazy: () => import("../routes/overview") }], LANDING),
      guard("/attention", "overview.view", "Attention Centre", [{ index: true, lazy: () => import("../routes/attention") }]),
      guard("/plans", "shift.view", "Today's plans", [{ index: true, lazy: () => import("../routes/plans") }]),
      guard("/kitchen", ["kitchen.manage", "kitchen.stores"], "Kitchen", [
        { index: true, lazy: () => import("../routes/kitchen") },
        { path: "costs", lazy: () => import("../routes/kitchen-costs") },
      ]),
      guard("/pay", ["pay.manage", "pay.pay"], "Pay", [{ index: true, lazy: () => import("../routes/pay") }]),
      guard("/shift", SHIFT_PERMISSIONS, "Shift", [
        {
          lazy: () => import("../routes/shift/layout"),
          children: [
            { element: <PermissionRoute perm="shift.view" nav={SHIFT_TABS} title="Shift board" />, children: [{ index: true, lazy: () => import("../routes/shift/board") }] },
            shiftTab("attendance", "attendance.view", "Attendance", () => import("../routes/shift/attendance")),
            shiftTab("crew", "attendance.view", "Crew list and tasks", () => import("../routes/shift/crew")),
            shiftTab("checklists", "attendance.view", "Checklists", () => import("../routes/shift/checklists")),
            shiftTab("inspections", "deployment.view", "Inspections", () => import("../routes/shift/inspections")),
            shiftTab("requests", ["request.create", "request.escalate", "request.decide"], "Requests", () => import("../routes/shift/requests")),
            shiftTab("delay-notes", "field_report.create", "Delay notes", () => import("../routes/shift/delay-notes")),
            shiftTab("problem-reports", "field_report.create", "Problem reports", () => import("../routes/shift/problem-reports")),
            shiftTab("close", "shift.close", "Close the shift", () => import("../routes/shift/close")),
            shiftTab("plan", "shift.plan", "Plan a shift", () => import("../routes/shift/plan")),
          ],
        },
      ]),
      guard("/deployments", "deployment.view", "Deployments", [{ index: true, lazy: () => import("../routes/deployments/list") }]),
      guard("/deployments/release", "deployment.release", "Release a machine", [{ index: true, lazy: () => import("../routes/deployments/release") }]),
      guard("/deployments/:deploymentId", "deployment.view", "Deployment", [{ index: true, lazy: () => import("../routes/deployments/detail") }]),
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
            { path: "hire", lazy: () => import("../routes/equipment/hire") },
          ],
        },
      ]),
      guard("/cameras", "camera.view", "Cameras", [{ index: true, lazy: () => import("../routes/cameras") }]),
      guard("/project-control", "shift.view", "Project control", [{ index: true, lazy: () => import("../routes/project-control") }]),
      guard("/production", "production.view", "Production plan", [
        {
          lazy: () => import("../routes/production/layout"),
          children: [
            { index: true, lazy: () => import("../routes/production/daily-plan") },
            { path: "stockpile", lazy: () => import("../routes/production/stockpile") },
            { path: "wash-plant", lazy: () => import("../routes/production/wash-plant") },
            { path: "clean", lazy: () => import("../routes/production/clean") },
            { path: "funnel", lazy: () => import("../routes/production/funnel") },
          ],
        },
      ]),
      guard("/cash", "cash.view", "Cash", [
        {
          lazy: () => import("../routes/cash/layout"),
          children: [
            { index: true, lazy: () => import("../routes/cash/requests") },
            { path: "book", lazy: () => import("../routes/cash/book") },
            {
              path: "budget",
              element: <PermissionRoute perm={["budget.plan", "budget.approve", "cash.release"]} nav={ALL_PAGES} title="Weekly budget" />,
              errorElement: <RouteError variant="inline" />,
              children: [{ index: true, lazy: () => import("../routes/cash/budget") }],
            },
          ],
        },
      ]),
      guard("/fuel", "fuel.view", "Fuel", [
        {
          lazy: () => import("../routes/fuel/layout"),
          children: [
            { index: true, element: <Navigate to="ledger" replace /> },
            { path: "ledger", lazy: () => import("../routes/fuel/ledger") },
            { path: "machines", lazy: () => import("../routes/fuel/machines") },
            { path: "reconciliation", lazy: () => import("../routes/fuel/reconciliation") },
            { path: "requests", lazy: () => import("../routes/fuel/requests") },
          ],
        },
      ]),
      guard("/people", "people.view", "People", [{ index: true, lazy: () => import("../routes/people") }]),
      guard("/reports", "report.view", "Reports", [{ index: true, lazy: () => import("../routes/reports") }]),
      guard("/reports/team", "people.view", "Team performance", [{ index: true, lazy: () => import("../routes/team-performance") }]),
      guard("/corrections/:correctionId", "shift.view", "Corrections", [{ index: true, lazy: () => import("../routes/correction-link") }]),
      guard("/chat", "chat.use", "Site chat", [{ index: true, lazy: () => import("../routes/chat") }]),
      guard("/settings", "settings.manage", "Settings", [{ index: true, lazy: () => import("../routes/settings") }]),
      guard("/outbox", "field_report.create", "Outbox", [{ index: true, lazy: () => import("../routes/outbox") }]),
      ...movedRoutes,
          { path: "*", lazy: () => import("../routes/not-found") },
        ],
      },
    ],
  },
];
