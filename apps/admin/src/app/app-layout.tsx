import { filterByPermission, ROLE_LABELS, useMe, useSignOut } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { AdminShell } from "@mine360/ui";
import { Outlet, useNavigate } from "react-router";
import { NAV } from "./navigation";

/** The signed-in admin layout for the Mine360 platform team. */
export function AppLayout() {
  const me = useMe();
  const signOut = useSignOut();
  const navigate = useNavigate();
  if (!me) return null; // ProtectedRoute only renders this once the user is known.
  return (
    <AdminShell
      siteName="Mine360 platform"
      today={formatHarare(new Date().toISOString(), "weekday-date")}
      nav={filterByPermission(me, NAV)}
      user={{ name: me.name, roleLabel: ROLE_LABELS[me.role] }}
      onSignOut={async () => {
        await signOut();
        navigate("/login", { replace: true });
      }}
    >
      <Outlet />
    </AdminShell>
  );
}
