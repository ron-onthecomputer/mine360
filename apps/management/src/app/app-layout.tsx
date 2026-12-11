import { hasPermission, ROLE_LABELS, useMe, useSignOut } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { OutboxProvider, OutboxStatusChip, useOutboxSignOutGuard } from "@mine360/offline";
import type { Me } from "@mine360/schemas";
import { groupForPath, ManagementShell, OfflineBanner, sidebarFromGroups, SubNav } from "@mine360/ui";
import { useCallback, useMemo } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { NAV_GROUPS, type GroupPage } from "./navigation";
import { NotificationsMenu } from "./notifications-menu";

function SignedInShell({ me }: { me: Me }) {
  const signOut = useSignOut();
  const navigate = useNavigate();
  const doSignOut = useCallback(async () => {
    await signOut();
    navigate("/login", { replace: true });
  }, [signOut, navigate]);
  // INV-22: unsent problem reports and delay notes trigger a warning; they stay in this user's outbox.
  const { requestSignOut, dialog } = useOutboxSignOutGuard(doSignOut);
  const { pathname } = useLocation();
  const allowed = useCallback((perm: GroupPage["permission"]) => perm === undefined || hasPermission(me, perm), [me]);
  const nav = useMemo(() => sidebarFromGroups(NAV_GROUPS, allowed), [allowed]);
  // ADD-84: the bar above the page lists the pages of its sidebar group.
  const group = groupForPath(NAV_GROUPS, pathname, allowed);
  return (
    <ManagementShell
      siteName={me.site_name ?? me.site_id}
      today={formatHarare(new Date().toISOString(), "weekday-date")}
      nav={nav}
      user={{ name: me.name, roleLabel: ROLE_LABELS[me.role] }}
      onSignOut={requestSignOut}
      notifications={<NotificationsMenu />}
      status={<OutboxStatusChip />}
      banner={<OfflineBanner />}
    >
      {group && group.pages.length > 1 ? (
        <SubNav label={`${group.group.label} pages`} items={group.pages} className="mb-4" />
      ) : null}
      <Outlet />
      {dialog}
    </ManagementShell>
  );
}

/**
 * The signed-in management layout: sidebar filtered by permission (a drawer on phones), top bar with
 * notifications, connection status and outbox chip. ADD-37: Site managers work in the field from here,
 * so problem reports and delay notes use the offline outbox, per user and tenant (INV-22): keyed so a
 * new sign-in opens that user's database.
 */
export function AppLayout() {
  const me = useMe();
  if (!me) return null; // ProtectedRoute only renders this once the user is known.
  return (
    <OutboxProvider key={`${me.tenant_id}-${me.id}`} tenantId={me.tenant_id} userId={me.id}>
      <SignedInShell me={me} />
    </OutboxProvider>
  );
}
