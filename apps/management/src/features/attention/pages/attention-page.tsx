import { problemMessage, useDashboard, useEquipmentList, useSections } from "@mine360/api-client";
import { RequirePermission, usePermission } from "@mine360/auth";
import { formatHarare, harareToday } from "@mine360/domain";
import type { AttentionItem } from "@mine360/schemas";
import {
  AttentionRow,
  buttonVariants,
  cn,
  DataTable,
  dataTableColumns,
  EmptyState,
  ErrorState,
  Input,
  Label,
  NativeSelect,
  NativeSelectOption,
  PageHeader,
  SeverityBadge,
  Skeleton,
} from "@mine360/ui";
import { CircleAlertIcon, SearchIcon, ShieldCheckIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react";
import { useId, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router";
import { managementLink } from "../../shared/lib/links";
import { AckButton } from "../components/ack-button";
import { ATTENTION_CATEGORIES, attentionCategory, attentionSubject, type AttentionCategory } from "../lib/categories";

interface Row extends AttentionItem {
  category: AttentionCategory;
  subject: string;
}

type Priority = AttentionItem["severity"];

const col = dataTableColumns<Row>();
const CATEGORY_KEYS = Object.keys(ATTENTION_CATEGORIES) as AttentionCategory[];

const PHONE = "(max-width: 767px)";

/** Phones get a card list instead of the table, so Review and Acknowledge stay in view. */
function usePhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia?.(PHONE);
      media?.addEventListener("change", onChange);
      return () => media?.removeEventListener("change", onChange);
    },
    () => window.matchMedia?.(PHONE).matches === true,
    () => false,
  );
}

function Actions({ item }: { item: AttentionItem }) {
  const to = managementLink(item.link);
  return (
    <div className="flex flex-nowrap items-center gap-2">
      {to ? (
        <Link to={to} className={buttonVariants({ size: "sm" })} aria-label={`Review: ${item.title}`}>
          Review
        </Link>
      ) : null}
      {item.notification_id ? (
        <RequirePermission perm="overview.view">
          <AckButton notificationId={item.notification_id} title={item.title} />
        </RequirePermission>
      ) : null}
    </div>
  );
}

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </NativeSelect>
    </div>
  );
}

/** A count that also filters the table: pressed shows only that priority. Icon and word, never colour alone. */
function PriorityCount({ icon: Icon, count, label, pressed, tone, onClick }: { icon: LucideIcon; count: number; label: string; pressed: boolean; tone: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 items-center gap-2.5 border bg-card px-4 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
        pressed && "border-foreground ring-1 ring-foreground",
      )}
    >
      <Icon aria-hidden="true" className={cn("size-5 shrink-0", tone)} />
      <span className="text-2xl font-semibold tabular-nums">{count}</span>
      <span>{label}</span>
    </button>
  );
}

/**
 * The Attention Centre: every open critical problem and warning for today in one table, the most
 * serious first (SCP-01), each opening its evidence (SCP-02) and, when it came from a notification,
 * acknowledged through the server (INV-23). The list is the dashboard's own attention list, so it
 * always agrees with the Overview strip.
 */
export function AttentionPage() {
  const canSeeEquipment = usePermission("equipment.view");
  const dashboard = useDashboard({ date: harareToday(), forecast_hours: 4 }, { refetchInterval: 60_000, placeholderData: (previous) => previous });
  const equipment = useEquipmentList({ limit: 200 }, { enabled: canSeeEquipment });
  const sections = useSections();
  const [priority, setPriority] = useState<Priority | "">("");
  const [category, setCategory] = useState<AttentionCategory | "">("");
  const [search, setSearch] = useState("");
  const searchId = useId();
  const phone = usePhone();

  const all = useMemo<Row[]>(() => {
    const machines = equipment.data?.items ?? [];
    const areas = sections.data?.items ?? [];
    return (dashboard.data?.attention ?? []).map((item) => ({ ...item, category: attentionCategory(item.kind), subject: attentionSubject(item, machines, areas) }));
  }, [dashboard.data, equipment.data, sections.data]);
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return all.filter(
      (r) =>
        (!priority || r.severity === priority) &&
        (!category || r.category === category) &&
        (!needle || `${r.title} ${r.detail} ${r.subject} ${ATTENTION_CATEGORIES[r.category]}`.toLowerCase().includes(needle)),
    );
  }, [all, priority, category, search]);
  const critical = all.filter((r) => r.severity === "critical").length;
  const present = new Set(all.map((r) => r.category));

  const columns = [
    col.accessor("severity", {
      header: "Priority",
      cell: (c) => <SeverityBadge severity={c.getValue()} />,
    }),
    col.accessor((r) => `${r.title} ${r.detail}`, {
      id: "issue",
      header: "Issue",
      cell: (c) => (
        <div className="flex min-w-56 max-w-md flex-col gap-0.5 whitespace-normal">
          <span className="font-semibold">{c.row.original.title}</span>
          {c.row.original.detail ? <span className="text-sm text-muted-foreground">{c.row.original.detail}</span> : null}
        </div>
      ),
    }),
    col.accessor("subject", { header: "Equipment / area", cell: (c) => <span className="whitespace-normal">{c.getValue()}</span> }),
    col.accessor((r) => ATTENTION_CATEGORIES[r.category], { id: "category", header: "Category" }),
    col.accessor("occurred_at", {
      header: "Reported",
      cell: (c) => (
        <time dateTime={c.getValue()} className="tabular-nums">
          {formatHarare(c.getValue())}
        </time>
      ),
    }),
    col.display({
      id: "action",
      header: "Action",
      cell: (c) => <Actions item={c.row.original} />,
    }),
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Attention Centre" description="The issues that need your decision today: critical first, then warnings, newest first." className="pb-2" />

      {dashboard.error && !dashboard.data ? (
        <ErrorState title={problemMessage(dashboard.error).title} message={problemMessage(dashboard.error).detail} onRetry={() => void dashboard.refetch()} />
      ) : (
        <>
          <div className="flex flex-wrap gap-3" role="group" aria-label="Open problems by priority">
            <PriorityCount
              icon={CircleAlertIcon}
              tone="text-destructive"
              count={critical}
              label="Critical"
              pressed={priority === "critical"}
              onClick={() => setPriority((p) => (p === "critical" ? "" : "critical"))}
            />
            <PriorityCount
              icon={TriangleAlertIcon}
              tone="text-warning"
              count={all.length - critical}
              label={all.length - critical === 1 ? "Warning" : "Warnings"}
              pressed={priority === "warning"}
              onClick={() => setPriority((p) => (p === "warning" ? "" : "warning"))}
            />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-56 flex-1 flex-col gap-1">
              <Label htmlFor={searchId}>Search problems</Label>
              <div className="relative">
                <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input id={searchId} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Machine, area or problem" className="pl-8" />
              </div>
            </div>
            <FilterSelect label="Priority" value={priority} onChange={(v) => setPriority(v as Priority | "")}>
              <NativeSelectOption value="">All priorities</NativeSelectOption>
              <NativeSelectOption value="critical">Critical</NativeSelectOption>
              <NativeSelectOption value="warning">Warning</NativeSelectOption>
            </FilterSelect>
            <FilterSelect label="Category" value={category} onChange={(v) => setCategory(v as AttentionCategory | "")}>
              <NativeSelectOption value="">All categories</NativeSelectOption>
              {CATEGORY_KEYS.filter((k) => present.has(k) || k === category).map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {ATTENTION_CATEGORIES[k]}
                </NativeSelectOption>
              ))}
            </FilterSelect>
          </div>

          {!phone ? (
            <DataTable
              caption="Problems that need attention"
              columns={columns}
              data={rows}
              getRowId={(r) => r.id}
              isLoading={dashboard.isPending}
              searchable={false}
              emptyTitle={all.length === 0 ? "No open problems" : "No problems match these filters"}
              emptyDescription={all.length === 0 ? "Critical problems and warnings appear here as soon as the server raises them." : undefined}
            />
          ) : dashboard.isPending ? (
            <div className="flex flex-col gap-2" role="status" aria-label="Loading problems">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} shape="card" className="h-28 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={ShieldCheckIcon}
              title={all.length === 0 ? "No open problems" : "No problems match these filters"}
              description={all.length === 0 ? "Critical problems and warnings appear here as soon as the server raises them." : undefined}
            />
          ) : (
            <ul aria-label="Problems that need attention" className="flex flex-col gap-2">
              {rows.map((r) => (
                <AttentionRow
                  key={r.id}
                  severity={r.severity}
                  time={<time dateTime={r.occurred_at}>{formatHarare(r.occurred_at)}</time>}
                  title={r.title}
                  detail={
                    <>
                      {r.detail ? <span className="block">{r.detail}</span> : null}
                      <span className="mt-1 block font-medium">
                        {r.subject} · {ATTENTION_CATEGORIES[r.category]}
                      </span>
                    </>
                  }
                  actions={<Actions item={r} />}
                />
              ))}
            </ul>
          )}
          {dashboard.data ? (
            <p className="text-sm text-muted-foreground">
              Showing {rows.length} of {all.length} open {all.length === 1 ? "problem" : "problems"} for today. Acknowledged alerts leave the list; the evidence
              stays on its page.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
