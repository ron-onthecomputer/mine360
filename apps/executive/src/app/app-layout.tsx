import { useExecutiveSummary } from "@mine360/api-client";
import { filterByPermission, hasPermission, ROLE_LABELS, useMe, useSignOut } from "@mine360/auth";
import { formatHarare, harareToday } from "@mine360/domain";
import { ExecutiveShell, OfflineBanner } from "@mine360/ui";
import { Outlet, useNavigate } from "react-router";
import { addDays } from "../features/shared/period";
import { NAV } from "./navigation";

/** The Decisions entry carries how many decisions wait for the Boss (ADD-59). */
function useNav(me: NonNullable<ReturnType<typeof useMe>>) {
  const today = harareToday();
  const summary = useExecutiveSummary({ from: today, to: addDays(today, 1) }, { enabled: hasPermission(me, "executive.view") });
  const waiting = summary.data ? summary.data.decisions.budget_lines + summary.data.decisions.cash_requests + summary.data.decisions.fuel_requests : 0;
  return filterByPermission(me, NAV).map((item) => (item.to === "/decisions" && waiting > 0 ? { ...item, label: `Decisions (${waiting})` } : item));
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
  const nav = useNav(me);
  return (
    <ExecutiveShell
      siteName={me.site_name ?? me.site_id}
      today={formatHarare(new Date().toISOString(), "weekday-date")}
      nav={nav}
      user={{ name: me.name, roleLabel: ROLE_LABELS[me.role] }}
      onSignOut={() => void onSignOut()}
      banner={<OfflineBanner />}
    >
      <Outlet />
    </ExecutiveShell>
  );
}
