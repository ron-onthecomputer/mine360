import { problemMessage, useDashboard, useOverview } from "@mine360/api-client";
import { useMe, usePermission } from "@mine360/auth";
import { harareToday } from "@mine360/domain";
import { MiniLiveMap } from "@mine360/map";
import { FORECAST_HOURS } from "@mine360/schemas";
import {
  ErrorState,
  EvidenceLink,
  PageHeader,
  SectionCard,
  Skeleton,
} from "@mine360/ui";
import { useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { appEnv } from "../../../app/env";
import { AttentionStrip } from "../components/attention-strip";
import { CommandGrid } from "../components/command-grid";
import { KpiGrid } from "../components/kpi-grid";
import { LatestAlerts } from "../components/latest-alerts";
import { BellRingIcon, CalendarClockIcon, MapIcon } from "lucide-react";
import { TodaysDeployments } from "../components/todays-deployments";

const DEFAULT_HOURS = 4;

function hoursFrom(params: URLSearchParams): number {
  const n = Number(params.get("hours"));
  return (FORECAST_HOURS as readonly number[]).includes(n) ? n : DEFAULT_HOURS;
}

export interface OverviewPageProps {
  /** Test seam for the mini map. */
  webgl?: boolean;
}

export function OverviewPage({ webgl }: OverviewPageProps) {
  const me = useMe();
  const canSeeMap = usePermission("map.view");
  const canSeeShifts = usePermission("shift.view");
  const [params, setParams] = useSearchParams();
  const hours = hoursFrom(params);
  const today = harareToday();
  const dashboard = useDashboard(
    { date: today, forecast_hours: hours },
    { refetchInterval: 60_000, placeholderData: (previous) => previous },
  );
  const overview = useOverview({ date: today }, { refetchInterval: 60_000 });
  const navigate = useNavigate();
  const openVehicle = useCallback(
    (id: string) => navigate(`/map?vehicle=${encodeURIComponent(id)}`),
    [navigate],
  );
  const setHours = (h: number) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("hours", String(h));
        return next;
      },
      { replace: true },
    );

  const map = canSeeMap ? (
    <SectionCard
      id="mini-map"
      title="Live map"
      icon={MapIcon}
      action={<EvidenceLink to="/map">Open Live Map</EvidenceLink>}
    >
      <MiniLiveMap
        siteId={me?.site_id ?? null}
        onOpenVehicle={openVehicle}
        webgl={webgl}
      />
      {appEnv.useMocks ? (
        <p className="text-xs text-muted-foreground">
          Positions come from the GPS simulator (demo data).
        </p>
      ) : null}
    </SectionCard>
  ) : null;
  const alerts = (
    <SectionCard id="latest-alerts" title="Latest alerts" icon={BellRingIcon}>
      <LatestAlerts />
    </SectionCard>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Overview"
        description="The whole site now: problems first, then output, machines, cameras, fuel, people and money."
        className="pb-2"
      />

      {dashboard.isPending ? (
        <div
          className="grid gap-4 md:grid-cols-2"
          aria-label="Loading the dashboard"
        >
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} shape="card" className="h-40 w-full" />
          ))}
        </div>
      ) : dashboard.error ? (
        <ErrorState
          title={problemMessage(dashboard.error).title}
          message={problemMessage(dashboard.error).detail}
          onRetry={() => void dashboard.refetch()}
        />
      ) : (
        <AttentionStrip items={dashboard.data.attention} />
      )}

      {overview.isPending ? (
        <Skeleton
          shape="card"
          className="h-32 w-full"
          aria-label="Loading today's figures"
        />
      ) : overview.error ? (
        <ErrorState
          message={overview.error.message}
          onRetry={() => void overview.refetch()}
        />
      ) : (
        <KpiGrid summary={overview.data} />
      )}

      {dashboard.data ? (
        <CommandGrid
          summary={dashboard.data}
          hours={hours}
          onHoursChange={setHours}
          map={map}
          alerts={alerts}
        />
      ) : (
        <div className="grid items-start gap-4 xl:grid-col">
          {map}
          {/* {alerts} */}
        </div>
      )}

      {canSeeShifts ? (
        <SectionCard
          id="todays-deployments"
          title="Today's deployments"
          icon={CalendarClockIcon}
          action={
            <EvidenceLink to="/equipment/shift-work">
              All times in Shift work
            </EvidenceLink>
          }
        >
          <TodaysDeployments />
        </SectionCard>
      ) : null}
    </div>
  );
}
