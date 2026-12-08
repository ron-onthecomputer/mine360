import { filterByPermission, ROLE_LABELS, useMe, useSignOut } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { OutboxProvider, OutboxStatusChip, useOutboxSignOutGuard } from "@mine360/offline";
import type { Me } from "@mine360/schemas";
import { ManagementShell, OfflineBanner } from "@mine360/ui";
import { useCallback } from "react";
import { Outlet, useNavigate } from "react-router";
import { NAV } from "./navigation";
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
  return (
    <ManagementShell
      siteName={me.site_name ?? me.site_id}
      today={formatHarare(new Date().toISOString(), "weekday-date")}
      nav={filterByPermission(me, NAV)}
      user={{ name: me.name, roleLabel: ROLE_LABELS[me.role] }}
      onSignOut={requestSignOut}
      notifications={<NotificationsMenu />}
      status={<OutboxStatusChip />}
      banner={<OfflineBanner />}
    >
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
