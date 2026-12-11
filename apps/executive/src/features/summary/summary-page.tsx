import { problemMessage, useCashRequests, useDashboard, useExecutiveSummary, useFivePlans } from "@mine360/api-client";
import { RequirePermission, usePermission } from "@mine360/auth";
import { keepPreviousData } from "@tanstack/react-query";
import { formatHarare, formatMoney, formatQty, harareToday } from "@mine360/domain";
import { isPositiveMoney, type ExecutiveSummary } from "@mine360/schemas";
import {
  AttentionRow,
  Button,
  CountStat,
  DashboardStep,
  ErrorState,
  EvidenceLink,
  FivePlans,
  PageHeader,
  SectionCard,
  SimulatedBadge,
  Skeleton,
  useCsvExport,
  DowntimeNote,
} from "@mine360/ui";
import { BanknoteIcon, CctvIcon, CookingPotIcon, DownloadIcon, FuelIcon, MapPinnedIcon, TractorIcon, TriangleAlertIcon, WalletCardsIcon, WrenchIcon } from "lucide-react";
import { PeriodSwitch } from "../shared/period-switch";
import { AtAGlance } from "./at-a-glance";
import { summaryCsv } from "./csv";
import { addDays, usePeriod, type ExecutivePeriod } from "../shared/period";
import { DECISION_PERMISSIONS } from "../../app/navigation";

const litres = (n: number) => formatQty(n, "L") ?? "—";
const tpl = (n: number | null) => (n === null ? "Not known" : `${n} t/L`);
const query = (p: ExecutivePeriod) => `view=${p.view}&date=${p.from}`;
/** The day the Machines page opens on: the day itself, else the period's last day up to today. */
const machinesDay = (p: ExecutivePeriod) => {
  const last = addDays(p.to, -1);
  const today = harareToday();
  return p.view === "day" ? p.from : last < today ? last : today;
};

/**
 * A compact data and connection status (ADD-80, ADD-83): what the dashboard can and cannot see.
 * Monitoring outages stay prominent; an unconfigured camera is never shown as healthy.
 */
function DataStatus() {
  const today = harareToday();
  const dashboard = useDashboard({ date: today }, { refetchInterval: 60_000 });
  const d = dashboard.data;
  if (!d) return null;
  const cameras = d.cameras.ok + d.cameras.problem;
  const noSignal = d.machines.counts.stale ?? 0;
  const problem = d.cameras.problem > 0 || noSignal > 0;
  return (
    <p
      role="status"
      aria-label="Data status"
      className={
        problem
          ? "flex flex-wrap items-center gap-x-3 gap-y-1 border-l-4 border-l-warning bg-warning-soft px-4 py-2 text-sm text-warning-soft-foreground"
          : "flex flex-wrap items-center gap-x-3 gap-y-1 border-l-4 border-l-border px-4 py-2 text-sm text-muted-foreground"
      }
    >
      {problem ? <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" /> : null}
      <span>
        <span className="font-semibold">Cameras:</span>{" "}
        {cameras === 0 ? "none set up, nothing monitored by camera" : `${d.cameras.ok} working, ${d.cameras.problem} with a problem`}
      </span>
      {d.cameras.simulated ? <SimulatedBadge /> : null}
      <span>
        <span className="font-semibold">GPS:</span> {noSignal === 0 ? "every tracked machine reporting" : `${noSignal} ${noSignal === 1 ? "machine" : "machines"} without a signal`}
      </span>
      <span>Updated {formatHarare(new Date(dashboard.dataUpdatedAt).toISOString(), "time")}</span>
    </p>
  );
}

/** Step 1 (ADD-83): what needs this Executive's decision, most serious first, each opening its record. */
function NeedsDecision({ s, period }: { s: ExecutiveSummary; period: ExecutivePeriod }) {
  const canDecide = usePermission(DECISION_PERMISSIONS);
  const cash = useCashRequests({ state: "requested", limit: 5 }, { enabled: canDecide });
  const payRuns = s.decisions.pay_runs ?? 0;
  const waiting = s.decisions.budget_lines + s.decisions.cash_requests + s.decisions.fuel_requests + payRuns;
  const critical = s.problems.reduce((n, p) => n + p.critical_open, 0);
  const rows = [
    critical > 0 && (
      <AttentionRow key="critical" severity="critical" title={`${critical} safety stop(s) still open`} detail="A worker stopped work for safety." actions={<EvidenceLink to="/problems">See the problems</EvidenceLink>} />
    ),
    s.fuel.beyond_plan_l > 0 && (
      <AttentionRow key="fuel" severity="warning" title={`${litres(s.fuel.beyond_plan_l)} issued beyond the fuel plan`} detail="Fuel issued above a machine's planned litres for the day." actions={<EvidenceLink to={`/machines?date=${machinesDay(period)}`}>See the machines</EvidenceLink>} />
    ),
    isPositiveMoney(s.cash.unexplained) && (
      <AttentionRow key="cash" severity="warning" title={`${formatMoney(s.cash.unexplained)} released but not yet explained`} detail="Released cash without verified receipts or returned change." actions={<EvidenceLink to={`/cash?${query(period)}`}>See the cash</EvidenceLink>} />
    ),
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-3">
      {rows.length > 0 ? (
        <section aria-label="Needs your attention" className="flex flex-col gap-2">
          {rows}
        </section>
      ) : null}
      <SectionCard
        title={waiting > 0 ? `${waiting} decision(s) wait for you` : "No decision waits for you"}
        icon={BanknoteIcon}
        as="h3"
        tone={waiting > 0 ? "warning" : "default"}
        description={
          <>
            {`${s.decisions.budget_lines} budget line(s) · ${s.decisions.cash_requests} cash request(s) over budget · ${s.decisions.fuel_requests} fuel request(s) beyond the plan · ${payRuns} pay run(s) to approve`}
            {s.decisions.cash_waiting_on_others ? (
              <span className="block">{`Also ${s.decisions.cash_waiting_on_others} you approved, waiting for a second executive.`}</span>
            ) : null}
          </>
        }
        footer={canDecide ? <EvidenceLink to="/decisions">Decide in Authority Metrics</EvidenceLink> : undefined}
      >
        {cash.data && cash.data.items.length > 0 ? (
          <ul aria-label="Cash requests waiting for you" className="flex flex-col divide-y text-sm">
            {cash.data.items.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                <span>
                  <span className="font-semibold">{r.purpose}</span> · requested by {r.requested_by_name}
                </span>
                <span className="flex items-baseline gap-3">
                  <span className="tabular font-semibold">{formatMoney(r.amount)}</span>
                  <span className="text-muted-foreground">{r.events[0] ? `raised ${formatHarare(r.events[0].occurred_at)}` : ""}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </SectionCard>
    </div>
  );
}

const minutesText = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

/** Step 4 (ADD-83, ADD-77): where performance is lost: open problems, who owns each fix, time lost. */
function PerformanceLost({ s }: { s: ExecutiveSummary }) {
  const l = s.losses;
  return (
    <SectionCard
      title="Breakdowns, delays and stoppages"
      icon={WrenchIcon}
      as="h3"
      tone={l.open_without_owner > 0 ? "warning" : "default"}
      description={`${l.open} open · ${l.open_without_owner} without a cause and owner · ${minutesText(l.downtime_min)} from report to fix for those resolved`}
      footer={<EvidenceLink to="/problems">Where performance is lost</EvidenceLink>}
    >
      {l.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No problem reported in the period.</p>
      ) : (
        <ul aria-label="Problems in the period" className="flex flex-col divide-y text-sm">
          {l.items.map((p) => (
            <li key={p.id} className="flex flex-col gap-0.5 py-2">
              <span className="font-semibold">
                {p.equipment_code ? `${p.equipment_code}: ` : ""}
                {p.description}
              </span>
              <span className="text-muted-foreground">
                {p.status === "open" ? "Open" : `Resolved after ${minutesText(p.duration_min ?? 0)}`}
                {p.section_name ? ` · ${p.section_name}` : ""}
                {p.owner_name ? ` · fix owned by ${p.owner_name}` : " · cause and owner not recorded"}
                {p.cause ? ` · cause: ${p.cause}` : ""}
                {p.expected_resolution_at && p.status === "open" ? ` · expected fixed ${formatHarare(p.expected_resolution_at)}` : ""}
              </span>
              <DowntimeNote downtime={p.downtime} />
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm" data-testid="downtime-totals">
        Estimates for the stoppages resolved in the period: <span className="font-semibold">{formatMoney(l.hire_cost_while_down)}</span> hire cost while down ·{" "}
        <span className="font-semibold">{l.tonnes_lost !== null ? `${l.tonnes_lost} t` : "no tonnes estimated"}</span> lost
      </p>
      <p className="text-xs text-muted-foreground">
        Causes and owners are as recorded by the Site manager. Hire cost follows each hire agreement; tonnes lost come from the expected output per hour and are never valued in dollars.
      </p>
    </SectionCard>
  );
}

/** Step 5 (ADD-83): money, fuel and hired equipment. Cash released and costs incurred are different measures. */
function MoneyFuelHire({ s, period }: { s: ExecutiveSummary; period: ExecutivePeriod }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
      <SectionCard title="Fuel" icon={FuelIcon} as="h3" to={`/plan?date=${period.from}`} linkLabel="Fuel: open the plan and forecast" description="Planned, issued, recorded in the field and estimated, each apart.">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <CountStat label="Planned" value={litres(s.fuel.planned_l)} />
          <CountStat label="Issued from the store" value={litres(s.fuel.issued_l)} />
          <CountStat label="Recorded in the field" value={litres(s.fuel.field_recorded_l)} />
          <CountStat label="Estimated use" value={litres(s.fuel.estimated_l)} />
          <CountStat label="Beyond the plan" value={litres(s.fuel.beyond_plan_l)} warn={s.fuel.beyond_plan_l > 0} />
        </dl>
        {/* Fuel efficiency is kept apart from production quantities. */}
        <dl aria-label="Tonnes per litre" className="grid grid-cols-3 gap-4 border-t pt-3">
          <CountStat label="Planned t/L" value={tpl(s.fuel.planned_t_per_l)} />
          <CountStat label="Actual t/L (estimate)" value={tpl(s.fuel.actual_t_per_l)} warn={s.fuel.actual_t_per_l !== null && s.fuel.baseline_t_per_l !== null && s.fuel.actual_t_per_l < s.fuel.baseline_t_per_l} />
          <CountStat label="Site baseline" value={tpl(s.fuel.baseline_t_per_l)} />
        </dl>
      </SectionCard>

      <SectionCard title="Cash" icon={BanknoteIcon} as="h3" to={`/cash?${query(period)}`} linkLabel="Cash: open the cash summary" description="USD. Within the budget the System approves; outside it, you do.">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <CountStat label="Approved within the budget" value={formatMoney(s.cash.within_plan)} />
          <CountStat label="Approved outside the budget" value={formatMoney(s.cash.outside_plan)} />
          <CountStat label={`Waiting for you (${s.cash.waiting.count})`} value={formatMoney(s.cash.waiting.amount)} warn={s.cash.waiting.count > 0} />
          <CountStat label="Released" value={formatMoney(s.cash.released)} />
          <CountStat label="Receipts verified" value={formatMoney(s.cash.verified)} />
          <CountStat label="Change returned" value={formatMoney(s.cash.returned)} />
          {/* INV-17: the unexplained balance is always shown, highlighted when above zero. */}
          <CountStat
            label={
              <>
                {isPositiveMoney(s.cash.unexplained) ? <TriangleAlertIcon aria-hidden="true" className="size-3.5" /> : null}
                Still to explain
              </>
            }
            value={formatMoney(s.cash.unexplained)}
            warn={isPositiveMoney(s.cash.unexplained)}
          />
        </dl>
      </SectionCard>

      <SectionCard title="Hired equipment" icon={TractorIcon} as="h3" description="USD. Hire cost only: fuel and running costs are kept apart.">
        {s.hire.agreements === 0 && s.hire.other_currency === 0 ? (
          <>
            <p className="font-semibold">Hire not configured</p>
            <p className="text-sm text-muted-foreground">No hire agreement is recorded. Site managers add them on a machine's record.</p>
          </>
        ) : (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <CountStat label="Machines on hire" value={String(s.hire.agreements)} />
            <CountStat label="Productive (working)" value={formatQty(s.hire.productive_h, "h") ?? "—"} />
            <CountStat label="Chargeable (verified)" value={[s.hire.chargeable_h ? formatQty(s.hire.chargeable_h, "h") : null, s.hire.chargeable_days ? `${s.hire.chargeable_days} day(s)` : null].filter(Boolean).join(" + ") || "0 h"} />
            <CountStat label="Hire cost incurred" value={formatMoney(s.hire.cost_incurred)} />
            <CountStat label="Invoiced" value={formatMoney(s.hire.invoiced)} />
            <CountStat label="Paid" value={formatMoney(s.hire.paid)} />
            <CountStat label="Owed to suppliers (to date)" value={formatMoney(s.hire.balance)} warn={isPositiveMoney(s.hire.balance)} />
            <CountStat label="Days not verified" value={String(s.hire.unverified_days)} warn={s.hire.unverified_days > 0} />
          </dl>
        )}
        {s.hire.other_currency > 0 ? <p className="text-xs text-muted-foreground">{s.hire.other_currency} agreement(s) in another currency are left out.</p> : null}
      </SectionCard>

      <SectionCard title="Kitchen" icon={CookingPotIcon} as="h3" description="Meals planned in the period. Cost is an estimate of the priced ingredients only.">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <CountStat label="Meals planned" value={String(s.kitchen.meals_planned)} />
          <CountStat label="Portions planned" value={String(s.kitchen.portions_planned)} />
          <CountStat label="Meals served" value={`${s.kitchen.served} (${s.kitchen.meals_served} meal(s) recorded)`} />
          <CountStat label="Estimated cost" value={s.kitchen.estimated_cost ? formatMoney(s.kitchen.estimated_cost) : "Not known"} />
          <CountStat label="Meals short of stock" value={String(s.kitchen.meals_short)} warn={s.kitchen.meals_short > 0} />
          <CountStat label="Unusual waste" value={String(s.kitchen.unusual_waste_meals)} warn={s.kitchen.unusual_waste_meals > 0} />
        </dl>
        {s.kitchen.unpriced_items.length > 0 ? <p className="text-xs text-muted-foreground">No price yet for {s.kitchen.unpriced_items.join(", ")}: left out of the cost.</p> : null}
      </SectionCard>

      <SectionCard title="Pay" icon={WalletCardsIcon} as="h3" description="USD. Pay runs ending in the period." footer={<EvidenceLink to="/pay">Pay runs</EvidenceLink>}>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <CountStat label="Due" value={formatMoney(s.payroll.due)} />
          <CountStat label="Paid" value={formatMoney(s.payroll.paid)} />
          <CountStat label="Outstanding" value={formatMoney(s.payroll.outstanding)} warn={isPositiveMoney(s.payroll.outstanding)} />
          <CountStat label="Waiting for approval" value={String(s.payroll.runs_waiting)} warn={s.payroll.runs_waiting > 0} />
          <CountStat label="Employees without pay terms" value={String(s.payroll.employees_without_terms)} warn={s.payroll.employees_without_terms > 0} />
        </dl>
      </SectionCard>
    </div>
  );
}

/** Step 6 (ADD-83): the evidence behind the figures and the health of what collects it. */
function Evidence() {
  const today = harareToday();
  const dashboard = useDashboard({ date: today }, { refetchInterval: 60_000 });
  const d = dashboard.data;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <SectionCard title="Cameras" icon={CctvIcon} as="h3" action={d?.cameras.simulated ? <SimulatedBadge /> : undefined} footer={<EvidenceLink to="/cameras">Cameras</EvidenceLink>}>
        {d ? (
          d.cameras.ok + d.cameras.problem === 0 ? (
            <p className="text-sm font-semibold">No cameras are set up: nothing is monitored by camera.</p>
          ) : (
            <dl className="grid grid-cols-3 gap-3">
              <CountStat label="Working" value={d.cameras.ok} />
              <CountStat label="With a problem" value={d.cameras.problem} warn={d.cameras.problem > 0} />
              <CountStat label="Cycles to review" value={d.cameras.cycles_needing_review} warn={d.cameras.cycles_needing_review > 0} />
            </dl>
          )
        ) : (
          <Skeleton className="h-16 w-full" />
        )}
      </SectionCard>
      <SectionCard title="GPS and locations" icon={MapPinnedIcon} as="h3" footer={<EvidenceLink to="/map">Live Map</EvidenceLink>}>
        {d ? (
          <dl className="grid grid-cols-3 gap-3">
            <CountStat label="Working" value={d.machines.counts.working ?? 0} />
            <CountStat label="Travelling" value={d.machines.counts.travelling ?? 0} />
            <CountStat label="Without a signal" value={d.machines.counts.stale ?? 0} warn={(d.machines.counts.stale ?? 0) > 0} />
          </dl>
        ) : (
          <Skeleton className="h-16 w-full" />
        )}
        <p className="text-xs text-muted-foreground">Positions come from GPS trackers. A machine's assigned work area is not a live location.</p>
      </SectionCard>
    </div>
  );
}

/** Step 3 (ADD-83): the five plans, read only, for the period's day (today for a week or month). */
function Plans({ date }: { date: string }) {
  const plans = useFivePlans(date);
  if (plans.error) return <ErrorState message={problemMessage(plans.error).detail} onRetry={plans.refetch} />;
  return <FivePlans orePlan={plans.orePlan} washRuns={plans.washRuns} washDay={plans.washDay} clean={plans.clean} kitchen={plans.kitchen} payRuns={plans.payRuns} links={{ ore: `/plan?date=${date}`, gold: "/production", clean: "/production", pay: "/pay" }} />;
}

/**
 * The Executive's Overview (ADD-83), in the order the questions come: 1 what needs my decision,
 * 2 where we stand (planned vs actual, by period), 3 the five plans, 4 where performance is lost,
 * 5 money, fuel and hired equipment, 6 the evidence and its monitoring. Plans, estimates and
 * measured figures stay apart (INV-11); every card opens its evidence (SCP-02).
 */
export function SummaryPage() {
  const [period, setPeriod] = usePeriod("day");
  // A refetch keeps the last render (dimmed) instead of a skeleton: no layout jump on a period change.
  const summary = useExecutiveSummary({ from: period.from, to: period.to }, { placeholderData: keepPreviousData });
  const exportCsv = useCsvExport();
  const s = summary.data;
  const planDay = period.view === "day" ? period.from : harareToday();

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Summary"
        description="What needs your decision, where Riverbed stands, the five plans, where performance is lost, money and fuel, and the evidence."
        actions={
          s ? (
            <RequirePermission perm="report.export">
              <Button
                variant="outline"
                onClick={() => {
                  const csv = summaryCsv(s, period);
                  exportCsv(csv.name, csv.options);
                }}
              >
                <DownloadIcon aria-hidden="true" />
                Export CSV
              </Button>
            </RequirePermission>
          ) : null
        }
        className="pb-0"
      />
      <DataStatus />
      <PeriodSwitch period={period} onChange={setPeriod} />
      {summary.isError && !s ? <ErrorState message={problemMessage(summary.error).detail} onRetry={() => void summary.refetch()} /> : null}

      <DashboardStep step={1} title="Needs your decision" description="Requests and discrepancies waiting for you, most serious first.">
        {s ? <NeedsDecision s={s} period={period} /> : <Skeleton className="h-32 w-full" aria-label="Loading decisions" />}
      </DashboardStep>

      <DashboardStep step={2} title="Where Riverbed stands" description={`${period.label}: output, fuel, cash and people against the plan.`}>
        {summary.isError && !s ? null : (
          <AtAGlance summary={s} loading={summary.isPending} refreshing={summary.isPlaceholderData} period={period} machinesDate={machinesDay(period)} periodQuery={query(period)} />
        )}
      </DashboardStep>

      <DashboardStep step={3} title="The five plans" description={`For ${planDay === harareToday() ? "today" : planDay}. Plans not built yet say "Not set up".`}>
        <Plans date={planDay} />
      </DashboardStep>

      <DashboardStep step={4} title="Where performance is lost" description="Breakdowns, delays and safety stops, by section.">
        {s ? <PerformanceLost s={s} /> : <Skeleton className="h-24 w-full" />}
      </DashboardStep>

      <DashboardStep step={5} title="Money, fuel and hired equipment" description="Cash released, costs incurred, hire, kitchen and pay are different measures and stay apart.">
        {s ? <MoneyFuelHire s={s} period={period} /> : <Skeleton className="h-48 w-full" />}
      </DashboardStep>

      <DashboardStep step={6} title="Evidence and monitoring" description="Whether the cameras and GPS trackers are reporting, and where to see their records.">
        <Evidence />
      </DashboardStep>
    </div>
  );
}
