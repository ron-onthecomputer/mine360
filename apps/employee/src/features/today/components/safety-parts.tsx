import { problemMessage, useAcknowledgeSafetyRulesMutation, useIdempotentSubmit, useProblemReports, useSafetyRules } from "@mine360/api-client";
import { formatHarare, PROBLEM_KIND_LABELS } from "@mine360/domain";
import { cn, NeedsConnectionButton, noteClass, panelClass, SaveStateIndicator, Skeleton, toast } from "@mine360/ui";
import { CircleCheckIcon, EyeIcon, SendIcon, ShieldCheckIcon } from "lucide-react";

/**
 * The site's safety rules (ADD-12). Each new version is confirmed once; confirming needs the
 * server (INV-23) and never blocks clocking in (SCP-12).
 */
export function SafetyRulesCard() {
  const rules = useSafetyRules();
  const mutation = useAcknowledgeSafetyRulesMutation();
  const submit = useIdempotentSubmit();
  if (rules.isPending) return <Skeleton className="h-32 w-full" aria-label="Loading the safety rules" />;
  if (rules.error || rules.data.rules.length === 0) return null;
  const data = rules.data;
  const confirmed = data.acknowledged_version === data.version;
  const confirm = () =>
    void submit
      .run({ version: data.version }, (idempotencyKey) => mutation.mutateAsync({ body: { version: data.version }, idempotencyKey }))
      .then(() => toast.success("Thank you. Stay safe."))
      .catch((error: unknown) => toast.error(problemMessage(error).detail || "Not saved"));
  return (
    <section aria-labelledby="safety-rules-title" className={cn(panelClass("card", "flex flex-col gap-3"), !confirmed && cn(noteClass("warning")))}>
      <h2 id="safety-rules-title" className="flex items-center gap-2 text-base font-medium">
        <ShieldCheckIcon aria-hidden="true" className="size-5" />
        Site safety rules
      </h2>
      <ol className="list-decimal space-y-1 pl-5">
        {data.rules.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ol>
      {confirmed ? (
        <p className="flex items-center gap-2 text-sm">
          <CircleCheckIcon aria-hidden="true" className="size-4" />
          You confirmed these rules{data.acknowledged_at ? ` on ${formatHarare(data.acknowledged_at, "datetime")}` : ""}.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <NeedsConnectionButton size="lg" onClick={confirm} disabled={mutation.isPending}>
            I have read these rules and will follow them
          </NeedsConnectionButton>
          <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
        </div>
      )}
    </section>
  );
}

/** What happened to my reports (ADD-14): sent, seen by whom, resolved and how. */
export function MyReportsCard() {
  const reports = useProblemReports({ limit: 5 }, { refetchInterval: 60_000 });
  const items = reports.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="my-reports-title" className={panelClass("card", "flex flex-col gap-3")}>
      <h2 id="my-reports-title" className="text-base font-medium">
        My reports
      </h2>
      <ul className="flex flex-col gap-3">
        {items.map((p) => (
          <li key={p.id} className="flex flex-col gap-1">
            <span className="font-semibold">
              {PROBLEM_KIND_LABELS[p.kind]} · {formatHarare(p.occurred_at)}
            </span>
            <span className="text-sm">{p.description}</span>
            <span className="flex items-center gap-1 text-sm">
              {p.status === "resolved" ? (
                <>
                  <CircleCheckIcon aria-hidden="true" className="size-4" />
                  Resolved by {p.resolved_by_name}
                  {p.resolution_note ? `: ${p.resolution_note}` : ""}
                </>
              ) : p.acknowledged_by_name ? (
                <>
                  <EyeIcon aria-hidden="true" className="size-4" />
                  Seen by {p.acknowledged_by_name}
                  {p.acknowledged_at ? ` at ${formatHarare(p.acknowledged_at, "time")}` : ""}
                </>
              ) : (
                <>
                  <SendIcon aria-hidden="true" className="size-4" />
                  Received, not seen yet
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
