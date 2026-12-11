import { formatMoney } from "@mine360/domain";
import { isPositiveMoney, type DashboardSummary } from "@mine360/schemas";
import { panelClass } from "@mine360/ui";
import { ArrowRightIcon, type LucideIcon, BanknoteIcon, PackageIcon, ClipboardXIcon, FuelIcon, HandHelpingIcon, ReceiptIcon, WrenchIcon } from "lucide-react";
import { Link } from "react-router";
import { AttentionStrip } from "./attention-strip";

interface ActionItem {
  key: string;
  icon: LucideIcon;
  count: number;
  /** What one record is, then several. */
  text: [string, string];
  to: string;
  linkLabel: string;
}

/**
 * Step 5, Needs your action (ADD-82): the open problems (critical first, SCP-01) and the records and
 * requests waiting on the Site manager. Each count is the server's and opens the matching list
 * (ADD-89); nothing here is a dead-end number (SCP-02).
 */
export function NeedsAction({ summary }: { summary: DashboardSummary }) {
  const { attendance, cash, fuel } = summary;
  const items: ActionItem[] = [
    { key: "unmarked", icon: ClipboardXIcon, count: attendance.unmarked, text: ["attendance not marked", "attendances not marked"], to: "/shift/attendance", linkLabel: "Mark attendance" },
    { key: "requests", icon: HandHelpingIcon, count: summary.requests_open, text: ["crew request waiting for your support or decision", "crew requests waiting for your support or decision"], to: "/shift/requests", linkLabel: "Crew requests" },
    { key: "problems", icon: WrenchIcon, count: summary.problems_open, text: ["problem report open", "problem reports open"], to: "/shift/problem-reports", linkLabel: "Problem reports" },
    { key: "fuel", icon: FuelIcon, count: fuel.requests_waiting, text: ["fuel request waiting", "fuel requests waiting"], to: "/fuel/requests", linkLabel: "Fuel requests" },
    // ADD-65: goods delivered on site that a Site manager has not checked yet.
    {
      key: "deliveries", icon: PackageIcon, count: summary.deliveries_awaiting_receipt ?? 0,
      text: ["delivery waiting for you to confirm receipt", "deliveries waiting for you to confirm receipt"], to: "/cash?filter=awaiting_receipt", linkLabel: "Deliveries",
    },
  ];
  if (cash) {
    items.push(
      { key: "receipts", icon: ReceiptIcon, count: cash.missing_receipts_count, text: ["cash release without receipts", "cash releases without receipts"], to: "/cash?filter=unexplained", linkLabel: "Missing receipts" },
      { key: "approval", icon: BanknoteIcon, count: cash.awaiting_approval_count, text: [`cash request waiting for approval (${formatMoney(cash.awaiting_approval)})`, `cash requests waiting for approval (${formatMoney(cash.awaiting_approval)})`], to: "/cash?state=requested", linkLabel: "Cash requests" },
    );
  }
  const open = items.filter((i) => i.count > 0);

  return (
    <div className="flex flex-col gap-4">
      <AttentionStrip items={summary.attention} />
      {cash && isPositiveMoney(cash.unexplained) ? (
        // INV-17: the unexplained balance is always visible and highlighted when above zero.
        <p className={panelClass("well", "border-l-4 border-l-destructive px-4 py-3 text-sm font-semibold")}>
          Unexplained cash: {formatMoney(cash.unexplained)} released without receipts or change.{" "}
          <Link to="/cash?filter=unexplained" className="underline underline-offset-4">
            See the requests
          </Link>
        </p>
      ) : null}
      {open.length > 0 ? (
        <ul aria-label="Records and requests waiting for you" className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {open.map(({ key, icon: Icon, count, text, to, linkLabel }) => (
            <li key={key} className={panelClass("well", "flex items-center justify-between gap-3 px-4 py-3")}>
              <span className="flex items-center gap-2">
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                <span>
                  <span className="tabular font-semibold">{count}</span> {count === 1 ? text[0] : text[1]}
                </span>
              </span>
              <Link to={to} className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold underline underline-offset-4">
                {linkLabel}
                <ArrowRightIcon aria-hidden="true" className="size-3.5" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No requests or records waiting for you.</p>
      )}
    </div>
  );
}
