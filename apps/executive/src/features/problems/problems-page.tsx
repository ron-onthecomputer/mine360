import { problemMessage, useProblemReports, useSections } from "@mine360/api-client";
import { formatHarare, PROBLEM_KIND_LABELS } from "@mine360/domain";
import type { ProblemReport } from "@mine360/schemas";
import { AttentionRow, Badge, ProblemLossDetails, EmptyState, ErrorState, NativeSelect, NativeSelectOption, PageHeader, Skeleton, Label } from "@mine360/ui";
import { CircleCheckIcon, ShieldCheckIcon } from "lucide-react";
import { useId, useState } from "react";

function ProblemRow({ report, section }: { report: ProblemReport; section: string }) {
  const open = report.status === "open";
  const detail = [
    `${section}${report.equipment_code ? ` · ${report.equipment_code}` : ""} · reported by ${report.reported_by_name}`,
    report.acknowledged_by_name ? `Seen by ${report.acknowledged_by_name}` : open ? "Nobody has said they saw it yet" : null,
    report.resolved_by_name ? `Resolved by ${report.resolved_by_name}${report.resolution_note ? `: ${report.resolution_note}` : ""}` : null,
  ]
    .filter(Boolean)
    .join(" — ");
  return (
    <li>
      <AttentionRow
        severity={open ? (report.kind === "safety_stop" ? "critical" : "warning") : "info"}
        time={formatHarare(report.occurred_at)}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {PROBLEM_KIND_LABELS[report.kind]}: {report.description}
            {open ? (
              <Badge variant="outline">Open</Badge>
            ) : (
              <Badge variant="outline" className="gap-1">
                <CircleCheckIcon aria-hidden="true" />
                Resolved
              </Badge>
            )}
          </span>
        }
        detail={detail}
      />
      <div className="px-4 pb-3">
        <ProblemLossDetails report={report} />
      </div>
    </li>
  );
}

/** ADD-54, ADD-83: where performance is lost — problems by section, open first. Read only: Site managers act on them in Management. */
export function ProblemsPage() {
  const reports = useProblemReports({ limit: 200 });
  const sections = useSections();
  const [section, setSection] = useState("all");
  const selectId = useId();
  const nameOf = (id: string | null | undefined) => (id ? (sections.data?.items.find((s) => s.id === id)?.name ?? id) : "Site-wide");
  const items = (reports.data?.items ?? [])
    .filter((r) => section === "all" || (r.section_id ?? "site") === section)
    .sort((a, b) => (a.status === b.status ? b.occurred_at.localeCompare(a.occurred_at) : a.status === "open" ? -1 : 1));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Where performance is lost"
        description="Breakdowns, unsafe conditions and safety stops reported on site, open ones first, with who saw and who resolved each. Site managers resolve them in Management."
      />
      <p className="text-sm text-muted-foreground">
        Each problem shows its duration once resolved, and the cause, what it affected, who owns the fix and when it should be resolved as the Site manager recorded them. Nothing here is guessed; production
        or cost impact is not estimated.
      </p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={selectId}>Section</Label>
        <NativeSelect id={selectId} value={section} onChange={(e) => setSection(e.target.value)} className="w-60">
          <NativeSelectOption value="all">All sections</NativeSelectOption>
          {(sections.data?.items ?? []).map((s) => (
            <NativeSelectOption key={s.id} value={s.id}>
              {s.name}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value="site">Site-wide</NativeSelectOption>
        </NativeSelect>
      </div>
      {reports.isPending ? (
        <Skeleton className="h-60 w-full" aria-label="Loading the problem reports" />
      ) : reports.isError ? (
        <ErrorState message={problemMessage(reports.error).detail} onRetry={() => void reports.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={ShieldCheckIcon} title="No problem reported" />
      ) : (
        <ul aria-label="Problem reports" className="flex flex-col gap-2">
          {items.map((r) => (
            <ProblemRow key={r.id} report={r} section={nameOf(r.section_id)} />
          ))}
        </ul>
      )}
    </div>
  );
}
