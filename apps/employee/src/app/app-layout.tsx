import { filterByPermission, hasPermission, ROLE_LABELS, useMe, useSignOut, WORKSPACES } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { OutboxProvider, OutboxStatusChip, SafetyStopButton, useOutboxSignOutGuard } from "@mine360/offline";
import type { Me } from "@mine360/schemas";
import { FieldShell, OfflineBanner } from "@mine360/ui";
import { useCallback } from "react";
import { Outlet, useNavigate } from "react-router";
import { NAV } from "./navigation";

function SignedInShell({ me }: { me: Me }) {
  const signOut = useSignOut();
  const navigate = useNavigate();
  const doSignOut = useCallback(async () => {
    await signOut();
    navigate("/login", { replace: true });
  }, [signOut, navigate]);
  // INV-22: unsent reports trigger a warning; they stay in this user's outbox on the phone.
  const { requestSignOut, dialog } = useOutboxSignOutGuard(doSignOut);
  return (
    <FieldShell
      workspaceName={WORKSPACES.employee.name}
      siteName={me.site_name ?? me.site_id}
      today={formatHarare(new Date().toISOString(), "weekday-date")}
      nav={filterByPermission(me, NAV)}
      user={{ name: me.name, roleLabel: ROLE_LABELS[me.role] }}
      onSignOut={requestSignOut}
      status={<OutboxStatusChip />}
      banner={<OfflineBanner />}
    >
      {/* SCP-13, ADD-14: the Safety stop is on every page, not only Today (not the gate guard's counter, ADD-49). */}
      {hasPermission(me, "field_report.create") ? (
        <div className="mb-6">
          <SafetyStopButton />
        </div>
      ) : null}
      <Outlet />
      {dialog}
    </FieldShell>
  );
}

/**
 * The signed-in field layout: sidebar navigation (a drawer on phones) and a top bar with the connection status and outbox chip.
 * The outbox is per user and tenant (INV-22): keyed so a new sign-in opens that user's database.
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
