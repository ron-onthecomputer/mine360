import type { Me, Permission } from "@mine360/schemas";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
} from "@mine360/ui";
import {
  ArrowRightIcon,
  LoaderCircleIcon,
  LockIcon,
  LogOutIcon,
  LayoutGridIcon,
} from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router";
import { filterByPermission, hasPermission } from "./permissions";
import { useMe, useSession, useSignOut } from "./session";
import {
  ONE_LINK,
  ROLE_LABELS,
  WORKSPACES,
  workspaceForRole,
  type WorkspaceId,
} from "./workspaces";

export interface RequirePermissionProps {
  /** Any one of these is enough. */
  perm: Permission | readonly Permission[];
  /** Also require the user's scope to include this section. */
  sectionId?: string;
  /** Rendered when not allowed (default: nothing, i.e. the action is hidden). */
  fallback?: ReactNode;
  /** Children, or a render function `(allowed) => …` to disable instead of hide. */
  children: ReactNode | ((allowed: boolean) => ReactNode);
}

/**
 * Hides (or, with a render function, disables) UI the user lacks permission for (INV-20). The
 * server stays the authority: callers still handle 403 FORBIDDEN / SECTION_FORBIDDEN.
 */
export function RequirePermission({
  perm,
  sectionId,
  fallback = null,
  children,
}: RequirePermissionProps) {
  const allowed = hasPermission(useMe(), perm, sectionId);
  if (typeof children === "function") return children(allowed);
  return allowed ? children : fallback;
}

export function FullPageStatus({ message }: { message: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <p
        role="status"
        className="flex items-center gap-2 text-muted-foreground"
      >
        <LoaderCircleIcon aria-hidden="true" className="size-5 animate-spin" />
        {message}
      </p>
    </main>
  );
}

/** The "wrong workspace" screen (claude.md §6) with a link to the user's own app. */
export function WrongWorkspace({
  me,
  current,
}: {
  me: Me;
  current: WorkspaceId;
}) {
  const signOut = useSignOut();
  const navigate = useNavigate();
  const target = workspaceForRole(me.role);
  const here = WORKSPACES[current];
  // One link for everyone: go straight to the person's own app (same session, no second sign-in).
  useEffect(() => {
    if (ONE_LINK) window.location.replace(target.url);
  }, [target.url]);
  return (
    <main
      id="main"
      className="flex min-h-dvh items-center justify-center bg-background p-4"
    >
      <Card className="w-full max-w-md">
        <CardHeader>
          <span className="mb-2 flex size-12 items-center justify-center rounded-full bg-muted">
            <LayoutGridIcon
              aria-hidden="true"
              className="size-6 text-muted-foreground"
            />
          </span>
          <CardTitle>
            <h1 className="text-2xl font-medium tracking-tight">
              This is the {here.name} app
            </h1>
          </CardTitle>
          <CardDescription>
            You are signed in as <strong>{me.name}</strong> (
            {ROLE_LABELS[me.role]}). Your work is in the Mine360 {target.name}{" "}
            app.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild size="lg" className="w-full">
            <a href={target.url}>
              Open Mine360 {target.name}
              <ArrowRightIcon aria-hidden="true" />
            </a>
          </Button>
        </CardContent>
        <CardFooter>
          <Button
            variant="outline"
            className="w-full"
            onClick={async () => {
              await signOut();
              navigate("/login", { replace: true });
            }}
          >
            <LogOutIcon aria-hidden="true" />
            Sign in as someone else
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}

/**
 * Route guard for an app: waits for the session, sends signed-out users to /login (keeping where
 * they were going), and shows the wrong-workspace screen to roles from another app.
 */
export function ProtectedRoute({
  workspace,
  children,
}: {
  workspace: WorkspaceId;
  children?: ReactNode;
}) {
  const { status, me } = useSession();
  const location = useLocation();
  if (status === "loading" || (status === "signed-in" && !me))
    return <FullPageStatus message="Loading…" />;
  if (status === "reconnecting")
    return (
      <FullPageStatus message="No connection — you will be signed in again when the signal returns." />
    );
  if (status === "signed-out" || !me) {
    const next = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`}
        replace
      />
    );
  }
  if (!WORKSPACES[workspace].roles.includes(me.role))
    return <WrongWorkspace me={me} current={workspace} />;
  return children ?? <Outlet />;
}

export interface GuardedNavItem {
  to: string;
  permission?: Permission | readonly Permission[];
}

/**
 * Guards one page of an app. Without the permission, the user goes to the first page of `nav`
 * they may use, or sees a "not available" page. The server still answers 403 for the data.
 */
export function PermissionRoute({
  perm,
  nav,
  title,
  children,
}: {
  perm?: Permission | readonly Permission[];
  nav: readonly GuardedNavItem[];
  /** The page's name, for the "not available" message. */
  title: string;
  children?: ReactNode;
}) {
  const me = useMe();
  const location = useLocation();
  if (perm === undefined || hasPermission(me, perm))
    return children ?? <Outlet />;
  const first = filterByPermission(me, nav)[0];
  if (first && first.to !== location.pathname)
    return <Navigate to={first.to} replace />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={title} />
      <EmptyState
        icon={LockIcon}
        title="Not available for your role"
        description="Ask a Site manager if you need access."
      />
    </div>
  );
}
