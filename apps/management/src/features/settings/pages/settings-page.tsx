import { SafetyRulesSection } from "../components/safety-rules-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useIdempotentSubmit,
  useSiteSettings,
  useUpdateOperatingRulesMutation,
  useUpdateRolePermissionsMutation,
} from "@mine360/api-client";
import { formatHarare, PERMISSION_LABELS, ROLE_LABELS } from "@mine360/domain";
import {
  OperatingRulesForm,
  RolePermissionsForm,
  type OperatingRulesFormValues,
  type Permission,
  type RolePermissions,
  type SiteSettings,
} from "@mine360/schemas";
import {
  Checkbox,
  ErrorState,
  fieldAria,
  FormRow,
  Input,
  Label,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  toast,
  YesNoField,
} from "@mine360/ui";
import { ChevronDown, LockIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useForm, type FieldPath } from "react-hook-form";

const RULE_FIELDS: FieldPath<OperatingRulesForm>[] = [
  "default_departure_alert_after_min",
  "default_low_fuel_warning_margin_l",
  "pause_delay_after_min",
  "slow_cycle_threshold_pct",
  "pm_may_record_fuel_issue",
  "baseline_t_per_l",
];

function RulesForm({ settings }: { settings: SiteSettings }) {
  const form = useForm<OperatingRulesForm, unknown, OperatingRulesFormValues>({
    resolver: zodResolver(OperatingRulesForm),
    defaultValues: { ...settings.operating_rules, baseline_t_per_l: settings.operating_rules.baseline_t_per_l ?? null },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useUpdateOperatingRulesMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const n = (name: keyof OperatingRulesForm) =>
    form.register(name, { valueAsNumber: true });

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { ...v, version: settings.version };
    try {
      await submit.run(body, (idempotencyKey) =>
        mutation.mutateAsync({ body, idempotencyKey }),
      );
      toast.success("Operating rules saved");
    } catch (error) {
      setMessage(
        applyServerErrors(error, form.setError, { fields: RULE_FIELDS })
          .message,
      );
    }
  });

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      aria-label="Operating rules"
      className={panelClass("card", "flex max-w-3xl flex-col gap-4")}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow
          id="rule-departure"
          label="Default departure alert after release (min)"
          error={errors.default_departure_alert_after_min?.message}
          hint="Site managers can change it per release."
        >
          <Input
            type="number"
            min={0}
            {...fieldAria(
              "rule-departure",
              errors.default_departure_alert_after_min?.message,
              true,
            )}
            {...n("default_departure_alert_after_min")}
          />
        </FormRow>
        <FormRow
          id="rule-margin"
          label="Default low-fuel warning margin (L)"
          error={errors.default_low_fuel_warning_margin_l?.message}
        >
          <Input
            type="number"
            min={0}
            step="any"
            {...fieldAria(
              "rule-margin",
              errors.default_low_fuel_warning_margin_l?.message,
            )}
            {...n("default_low_fuel_warning_margin_l")}
          />
        </FormRow>
        <FormRow
          id="rule-pause"
          label="A pause longer than this counts as a delay (min)"
          error={errors.pause_delay_after_min?.message}
        >
          <Input
            type="number"
            min={5}
            {...fieldAria("rule-pause", errors.pause_delay_after_min?.message)}
            {...n("pause_delay_after_min")}
          />
        </FormRow>
        <FormRow
          id="rule-slow"
          label="Slow excavator cycle: slower than normal by (%)"
          error={errors.slow_cycle_threshold_pct?.message}
        >
          <Input
            type="number"
            min={5}
            {...fieldAria(
              "rule-slow",
              errors.slow_cycle_threshold_pct?.message,
            )}
            {...n("slow_cycle_threshold_pct")}
          />
        </FormRow>
        <FormRow
          id="rule-baseline"
          label="Base tonnes per litre of fuel (t/L)"
          hint="Fills in the production plan's tonnes from its litres and flags days below it. Leave empty for none."
          error={errors.baseline_t_per_l?.message}
        >
          <Input
            type="number"
            step="any"
            min={0}
            {...fieldAria("rule-baseline", errors.baseline_t_per_l?.message)}
            {...form.register("baseline_t_per_l", { setValueAs: (v: unknown) => (v === "" || v === null || v === undefined ? null : Number(v)) })}
          />
        </FormRow>
      </div>
      <Controller
        control={form.control}
        name="pm_may_record_fuel_issue"
        render={({ field }) => (
          <YesNoField
            id="rule-pm-fuel"
            legend="May Site managers record fuel issues? (The Fuel Controller always may.)"
            value={field.value ? "yes" : "no"}
            onChange={(v) => field.onChange(v === "yes")}
            error={errors.pm_may_record_fuel_issue?.message}
          />
        )}
      />
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed"
            ? "Not saved — Retry"
            : "Save operating rules"}
        </NeedsConnectionButton>
        <SaveStateIndicator
          state={submit.state === "saved" ? "idle" : submit.state}
        />
      </div>
    </form>
  );
}

function RoleForm({
  role,
  version,
}: {
  role: RolePermissions;
  version: number;
}) {
  const form = useForm<RolePermissionsForm>({
    resolver: zodResolver(RolePermissionsForm),
    defaultValues: { permissions: role.permissions },
  });
  const mutation = useUpdateRolePermissionsMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const { isSubmitting } = form.formState;
  const locked = new Map(
    role.locked_reasons.map((l) => [l.permission, l.reason]),
  );
  const shown: Permission[] = [
    ...role.editable,
    ...role.locked_reasons.map((l) => l.permission),
  ];

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { permissions: v.permissions, version };
    try {
      await submit.run({ role: role.role, body }, (idempotencyKey) =>
        mutation.mutateAsync({ role: role.role, body, idempotencyKey }),
      );
      toast.success(`${ROLE_LABELS[role.role]}: permissions saved`);
    } catch (error) {
      setMessage(
        applyServerErrors(error, form.setError, { fields: ["permissions"] })
          .message,
      );
    }
  });

  return (
    <details className={panelClass("list", "group divide-y-0")}>
      <summary className="flex min-h-control h-12 cursor-pointer items-center justify-between gap-2 px-4 font-semibold list-none [&::-webkit-details-marker]:hidden">
        <p className="flex items-center gap-2">
          <ChevronDown
            size={22}
            className="transition-transform duration-200 group-open:rotate-180"
          />
          {ROLE_LABELS[role.role]}
        </p>
        <span className="text-sm font-normal text-muted-foreground">
          {role.permissions.length} permissions
        </span>
      </summary>
      <form
        onSubmit={onSubmit}
        noValidate
        aria-label={`Permissions: ${ROLE_LABELS[role.role]}`}
        className="flex flex-col gap-3 border-t p-4"
      >
        <Controller
          control={form.control}
          name="permissions"
          render={({ field }) => (
            <ul className="grid gap-1 sm:grid-cols-2">
              {shown.map((p) => {
                const id = `perm-${role.role}-${p}`;
                const reason = locked.get(p);
                return (
                  <li key={p} className="flex min-h-11 items-start gap-3 py-1">
                    <Checkbox
                      id={id}
                      className="mt-0.5 size-5"
                      checked={field.value.includes(p)}
                      disabled={Boolean(reason)}
                      onCheckedChange={(c) =>
                        field.onChange(
                          c === true
                            ? [...field.value, p]
                            : field.value.filter((x) => x !== p),
                        )
                      }
                    />
                    <Label
                      htmlFor={id}
                      className="flex flex-col items-start gap-0.5 font-normal"
                    >
                      <span>{PERMISSION_LABELS[p]}</span>
                      {reason ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <LockIcon aria-hidden="true" className="size-3" />
                          {reason}
                        </span>
                      ) : null}
                    </Label>
                  </li>
                );
              })}
            </ul>
          )}
        />
        {message ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {message}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <NeedsConnectionButton type="submit" disabled={isSubmitting}>
            {submit.state === "failed"
              ? "Not saved — Retry"
              : `Save ${ROLE_LABELS[role.role]} permissions`}
          </NeedsConnectionButton>
          <SaveStateIndicator
            state={submit.state === "saved" ? "idle" : submit.state}
          />
        </div>
      </form>
    </details>
  );
}

/**
 * Settings (Project Manager duty "manages permissions and operating rules"). The server enforces
 * every rule and permission (INV-20); a stale edit is refused with VERSION_CONFLICT.
 */
export function SettingsPage() {
  const settings = useSiteSettings();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Settings"
        description="Operating rules for the site and what each role may do."
      />
      {settings.isPending ? (
        <Skeleton className="h-96 w-full" aria-label="Loading settings" />
      ) : settings.error ? (
        <ErrorState
          title={problemMessage(settings.error).title}
          message={problemMessage(settings.error).detail}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <>
          {settings.data.updated_at ? (
            <p className="text-sm text-muted-foreground">
              Last changed by {settings.data.updated_by_name ?? "—"} on{" "}
              {formatHarare(settings.data.updated_at, "datetime")}
            </p>
          ) : null}
          <section
            aria-labelledby="rules-title"
            className="flex flex-col gap-3"
          >
            <h2 id="rules-title" className="text-lg font-medium">
              Operating rules
            </h2>
            <RulesForm
              key={`rules-${settings.data.version}`}
              settings={settings.data}
            />
          </section>
          <section
            aria-labelledby="safety-title"
            className="flex flex-col gap-3"
          >
            <h2 id="safety-title" className="text-lg font-medium">
              Safety rules
            </h2>
            <SafetyRulesSection />
          </section>
          <section
            aria-labelledby="permissions-title"
            className="flex flex-col gap-3"
          >
            <h2 id="permissions-title" className="text-lg font-medium">
              Permissions
            </h2>
            <p className="max-w-prose text-sm text-muted-foreground">
              Changes apply the next time each person's app checks in. Some
              permissions are fixed by the client's rules and cannot be changed
              here.
            </p>
            <div className="flex flex-col gap-2">
              {settings.data.roles.map((r) => (
                <RoleForm
                  key={`${r.role}-${settings.data.version}`}
                  role={r}
                  version={settings.data.version}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
