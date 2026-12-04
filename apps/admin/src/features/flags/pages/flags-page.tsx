import { useFeatureFlags, useTenants } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import type { FeatureFlag } from "@mine360/schemas";
import { Badge, DataTable, dataTableColumns, PageHeader, RoadmapBadge } from "@mine360/ui";
import { ToggleLeftIcon, ToggleRightIcon } from "lucide-react";

/** Flags for features that are not built yet: shown with a Roadmap badge (INV-25). */
const ROADMAP_FLAGS = new Set(["cv_scoop_count_model", "sms_alerts", "whatsapp_alerts", "push_notifications"]);

const col = dataTableColumns<FeatureFlag>();

/** Feature flags per scope. Read-only in the MVP. */
export function FlagsPage() {
  const flags = useFeatureFlags({ limit: 200 });
  const tenants = useTenants({ limit: 200 });
  const tenantName = new Map((tenants.data?.items ?? []).map((t) => [t.id, t.name]));

  const columns = [
    col.accessor("name", {
      header: "Feature",
      cell: (c) => (
        <span className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 font-semibold">
            {c.getValue()}
            {ROADMAP_FLAGS.has(c.row.original.key) ? <RoadmapBadge /> : null}
          </span>
          <span className="font-mono text-xs text-muted-foreground">{c.row.original.key}</span>
        </span>
      ),
    }),
    col.accessor("description", { header: "What it does" }),
    col.accessor((f) => (f.tenant_id ? (tenantName.get(f.tenant_id) ?? f.tenant_id) : "All tenants"), { id: "scope", header: "Applies to" }),
    col.accessor((f) => (f.enabled ? "On" : "Off"), {
      id: "state",
      header: "State",
      cell: (c) =>
        c.row.original.enabled ? (
          <Badge variant="success">
            <ToggleRightIcon aria-hidden="true" />
            <span>On</span>
          </Badge>
        ) : (
          <Badge variant="outline">
            <ToggleLeftIcon aria-hidden="true" />
            <span>Off</span>
          </Badge>
        ),
    }),
    col.accessor("updated_at", {
      header: "Last changed",
      cell: (c) => (
        <span className="flex flex-col">
          <time dateTime={c.getValue()}>{formatHarare(c.getValue(), "datetime")}</time>
          <span className="text-xs text-muted-foreground">by {c.row.original.updated_by_name}</span>
        </span>
      ),
    }),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Feature flags" description="Features switched on for all tenants or one tenant. Read-only in this version." />
      <DataTable
        caption="Feature flags"
        columns={columns}
        data={flags.data?.items ?? []}
        getRowId={(f) => f.key}
        isLoading={flags.isPending}
        error={flags.error ? flags.error.detail || flags.error.title : null}
        onRetry={() => void flags.refetch()}
        searchLabel="Search flags"
        emptyTitle="No feature flags"
      />
    </div>
  );
}
