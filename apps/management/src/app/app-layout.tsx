import { filterByPermission, ROLE_LABELS, useMe, useSignOut } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { ManagementShell } from "@mine360/ui";
import { Outlet, useNavigate } from "react-router";
import { NAV } from "./navigation";
import { NotificationsMenu } from "./notifications-menu";

/** The signed-in management layout: sidebar filtered by permission, top bar, page outlet. */
export function AppLayout() {
  const me = useMe();
  const signOut = useSignOut();
  const navigate = useNavigate();
  if (!me) return null; // ProtectedRoute only renders this once the user is known.
  return (
    <ManagementShell
      siteName={me.site_name ?? me.site_id}
      today={formatHarare(new Date().toISOString(), "weekday-date")}
      nav={filterByPermission(me, NAV)}
      user={{ name: me.name, roleLabel: ROLE_LABELS[me.role] }}
      onSignOut={async () => {
        await signOut();
        navigate("/login", { replace: true });
      }}
      notifications={<NotificationsMenu />}
    >
      <Outlet />
    </ManagementShell>
  );
}
