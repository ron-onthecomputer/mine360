import { formatHarare, formatMoney } from "@mine360/domain";
import type { CashEvent, CashRequest } from "@mine360/schemas";
import { CircleAlertIcon, CircleCheckIcon, CircleDashedIcon, LinkIcon, UsersIcon } from "lucide-react";
import { panelClass } from "../lib/surfaces";

/**
 * ADD-60…62a: who must approve the request, how far it has got ("1 of 2 approvals"), who approved and
 * when, which requests it is counted with (48 hours), and why it cannot be approved yet. Icon and
 * words, never colour alone.
 */
export function CashApprovalPanel({ request, viewerId }: { request: CashRequest; viewerId?: string }) {
  const a = request.approval;
  if (!a) return null;
  if (a.required === 0) {
    return (
      <p className="flex items-center gap-2 text-sm">
        <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0" />
        Within an approved budget line: the System approved it; no executive needed.
      </p>
    );
  }
  const given = a.approvals;
  const total = a.combined_total_usd ?? a.total_usd;
  const why =
    a.required === 2
      ? `Two different executives: ${total ? formatMoney(total) : "the total"} is above ${formatMoney(a.limit_usd)}${a.combined_with.length > 0 ? " with the requests counted with it" : ""}.`
      : `One executive: up to ${formatMoney(a.limit_usd)}${total ? ` (${formatMoney(total)})` : ""}.`;
  const done = request.state !== "requested" && request.state !== "rejected";
  const mine = viewerId ? given.find((g) => g.by_id === viewerId) : undefined;

  return (
    <section aria-label="Approval" className={panelClass("well", "flex flex-col gap-2 p-3 text-sm")}>
      <p className="flex flex-wrap items-center gap-2">
        <UsersIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="font-semibold">
          {a.reason === "unplanned" ? "Not in the approved budget." : "Beyond the approved budget."} {why}
        </span>
      </p>
      <p className="font-semibold" data-testid="approval-progress">
        {given.length} of {a.required} {a.required === 1 ? "approval" : "approvals"}
        {done && given.length >= a.required ? " · approved" : ""}
        {request.version && request.version > 1 ? ` · version ${request.version}` : ""}
      </p>
      {given.length > 0 ? (
        <ol aria-label="Approvals" className="flex flex-col gap-1">
          {given.map((g, i) => (
            <li key={`${g.by_id}-${g.at}`} className="flex items-center gap-2">
              <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0" />
              {i === 0 ? "First" : "Second"} approval: {g.by_name}, {formatHarare(g.at)}
            </li>
          ))}
          {a.required > given.length && request.state === "requested" ? (
            <li className="flex items-center gap-2 text-muted-foreground">
              <CircleDashedIcon aria-hidden="true" className="size-4 shrink-0" />
              {mine ? "Waiting for a different executive (you gave your approval)" : "Waiting for a different executive"}
            </li>
          ) : null}
        </ol>
      ) : null}
      {a.blocked_reason ? (
        <p className="flex items-start gap-2 font-semibold">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Cannot be approved yet: {a.blocked_reason}
        </p>
      ) : null}
      {a.rate ? (
        <p className="text-muted-foreground">
          In USD at {a.rate.zwg_per_usd} ZWG per USD ({a.rate.date}, {a.rate.source}).
        </p>
      ) : null}
      {a.combined_with.length > 0 ? (
        <div>
          <p className="flex items-center gap-2 font-semibold">
            <LinkIcon aria-hidden="true" className="size-4 shrink-0" />
            Counted as one purchase with (same requester, supplier and category within 48 hours):
          </p>
          <ul className="list-disc pl-6">
            {a.combined_with.map((c) => (
              <li key={c.id}>
                {c.purpose}: {formatMoney(c.amount)}, {formatHarare(c.requested_at)}
              </li>
            ))}
          </ul>
          {a.combined_total_usd ? <p>Together: {formatMoney(a.combined_total_usd)}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

const EVENT_LABELS: Record<string, string> = {
  requested: "Requested",
  approval_given: "Approval given (more needed)",
  approved: "Approved",
  rejected: "Rejected",
  revised: "Changed",
  released: "Released",
  receipt_submitted: "Receipt submitted",
  receipt_verified: "Receipt verified",
  receipt_rejected: "Receipt rejected",
  balance_returned: "Balance returned",
  shortfall_acknowledged: "Shortfall acknowledged",
  returned: "Balance returned",
};

function HistoryRow({ e }: { e: CashEvent }) {
  return (
    <li className="flex flex-col gap-0.5">
      <span>
        <span className="tabular-nums">{formatHarare(e.occurred_at)}</span> · {EVENT_LABELS[e.kind] ?? e.kind}
        {e.amount ? ` ${formatMoney(e.amount)}` : ""} · {e.actor_name}
        {e.version ? ` · version ${e.version}` : ""}
        {e.note ? ` — "${e.note}"` : ""}
      </span>
      {e.changes && e.changes.length > 0 ? (
        <ul className="pl-4 text-muted-foreground">
          {e.changes.map((c) => (
            <li key={c.field}>
              {c.field}: {c.old ?? "none"} → {c.new ?? "none"}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * ADD-67: the request's Activity History, read only: who acted, what, when, the version it applies
 * to, and for a change the old and new values. Nobody can edit it (INV-17: append-only events).
 */
export function CashActivityHistory({ request }: { request: CashRequest }) {
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Activity history ({request.events.length})</summary>
      <ol aria-label="Activity history" className="flex flex-col gap-1 text-sm">
        {request.events.map((e) => (
          <HistoryRow key={e.id} e={e} />
        ))}
      </ol>
    </details>
  );
}
