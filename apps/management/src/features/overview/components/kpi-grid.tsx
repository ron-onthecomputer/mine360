import { formatMoney } from "@mine360/domain";
import { isPositiveMoney, type OverviewSummary } from "@mine360/schemas";
import { EvidenceLink, StatCard } from "@mine360/ui";
import { BanknoteIcon, BellRingIcon, FuelIcon, WalletIcon } from "lucide-react";

/**
 * Today's money, fuel and alert figures (GET /overview). Output and machine states are on the
 * command dashboard (CommandGrid). Each card links to the records behind it.
 */
export function KpiGrid({ summary }: { summary: OverviewSummary }) {
  const unexplained = isPositiveMoney(summary.cash_unexplained);

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Spend today"
        icon={WalletIcon}
        value={formatMoney(summary.spend_today)}
        hint={<EvidenceLink to="/cash">Cash released today</EvidenceLink>}
      />
      <StatCard
        label="Cash needing explanation"
        icon={BanknoteIcon}
        value={formatMoney(summary.cash_unexplained)}
        tone={unexplained ? "danger" : "default"}
        toneLabel="Released cash without receipts or change"
        hint={<EvidenceLink to="/cash?filter=unexplained">Requests with a balance</EvidenceLink>}
      />
      <StatCard
        label="Fuel concerns"
        icon={FuelIcon}
        value={summary.fuel_concerns}
        tone={summary.fuel_concerns > 0 ? "warning" : "default"}
        toneLabel="Issued, recorded and estimated litres disagree"
        hint={<EvidenceLink to="/fuel">Fuel reconciliation</EvidenceLink>}
      />
      <StatCard
        label="Open alerts"
        icon={BellRingIcon}
        value={summary.open_alerts}
        tone={summary.open_alerts > 0 ? "warning" : "default"}
        toneLabel="Warnings and critical alerts not yet acknowledged"
        hint={<EvidenceLink to="#latest-alerts">Latest alerts</EvidenceLink>}
      />
    </div>
  );
}
