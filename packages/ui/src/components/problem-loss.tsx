import { formatDuration, formatHarare } from "@mine360/domain";
import type { ProblemReport } from "@mine360/schemas";

/** ADD-77: what a breakdown or stoppage cost in time, its recorded cause, owner and fix. Never guessed. */
export function ProblemLossDetails({ report }: { report: ProblemReport }) {
  const loss = report.loss;
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]" aria-label="Loss">
      <dt className="text-muted-foreground">Duration</dt>
      <dd>{report.duration_min !== null && report.duration_min !== undefined ? formatDuration(report.duration_min * 60) : "Still open"}</dd>
      {loss ? (
        <>
          <dt className="text-muted-foreground">Cause</dt>
          <dd>{loss.cause}</dd>
          <dt className="text-muted-foreground">Affected</dt>
          <dd>{loss.affected}</dd>
          <dt className="text-muted-foreground">Responsible</dt>
          <dd>{loss.owner.name}</dd>
          <dt className="text-muted-foreground">Corrective action</dt>
          <dd>{loss.corrective_action}</dd>
          <dt className="text-muted-foreground">Expected resolution</dt>
          <dd>{formatHarare(loss.expected_resolution_at)}</dd>
          <dt className="text-muted-foreground">Recorded</dt>
          <dd>
            {loss.recorded_by_name}, {formatHarare(loss.recorded_at)}
          </dd>
        </>
      ) : (
        <>
          <dt className="text-muted-foreground">Cause and owner</dt>
          <dd className="font-semibold">Not recorded yet</dd>
        </>
      )}
    </dl>
  );
}
