import { useExecutiveSummary } from "@mine360/api-client";
import { hasPermission, ROLE_LABELS, useMe, useSignOut } from "@mine360/auth";
import { formatHarare, harareToday } from "@mine360/domain";
import { ExecutiveShell, groupForPath, OfflineBanner, sidebarFromGroups, SubNav } from "@mine360/ui";
import { useCallback } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { addDays } from "../features/shared/period";
import { NAV_GROUPS, type GroupPage } from "./navigation";

/** The Authority Metrics entry carries how many decisions wait for the Boss (ADD-59). */
function useNav(me: NonNullable<ReturnType<typeof useMe>>, allowed: (perm: GroupPage["permission"]) => boolean) {
  const today = harareToday();
  const summary = useExecutiveSummary({ from: today, to: addDays(today, 1) }, { enabled: hasPermission(me, "executive.view") });
  const waiting = summary.data ? summary.data.decisions.budget_lines + summary.data.decisions.cash_requests + summary.data.decisions.fuel_requests : 0;
  return sidebarFromGroups(NAV_GROUPS, allowed).map((item) => (item.label === "Authority Metrics" && waiting > 0 ? { ...item, label: `Authority Metrics (${waiting})` } : item));
}

/** The signed-in Executive layout: the Boss's summaries and decisions, read-heavy (ADD-59). */
export function AppLayout() {
  const me = useMe();
  const signOut = useSignOut();
  const navigate = useNavigate();
  if (!me) return null; // ProtectedRoute only renders this once the user is known.
  return <Shell me={me} onSignOut={async () => {
    await signOut();
    navigate("/login", { replace: true });
  }} />;
}

function Shell({ me, onSignOut }: { me: NonNullable<ReturnType<typeof useMe>>; onSignOut: () => Promise<void> }) {
  const allowed = useCallback((perm: GroupPage["permission"]) => perm === undefined || hasPermission(me, perm), [me]);
  const nav = useNav(me, allowed);
  const { pathname } = useLocation();
  // ADD-85: the bar above the page lists the pages of its sidebar group.
  const group = groupForPath(NAV_GROUPS, pathname, allowed);
  return (
    <ExecutiveShell
      siteName={me.site_name ?? me.site_id}
      today={formatHarare(new Date().toISOString(), "weekday-date")}
      nav={nav}
      user={{ name: me.name, roleLabel: ROLE_LABELS[me.role] }}
      onSignOut={() => void onSignOut()}
      banner={<OfflineBanner />}
    >
      {group && group.pages.length > 1 ? <SubNav label={`${group.group.label} pages`} items={group.pages} className="mb-4" /> : null}
      <Outlet />
    </ExecutiveShell>
  );
}
