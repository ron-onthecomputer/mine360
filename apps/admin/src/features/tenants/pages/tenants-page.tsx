import { usePlatformUsers, useTenants } from "@mine360/api-client";
import { ROLE_LABELS } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import type { PlatformUser, Tenant } from "@mine360/schemas";
import { Badge, DataTable, dataTableColumns, ErrorState, Label, NativeSelect, NativeSelectOption, PageHeader, panelClass, Skeleton } from "@mine360/ui";
import { Building2Icon, CircleCheckIcon, CirclePauseIcon, FlaskConicalIcon, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";

const STATUS: Record<Tenant["status"], { label: string; icon: LucideIcon; variant: "success" | "info" | "destructive" }> = {
  active: { label: "Active", icon: CircleCheckIcon, variant: "success" },
  trial: { label: "Trial", icon: FlaskConicalIcon, variant: "info" },
  suspended: { label: "Suspended", icon: CirclePauseIcon, variant: "destructive" },
};

function TenantCard({ tenant }: { tenant: Tenant }) {
  const { label, icon: Icon, variant } = STATUS[tenant.status];
  return (
    <section aria-label={tenant.name} className={panelClass("card", "flex flex-col gap-2")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-medium">
          <Building2Icon aria-hidden="true" className="size-4" />
          {tenant.name}
        </h3>
        <Badge variant={variant}>
          <Icon aria-hidden="true" />
          <span>{label}</span>
        </Badge>
      </div>
      <dl className="grid grid-cols-label gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Sites</dt>
        <dd>{tenant.sites.map((s) => s.name).join(", ") || "None yet"}</dd>
        <dt className="text-muted-foreground">Users</dt>
        <dd className="tabular">{tenant.user_count}</dd>
        <dt className="text-muted-foreground">Joined</dt>
        <dd>{formatHarare(tenant.created_at, "date")}</dd>
      </dl>
    </section>
  );
}

const col = dataTableColumns<PlatformUser>();

/** Tenants and their users. Read-only in the MVP: changes go through the platform team's runbook. */
export function TenantsPage() {
  const tenants = useTenants({ limit: 200 });
  const [tenantId, setTenantId] = useState("");
  const users = usePlatformUsers({ limit: 200, ...(tenantId ? { tenant_id: tenantId } : {}) });
  const filterId = useId();
  const tenantItems = tenants.data?.items ?? [];
  const tenantName = new Map(tenantItems.map((t) => [t.id, t.name]));

  const columns = [
    col.accessor("name", { header: "Name", cell: (c) => <span className="font-semibold">{c.getValue()}</span> }),
    col.accessor((u) => ROLE_LABELS[u.role], { id: "role", header: "Role" }),
    col.accessor((u) => tenantName.get(u.tenant_id) ?? u.tenant_id, { id: "tenant", header: "Tenant" }),
    col.accessor("status", { header: "Status", cell: (c) => (c.getValue() === "active" ? "Active" : "Disabled") }),
    col.accessor((u) => u.last_sign_in_at ?? "", {
      id: "last_sign_in",
      header: "Last sign-in",
      cell: (c) => {
        const iso = c.row.original.last_sign_in_at;
        return iso ? <time dateTime={iso}>{formatHarare(iso)}</time> : <span className="text-muted-foreground">Never signed in</span>;
      },
    }),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Tenants & users" description="Mines using Mine360 and their users. Read-only in this version." />
      <section aria-labelledby="tenants-title" className="flex flex-col gap-3">
        <h2 id="tenants-title" className="text-lg font-medium">
          Tenants
        </h2>
        {tenants.isPending ? (
          <Skeleton className="h-32" />
        ) : tenants.error ? (
          <ErrorState message={tenants.error.detail || tenants.error.title} onRetry={() => void tenants.refetch()} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {tenantItems.map((t) => (
              <TenantCard key={t.id} tenant={t} />
            ))}
          </div>
        )}
      </section>
      <section aria-labelledby="users-title" className="flex flex-col gap-3">
        <h2 id="users-title" className="text-lg font-medium">
          Users
        </h2>
        <DataTable
          caption="Users"
          columns={columns}
          data={users.data?.items ?? []}
          getRowId={(u) => u.id}
          isLoading={users.isPending}
          error={users.error ? users.error.detail || users.error.title : null}
          onRetry={() => void users.refetch()}
          searchLabel="Search users"
          emptyTitle="No users"
          toolbar={
            <div className="flex flex-col gap-1">
              <Label htmlFor={filterId}>Tenant</Label>
              <NativeSelect id={filterId} value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
                <NativeSelectOption value="">All tenants</NativeSelectOption>
                {tenantItems.map((t) => (
                  <NativeSelectOption key={t.id} value={t.id}>
                    {t.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          }
        />
      </section>
    </div>
  );
}
