import {
  LogOutIcon,
  MenuIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useRouteFocus } from "../../hooks/use-route-focus";
import { cn } from "../../lib/utils";
import { ThemeToggle } from "../../theme/theme-toggle";
import { Button } from "../ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "../ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import {
  InitialsAvatar,
  OnlineIndicator,
  SkipLink,
  UserMenu,
  type NavItem,
  type ShellUser,
} from "./shared";
import { activeNavItem } from "./nav-groups";

const COLLAPSED_KEY = "mine360-sidebar-collapsed";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function writeCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, String(value));
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

/**
 * "compact": Management and Admin (desktop-first; sidebar from `lg`, 40 px rows, wide content).
 * "touch": Employee and Supervisor (phones and tablets; sidebar from `md`, 48 px rows so every
 * target is ≥ 44 px, a single content column, the connection chip in the top bar).
 */
export type ShellDensity = "compact" | "touch";

/** Static class sets per density (Tailwind needs whole class names). */
const DENSITY = {
  compact: {
    aside: "lg:flex",
    trigger: "lg:hidden",
    item: "h-10",
    main: "max-w-screen-2xl lg:px-6",
    bar: "max-w-screen-2xl lg:px-6",
  },
  touch: {
    aside: "md:flex",
    trigger: "md:hidden",
    item: "min-h-12",
    main: "max-w-6xl md:px-6",
    bar: "max-w-screen-2xl md:px-6",
  },
} as const satisfies Record<ShellDensity, Record<string, string>>;

export interface SidebarShellProps {
  /** "Management", "Admin", "Supervisor", "Employee". */
  workspaceName: string;
  siteName: string;
  today: string;
  nav: NavItem[];
  user: ShellUser;
  onSignOut: () => void;
  /** Notifications bell (management). */
  notifications?: ReactNode;
  /** Extra top-bar status, e.g. the offline outbox chip "Waiting to send (n)" (INV-22). */
  status?: ReactNode;
  /** Shown under the top bar, e.g. the offline banner. */
  banner?: ReactNode;
  density?: ShellDensity;
  children: ReactNode;
}

/** Group label in the sidebar ("NAVIGATION", "ACCOUNT"), as in the redesign reference. */
function GroupLabel({
  children,
  collapsed,
}: {
  children: ReactNode;
  collapsed: boolean;
}) {
  if (collapsed) return null;
  return (
    <p className="px-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
      {children}
    </p>
  );
}

function SidebarNav({
  nav,
  collapsed,
  density,
  onNavigate,
}: {
  nav: NavItem[];
  collapsed: boolean;
  density: ShellDensity;
  onNavigate?: () => void;
}) {
  const { pathname } = useLocation();
  // ADD-84/85: an entry may stand for a group of pages; the most precise match is the active one.
  const active = activeNavItem(nav, pathname);
  return (
    <ul className="flex flex-col">
      {nav.map((item) => {
        const isActive = item === active;
        const link = (
          <Link
            to={item.to}
            onClick={onNavigate}
            aria-label={collapsed ? item.label : undefined}
            aria-current={isActive ? "page" : undefined}
            className={cn(
                // Pills (shells are round, MASTER.md v2 §4.1). Active = dark fill, a lime marker
                // and bold text: never colour alone.
                "relative flex items-center gap-2 px-3 text-sm font-medium text-sidebar-foreground transition-colors duration-150 hover:bg-muted motion-reduce:transition-none",
                DENSITY[density].item,
                isActive &&
                  "bg-black font-semibold text-white before:absolute before:inset-y-2 before:left-0 before:w-1 before:bg-accent-lime hover:bg-gray-500",
                collapsed && "justify-center px-0",
              )}
          >
            <item.icon aria-hidden="true" className="size-5 shrink-0" />
            {collapsed ? null : <span className="truncate">{item.label}</span>}
          </Link>
        );
        return (
          <li key={item.to}>
            {collapsed ? (
              <Tooltip>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <TooltipContent side="right">{item.label}</TooltipContent>
              </Tooltip>
            ) : (
              link
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Brand({
  workspaceName,
  collapsed,
}: {
  workspaceName: string;
  collapsed: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 px-2",
        collapsed && "justify-center px-0",
      )}
    >
      <img src="/favicon.svg" alt="" className="size-9 shrink-0" />
      {collapsed ? null : (
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="text-base font-semibold tracking-tight">
            Mine360
          </span>
          <span className="text-xs text-muted-foreground">{workspaceName}</span>
        </span>
      )}
    </div>
  );
}

function SidebarShell({
  workspaceName,
  siteName,
  today,
  nav,
  user,
  onSignOut,
  notifications,
  status,
  banner,
  density = "compact",
  children,
}: SidebarShellProps) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  useRouteFocus(location.pathname);
  const d = DENSITY[density];
  const touch = density === "touch";

  const toggle = () => {
    setCollapsed((value) => {
      writeCollapsed(!value);
      return !value;
    });
  };

  return (
    <div className="flex min-h-dvh bg-background">
      <SkipLink />
      <aside
        aria-label={`${workspaceName} navigation`}
        data-collapsed={collapsed || undefined}
        className={cn(
          "print:hidden",
          "sticky top-0 hidden h-dvh shrink-0 flex-col gap-6 border-r border-sidebar-border bg-sidebar px-3 py-5",
          d.aside,
          collapsed ? "w-16 px-2" : "w-64",
        )}
      >
        <Brand workspaceName={workspaceName} collapsed={collapsed} />
        <nav aria-label="Main" className="flex flex-1 flex-col overflow-y-auto">
          <GroupLabel collapsed={collapsed}>Navigation</GroupLabel>
          <SidebarNav nav={nav} collapsed={collapsed} density={density} />
        </nav>
        <section aria-label="Account" className="flex flex-col gap-1">
          <GroupLabel collapsed={collapsed}>Account</GroupLabel>
          <div
            className={cn(
              "flex items-center gap-3 px-3 py-2",
              collapsed && "justify-center px-0",
            )}
          >
            <InitialsAvatar name={user.name} />
            {collapsed ? null : (
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate text-sm font-medium">
                  {user.name}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {user.roleLabel}
                </span>
              </span>
            )}
          </div>
          <Button
            variant="ghost"
            size={collapsed ? "icon" : "default"}
            onClick={onSignOut}
            aria-label={collapsed ? "Sign out" : undefined}
            className={cn(
              "rounded-full",
              touch && "min-h-12",
              collapsed ? "mx-auto" : "justify-start px-3",
            )}
          >
            <LogOutIcon aria-hidden="true" />
            {collapsed ? null : "Sign out"}
          </Button>
          <Button
            variant="ghost"
            size={collapsed ? "icon" : "default"}
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={cn(
              "rounded-full text-muted-foreground",
              touch && "min-h-12",
              collapsed ? "mx-auto" : "justify-start px-3",
            )}
          >
            {collapsed ? (
              <PanelLeftOpenIcon aria-hidden="true" />
            ) : (
              <PanelLeftCloseIcon aria-hidden="true" />
            )}
            {collapsed ? null : "Collapse"}
          </Button>
        </section>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={cn(
            "sticky top-0 z-20 bg-background/90 backdrop-blur-sm print:hidden",
            touch && "pt-[env(safe-area-inset-top)]",
          )}
        >
          <div
            className={cn(
              "mx-auto flex w-full items-center gap-2 px-4 py-3",
              d.bar,
            )}
          >
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-round"
                  className={cn(d.trigger, touch && "size-12")}
                  aria-label="Open navigation"
                >
                  <MenuIcon aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 bg-sidebar p-4">
                <SheetHeader className="p-0">
                  <SheetTitle className="sr-only">
                    Mine360 {workspaceName}
                  </SheetTitle>
                  <Brand workspaceName={workspaceName} collapsed={false} />
                  <SheetDescription className="sr-only">
                    Go to another page
                  </SheetDescription>
                </SheetHeader>
                <nav aria-label="Main">
                  <GroupLabel collapsed={false}>Navigation</GroupLabel>
                  <SidebarNav
                    nav={nav}
                    collapsed={false}
                    density={density}
                    onNavigate={() => setMobileOpen(false)}
                  />
                </nav>
              </SheetContent>
            </Sheet>
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
              <span className="truncate font-medium">{siteName}</span>
              {/* Phones (touch): the connection and outbox chips need the room; the phone shows the date. */}
              <time
                className={cn(
                  "text-sm whitespace-nowrap text-muted-foreground",
                  touch && "hidden sm:inline",
                )}
              >
                {today}
              </time>
            </div>
            <div className="flex items-center gap-1">
              {touch ? <OnlineIndicator /> : null}
              {status}
              {notifications}
              <ThemeToggle />
              <UserMenu user={user} onSignOut={onSignOut} />
            </div>
          </div>
        </header>
        {banner ? (
          <div className={cn("mx-auto w-full px-4 pt-1", d.main)}>{banner}</div>
        ) : null}
        <main
          id="main"
          className={cn(
            "mx-auto w-full flex-1 px-4 pt-2",
            d.main,
            touch ? "pb-[calc(2rem+env(safe-area-inset-bottom))]" : "pb-8",
          )}
        >
          {children}
        </main>
      </div>
    </div>
  );
}

/** Desktop-first shell for owners and the Project Manager (claude.md §6). */
export function ManagementShell(
  props: Omit<SidebarShellProps, "workspaceName" | "density">,
) {
  return <SidebarShell workspaceName="Management" {...props} />;
}

/** ADD-59: the Boss's Executive portal (desktop-first, read-heavy, with his decisions). */
export function ExecutiveShell(
  props: Omit<SidebarShellProps, "workspaceName" | "density">,
) {
  return <SidebarShell workspaceName="Executive" {...props} />;
}

/** Desktop shell for the Mine360 platform team. */
export function AdminShell(
  props: Omit<SidebarShellProps, "workspaceName" | "notifications" | "density">,
) {
  return <SidebarShell workspaceName="Admin" {...props} />;
}

/**
 * Phone/tablet shell for the field apps (Employee, Supervisor): the same sidebar as Management
 * from `md`, a navigation drawer below it, 48 px targets, and the connection and outbox chips in
 * the top bar (INV-22).
 */
export function FieldShell(
  props: Omit<SidebarShellProps, "density" | "notifications">,
) {
  return <SidebarShell density="touch" {...props} />;
}
