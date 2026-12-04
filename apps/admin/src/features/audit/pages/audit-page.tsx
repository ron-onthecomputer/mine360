import { useAuditEntries } from "@mine360/api-client";
import { ROLE_LABELS } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import type { AuditEntry } from "@mine360/schemas";
import { DataTable, dataTableColumns, PageHeader } from "@mine360/ui";

const col = dataTableColumns<AuditEntry>();

const columns = [
  col.accessor("occurred_at", {
    header: "When",
    cell: (c) => <time dateTime={c.getValue()}>{formatHarare(c.getValue(), "datetime")}</time>,
  }),
  col.accessor((e) => `${e.actor_name} ${e.actor_role ? ROLE_LABELS[e.actor_role] : "System"}`, {
    id: "actor",
    header: "Who",
    cell: (c) => (
      <span className="flex flex-col">
        <span className="font-semibold">{c.row.original.actor_name}</span>
        <span className="text-xs text-muted-foreground">{c.row.original.actor_role ? ROLE_LABELS[c.row.original.actor_role] : "System"}</span>
      </span>
    ),
  }),
  col.accessor("action", { header: "Action", cell: (c) => <span className="font-mono">{c.getValue()}</span> }),
  col.accessor((e) => `${e.target_type} ${e.target_id}`, {
    id: "record",
    header: "Record",
    cell: (c) => (
      <span className="flex flex-col">
        <span>{c.row.original.target_type.replace(/_/g, " ")}</span>
        <span className="font-mono text-xs text-muted-foreground">{c.row.original.target_id}</span>
      </span>
    ),
  }),
  col.accessor("summary", { header: "What happened" }),
];

/** Who did what, and when, across the platform. Newest first; searchable. */
export function AuditPage() {
  const audit = useAuditEntries({ limit: 200 });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Audit" description="Who changed what, and when. Entries are never edited or deleted." />
      <DataTable
        caption="Audit log"
        columns={columns}
        data={audit.data?.items ?? []}
        getRowId={(e) => e.id}
        isLoading={audit.isPending}
        error={audit.error ? audit.error.detail || audit.error.title : null}
        onRetry={() => void audit.refetch()}
        searchLabel="Search the audit log"
        emptyTitle="No audit entries yet"
      />
      {audit.data?.next_cursor ? (
        <p className="text-sm text-muted-foreground">
          Showing the newest {audit.data.items.length} entries (limit {audit.data.limit_applied}).
        </p>
      ) : null}
    </div>
  );
}
