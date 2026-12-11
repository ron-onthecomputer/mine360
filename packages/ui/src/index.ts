// Public API of @mine360/ui. Apps import components from here and the theme from "@mine360/ui/globals.css".
export { cn } from "./lib/utils";

// shadcn/ui primitives (Radix)
export * from "./components/ui/alert";
export * from "./components/ui/avatar";
export * from "./components/ui/badge";
export * from "./components/ui/button";
export * from "./components/ui/calendar";
export * from "./components/ui/card";
export * from "./components/ui/checkbox";
export * from "./components/ui/command";
export * from "./components/ui/dialog";
export * from "./components/ui/dropdown-menu";
export * from "./components/ui/field";
export * from "./components/ui/input-group";
export * from "./components/ui/input";
export * from "./components/ui/label";
export * from "./components/ui/native-select";
export * from "./components/ui/popover";
export * from "./components/ui/progress";
export * from "./components/ui/radio-group";
export * from "./components/ui/scroll-area";
export * from "./components/ui/select";
export * from "./components/ui/separator";
export * from "./components/ui/sheet";
export * from "./components/ui/skeleton";
export * from "./components/ui/slider";
export * from "./components/ui/sonner";
export { toast } from "sonner";
export * from "./components/ui/switch";
export * from "./components/ui/table";
export * from "./components/ui/tabs";
export * from "./components/ui/textarea";
export * from "./components/ui/tooltip";

// Mine360 domain components (claude.md §3: SourceBadge INV-02, EstimateBadge INV-11, SimulatedBadge INV-25…)
export * from "./components/badges";
export * from "./components/feedback";
export { ActionDialog, type ActionDialogProps } from "./components/action-dialog";
export * from "./components/form-row";
export * from "./components/stored-file-link";
export * from "./components/operations";
export * from "./components/problem-loss";
export * from "./components/role-badge";
export { isLeader, POSITION_LABELS } from "./lib/positions";
export { initialsOf } from "./lib/initials";
export * from "./components/stat/stat-card";
export * from "./components/stat/section-card";
export * from "./components/stat/meter-bar";
export * from "./components/stat/stage-list";
export * from "./components/stat/chips";
export * from "./components/stat/figure-row";
export * from "./components/stat/attention-row";
export { fieldAria } from "./lib/field-aria";
export { ACTION_TILE_CLASS, ATTENTION_RING_CLASS, CHOICE_TILE_CLASS, HIGHLIGHT_CLASS, MEDIA_CLASS, noteClass, panelClass, toneClass, type SurfaceVariant } from "./lib/surfaces";
export { getDevicePosition, PositionError, type DevicePosition, type PositionErrorKind } from "./lib/geolocation";
export * from "./components/vehicle-sprites";
export * from "./components/vehicles";
export { buildCsv, useCsvExport, type CsvColumn, type CsvOptions } from "./components/data-table/csv";
export { DataTable, type DataTableProps } from "./components/data-table/data-table";
export { dataTableColumns, dataTableFeatures, type DataTableColumn, type DataTableFeatures } from "./components/data-table/features";

// Layout shells (claude.md §6)
export { ManagementShell, ExecutiveShell, AdminShell, FieldShell, type SidebarShellProps, type ShellDensity } from "./components/shell/sidebar-shell";
export { NotificationBell, type BellNotification, type NotificationBellProps } from "./components/shell/notification-bell";
export { InitialsAvatar, OnlineIndicator, SkipLink, UserMenu, type NavItem, type ShellUser } from "./components/shell/shared";
export { SubNav, type SubNavItem } from "./components/shell/sub-nav";

// Hooks
export { useOnlineStatus } from "./hooks/use-online-status";
export { useRouteFocus } from "./hooks/use-route-focus";

// Theme
export { ThemeProvider, type ThemeProviderProps } from "./theme/theme-provider";
export { ThemeToggle } from "./theme/theme-toggle";
export {
  THEME_STORAGE_KEY,
  useTheme,
  type ResolvedTheme,
  type ThemeContextValue,
  type ThemePreference,
} from "./theme/theme-context";
export { RouteError, type RouteErrorProps } from "./components/route-error";
export { FivePlans, PlanCard, PlanStatusBadge, type FivePlansProps, type PlanCardProps, type PlanStatus } from "./components/plans";
export { RolesAndDutiesHelp } from "./components/help";
export { activeNavItem, groupForPath, pathMatches, sidebarFromGroups, type GroupPage, type NavGroup } from "./components/shell/nav-groups";
export { DashboardStep } from "./components/stat/dashboard-step";
export { CashActivityHistory, CashApprovalPanel } from "./components/cash-approval";
export { DowntimeNote, FuelMoneyCheckNote } from "./components/money-checks";
