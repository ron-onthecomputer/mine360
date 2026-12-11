import { formatQty } from "@mine360/domain";
import { formatMoney } from "@mine360/domain";
import { addMoney, type CleanProductionRecord, type DailyPlan, type KitchenDay, type PayRun, type WashPlantDay, type WashPlantRun } from "@mine360/schemas";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CookingPotIcon,
  FactoryIcon,
  GemIcon,
  MountainIcon,
  WalletCardsIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Skeleton } from "./ui/skeleton";

/** A plan's state, always shown with an icon and a word (never colour alone). */
export type PlanStatus = "not_set_up" | "not_planned" | "planned" | "recorded";

const STATUS: Record<PlanStatus, { label: string; icon: LucideIcon; variant: "outline" | "warning" | "info" | "success" }> = {
  not_set_up: { label: "Not set up", icon: CircleDashedIcon, variant: "outline" },
  not_planned: { label: "Not planned", icon: CircleDotIcon, variant: "warning" },
  planned: { label: "Planned", icon: CircleCheckIcon, variant: "info" },
  recorded: { label: "Recorded", icon: CircleCheckIcon, variant: "success" },
};

export function PlanStatusBadge({ status }: { status: PlanStatus }) {
  const { label, icon: Icon, variant } = STATUS[status];
  return (
    <Badge variant={variant} data-status={status}>
      <Icon aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}

export interface PlanCardProps {
  title: string;
  icon: LucideIcon;
  status: PlanStatus;
  /** Who is responsible; "Not recorded" when nobody is. */
  responsible: ReactNode;
  /** The relevant target, with its unit and kind (plan, estimate, measured). */
  target: ReactNode;
  /** One or two lines of what has happened. */
  detail?: ReactNode;
  /** The next action, as a link to the record or form. */
  action?: { to: string; label: string };
}

/** One of the five plans (ADD-68): status, responsible person, target and next action. */
export function PlanCard({ title, icon: Icon, status, responsible, target, detail, action }: PlanCardProps) {
  return (
    <li className={cn("flex flex-col gap-2 border bg-card p-4", status === "not_set_up" && "border-dashed bg-transparent")} data-plan={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Icon aria-hidden="true" className="size-5 shrink-0" />
          {title}
        </h3>
        <PlanStatusBadge status={status} />
      </div>
      <dl className="grid gap-1 text-sm">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">Responsible:</dt>
          <dd>{responsible}</dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">Target:</dt>
          <dd>{target}</dd>
        </div>
      </dl>
      {detail ? <div className="text-sm text-muted-foreground">{detail}</div> : null}
      {action ? (
        <Link to={action.to} className="mt-auto inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">
          {action.label}
        </Link>
      ) : null}
    </li>
  );
}

const MEAL_TEXT = { breakfast: "Breakfast", lunch: "Lunch", supper: "Supper", other: "Other meal" } as const;

/** ADD-71: the day's meals: headcount, cost of the priced items, shortages and unusual waste. */
function KitchenCard({ kitchen, link }: { kitchen: KitchenDay | null; link: string | undefined }) {
  if (kitchen === null) {
    return <PlanCard title="Kitchen" icon={CookingPotIcon} status="not_set_up" responsible="Not shown to your role" target="Not shown to your role" />;
  }
  const plans = kitchen.plans;
  const shortages = plans.flatMap((p) => p.shortages);
  const unpriced = [...new Set(plans.flatMap((p) => p.unpriced))];
  const priced = plans.flatMap((p) => (p.estimated_cost ? [p.estimated_cost] : []));
  // Exact decimal sum of the server's per-meal estimates (never floats for money).
  const cost = priced.length > 0 && priced.every((m) => m.currency === priced[0]?.currency) ? priced.reduce((sum, m) => addMoney(sum, m)) : null;
  const served = plans.every((p) => p.status === "served") && plans.length > 0;
  return (
    <PlanCard
      title="Kitchen"
      icon={CookingPotIcon}
      status={plans.length === 0 ? "not_planned" : served ? "recorded" : "planned"}
      responsible={plans.length > 0 ? `${plans[0]?.cook_name ?? ""} (cook) · planned by ${plans[0]?.planned_by_name ?? ""}` : "Not planned yet"}
      target={
        plans.length > 0 ? (
          <>
            {plans.map((p) => `${MEAL_TEXT[p.meal]} ${p.planned_portions} portions`).join(" · ")} for {kitchen.crew_expected} crew expected
          </>
        ) : (
          `${kitchen.crew_expected} crew expected; no meal planned`
        )
      }
      detail={
        plans.length > 0 ? (
          <>
            {cost ? `Estimated cost ${formatMoney(cost)}${unpriced.length > 0 ? ` (no price for ${unpriced.join(", ")})` : ""}. ` : "No priced ingredients. "}
            {shortages.length > 0 ? `Short: ${shortages.join("; ")}. ` : "No shortages. "}
            {plans.some((p) => p.unusual_waste) ? "Unusual waste recorded." : ""}
          </>
        ) : (
          "Meals are planned from attendance and the day's work schedule, with stock from the kitchen stores."
        )
      }
      action={link ? { to: link, label: plans.length > 0 ? "Open the kitchen" : "Plan today's meals" } : undefined}
    />
  );
}

const PAY_STATUS = { prepared: "waiting for an executive's approval", approved: "approved, pay to record", paid: "paid" } as const;

/** ADD-73/74: the latest pay run: who prepared it, the amount due, and where it stands. */
function SalaryCard({ runs, link }: { runs: readonly PayRun[] | null; link: string | undefined }) {
  if (runs === null) return <PlanCard title="Salary" icon={WalletCardsIcon} status="not_set_up" responsible="Not shown to your role" target="Not shown to your role" />;
  const run = runs[0];
  const due = run?.totals[0];
  return (
    <PlanCard
      title="Salary"
      icon={WalletCardsIcon}
      status={!run ? "not_planned" : run.status === "prepared" ? "planned" : "recorded"}
      responsible={run ? `${run.prepared_by_name} (prepared)${run.approved_by_name ? ` · approved by ${run.approved_by_name}` : ""}` : "No pay run yet"}
      target={run ? <>{due ? `${formatMoney(due.due)} due` : "Nothing due"} for {run.period_from} to {run.period_to}</> : "No pay run prepared"}
      detail={
        run ? (
          <>
            {PAY_STATUS[run.status]}.{due ? ` Outstanding ${formatMoney(due.outstanding)}.` : ""}
            {run.employees_without_terms > 0 ? ` ${run.employees_without_terms} employee(s) have no pay terms.` : ""}
          </>
        ) : (
          "Pay runs are worked out from each person's pay terms and approved attendance."
        )
      }
      action={link ? { to: link, label: run ? "Open pay" : "Prepare a pay run" } : undefined}
    />
  );
}

export interface FivePlansProps {
  /** The day's ore plan; null when none is set; undefined while loading. */
  orePlan: DailyPlan | null | undefined;
  /** The day's wash-plant runs; undefined while loading. */
  washRuns: readonly WashPlantRun[] | undefined;
  /** ADD-69: the day's shift targets against what was recorded; undefined while loading. */
  washDay: WashPlantDay | undefined;
  /** ADD-70: the day's clean production records; undefined while loading. */
  clean: readonly CleanProductionRecord[] | undefined;
  /** ADD-71: the day's kitchen; undefined while loading, null when this role cannot see it. */
  kitchen: KitchenDay | null | undefined;
  /** ADD-74: the latest pay runs; undefined while loading, null when this role cannot see pay. */
  payRuns: readonly PayRun[] | null | undefined;
  /**
   * Where each next action goes. The Site manager gets the forms; the Executive gets read-only
   * pages (or nothing), so routine editing controls are not offered (ADD-85).
   */
  links: { ore?: string; orePlanMissing?: string; wash?: string; gold?: string; clean?: string; kitchen?: string; pay?: string };
}

/**
 * The five plans (ADD-68) in production order: ore → wash plant → clean production, with kitchen
 * and salary supporting them. Only real records are shown; a plan without a workflow says "Not set
 * up" and why, never a decorative figure. Plan, measured and estimate stay labelled (INV-11).
 */
const LIMIT_TEXT = { stockpile: "the stockpile", throughput: "plant throughput", loading_capacity: "loading capacity" } as const;

const CLEAN_STATUS_TEXT: Record<CleanProductionRecord["status"], string> = {
  planned: "planned",
  in_progress: "in progress",
  finished: "finished, not handed over",
  handed_over: "handed over",
};

export function FivePlans({ orePlan, washRuns, washDay, clean, kitchen, payRuns, links }: FivePlansProps) {
  if (orePlan === undefined || washRuns === undefined || washDay === undefined || clean === undefined || kitchen === undefined || payRuns === undefined) {
    return (
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-5" role="status" aria-label="Loading the five plans">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} shape="card" className="h-44 w-full" />
        ))}
      </ul>
    );
  }
  const runs = washRuns.filter((r) => r.tonnes_fed !== null || r.hours_run !== null || r.gold_g !== null);
  const lastRun = runs[0];
  const fed = runs.reduce((s, r) => s + (r.tonnes_fed ?? 0), 0);
  const targets = washDay.shifts.flatMap((s) => (s.target ? [s.target] : []));
  const binding = targets.find((t) => t.limiting_factor)?.limiting_factor;
  const cleanNow = clean.find((c) => c.status !== "handed_over") ?? clean[0];
  const recovered = cleanNow?.weighings.filter((w) => w.kind === "gold_recovered").at(-1);

  return (
    <ul aria-label="The five plans" className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
      <PlanCard
        title="Ore day plan"
        icon={MountainIcon}
        status={orePlan ? "planned" : "not_planned"}
        responsible={orePlan ? orePlan.set_by_name : "Not planned yet"}
        target={
          orePlan ? (
            <>
              {formatQty(orePlan.totals.expected_t, "t")} to the stockpile (plan)
              {orePlan.totals.expected_gold_g !== null ? ` · ${formatQty(orePlan.totals.expected_gold_g, "g")} gold expected (plan × grade)` : " · gold not expected until every area is graded"}
            </>
          ) : (
            "No target until the day is planned"
          )
        }
        detail={
          orePlan ? (
            <>Fuel planned {formatQty(orePlan.totals.fuel_l, "L")}. Measured so far: {formatQty(orePlan.output.measured_t.value, "t") ?? "not measured yet"}.</>
          ) : undefined
        }
        action={orePlan ? (links.ore ? { to: links.ore, label: "Open the ore day plan" } : undefined) : links.orePlanMissing ? { to: links.orePlanMissing, label: "Plan today's ore" } : undefined}
      />
      <PlanCard
        title="Wash plant"
        icon={FactoryIcon}
        status={lastRun ? "recorded" : targets.length > 0 ? "planned" : "not_planned"}
        responsible={targets[0] ? `${targets[0].set_by_name} (set the target)` : lastRun ? `${lastRun.recorded_by_name} (recorded the run)` : "Not planned yet"}
        target={
          washDay.target_processed_t !== null ? (
            <>
              {formatQty(washDay.target_feed_t, "t")} feed · {formatQty(washDay.target_processed_t, "t")} processed (shift targets)
              {binding ? ` · limited by ${LIMIT_TEXT[binding]}` : ""}
            </>
          ) : (
            "No shift target set"
          )
        }
        detail={
          lastRun ? (
            <>
              Fed today: {formatQty(fed, "t")} (recorded) from {lastRun.source_pile.name}.
              {washDay.actual_processed_t.value !== null ? ` Processed: ${formatQty(washDay.actual_processed_t.value, "t")} (measured).` : ""}
            </>
          ) : (
            "No plant run recorded today. The plant can feed ore stockpiled on earlier days."
          )
        }
        action={links.wash ? { to: links.wash, label: targets.length > 0 ? "Open the wash plant" : "Set the shift target" } : undefined}
      />
      <PlanCard
        title="Clean production"
        icon={GemIcon}
        status={!cleanNow ? "not_planned" : cleanNow.status === "handed_over" || cleanNow.status === "finished" ? "recorded" : "planned"}
        responsible={cleanNow ? cleanNow.people.map((p) => p.name).join(", ") : "Not planned yet"}
        target={
          cleanNow ? (
            cleanNow.expected_gold_g.value !== null ? (
              <>{formatQty(cleanNow.expected_gold_g.value, "g")} gold expected (estimate)</>
            ) : (
              `Expected gold not known: ${cleanNow.expected_gold_g.assumptions[0] ?? "no basis"}`
            )
          ) : (
            "No recovery planned today"
          )
        }
        detail={
          cleanNow ? (
            <>
              {cleanNow.planned_date}: {CLEAN_STATUS_TEXT[cleanNow.status]}.{" "}
              {recovered ? `Gold recovered ${formatQty(recovered.quantity, "g")} (measured${recovered.verified_by_name ? `, verified by ${recovered.verified_by_name}` : ", not verified yet"}).` : "No gold weighed yet."}
            </>
          ) : (
            "Gold recovery and cleaning is recorded against the wash plant runs it comes from."
          )
        }
        action={links.clean ? { to: links.clean, label: cleanNow ? "Open clean production" : "Plan the recovery" } : links.gold ? { to: links.gold, label: "Production funnel" } : undefined}
      />
      <KitchenCard kitchen={kitchen} link={links.kitchen} />
      <SalaryCard runs={payRuns} link={links.pay} />
    </ul>
  );
}
