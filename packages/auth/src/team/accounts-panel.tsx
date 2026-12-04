import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useCreateUserMutation,
  useDeleteUserMutation,
  useIdempotentSubmit,
  useSections,
  useSetUserActiveMutation,
  useSetUserPasswordMutation,
  useUpdateUserMutation,
  useUsers,
} from "@mine360/api-client";
import {
  CreateUserForm,
  ROLES,
  SetPasswordForm,
  SITE_WIDE_ROLES,
  type CreateUserRequest,
  type Role,
  type UpdateUserRequest,
  type UserAccount,
} from "@mine360/schemas";
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  initialsOf,
  Input,
  isLeader,
  Label,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  POSITION_LABELS,
  RoleBadge,
  SaveStateIndicator,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@mine360/ui";
import {
  CircleCheckIcon,
  CirclePauseIcon,
  KeyRoundIcon,
  PencilIcon,
  PlayIcon,
  SearchIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch, type FieldPath } from "react-hook-form";
import { usePermission } from "../session";

const TENANT_ROLES = ROLES.filter((r) => r !== "platform_admin");
const FIELDS: FieldPath<CreateUserForm>[] = [
  "name",
  "role",
  "job",
  "section_ids",
  "email",
  "phone",
  "password",
];
type StatusFilter = "all" | "active" | "suspended";

/* ------------------------------------------------------------------------------------------ */
/* Create / edit sheet                                                                        */
/* ------------------------------------------------------------------------------------------ */

interface EditorProps {
  /** null = a new account. */
  account: UserAccount | null;
  managesAll: boolean;
  sectionIds: string[];
  sectionName: (id: string) => string;
  onClose: () => void;
}

function defaults(
  account: UserAccount | null,
  sectionIds: string[],
): CreateUserForm {
  if (!account) {
    return {
      name: "",
      role: "employee",
      job: "",
      section_ids: sectionIds.length === 1 ? sectionIds : [],
      email: "",
      phone: "",
      password: "",
      site_wide: false,
      keeps_password: false,
    };
  }
  return {
    name: account.name,
    role: account.role,
    job: account.job ?? "",
    section_ids: account.section_ids,
    email: account.email ?? "",
    phone: account.phone ?? "",
    password: "",
    site_wide: SITE_WIDE_ROLES.includes(account.role),
    keeps_password: account.can_sign_in,
  };
}

function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-4 border-t pt-5 first:border-t-0 first:pt-0">
      <div className="flex flex-col gap-1">
        <legend className="text-sm font-semibold">{title}</legend>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children}
    </fieldset>
  );
}

function AccountEditor({
  account,
  managesAll,
  sectionIds,
  sectionName,
  onClose,
}: EditorProps) {
  const editing = account !== null;
  const form = useForm<CreateUserForm>({
    resolver: zodResolver(CreateUserForm),
    defaultValues: defaults(account, sectionIds),
  });
  const { errors, isSubmitting, isDirty } = form.formState;
  const role = useWatch({ control: form.control, name: "role" });
  const create = useCreateUserMutation();
  const update = useUpdateUserMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const siteWide = SITE_WIDE_ROLES.includes(role);
  const sectionError =
    errors.section_ids?.message ?? errors.section_ids?.root?.message;

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    try {
      if (account) {
        const body: UpdateUserRequest = {
          name: v.name,
          job: v.job,
          section_ids: siteWide ? [] : v.section_ids,
          email: v.email,
          phone: v.phone,
          // A person who could not sign in before gets their first password with the new login.
          ...(!account.can_sign_in && v.password
            ? { password: v.password }
            : {}),
          ...(managesAll && v.role !== account.role ? { role: v.role } : {}),
        };
        const saved = await submit.run(
          { id: account.id, body },
          (idempotencyKey) =>
            update.mutateAsync({ userId: account.id, body, idempotencyKey }),
        );
        toast.success(`${saved.name} saved`);
      } else {
        const body: CreateUserRequest = {
          name: v.name,
          role: v.role,
          section_ids: siteWide ? [] : v.section_ids,
          ...(v.job ? { job: v.job } : {}),
          ...(v.email ? { email: v.email } : {}),
          ...(v.phone ? { phone: v.phone } : {}),
          ...(v.password ? { password: v.password } : {}),
        };
        const saved = await submit.run(body, (idempotencyKey) =>
          create.mutateAsync({ body, idempotencyKey }),
        );
        toast.success(
          `${saved.name} added${saved.can_sign_in ? " and can sign in" : " to the crew list (no sign-in)"}`,
        );
      }
      onClose();
    } catch (error) {
      setMessage(
        applyServerErrors(error, form.setError, { fields: FIELDS }).message,
      );
    }
  });

  // Editing an account that already signs in keeps its password (changed with "Set a new password").
  const passwordOptional = editing && account.can_sign_in;

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      aria-label={editing ? `Edit ${account.name}` : "New account"}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-4">
        <FormSection title="Person">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow
              id="acc-name"
              label="Full name"
              error={errors.name?.message}
            >
              <Input
                autoComplete="off"
                {...fieldAria("acc-name", errors.name?.message, true)}
                {...form.register("name")}
              />
            </FormRow>
            <FormRow
              id="acc-job"
              label="Job (e.g. Tipper driver, Excavator operator)"
              error={errors.job?.message}
            >
              <Input
                autoComplete="off"
                {...fieldAria("acc-job", errors.job?.message)}
                {...form.register("job")}
              />
            </FormRow>
          </div>
        </FormSection>

        <FormSection
          title="Position and sections"
          description={
            managesAll
              ? undefined
              : "You add employees to your own sections. The Project Manager creates supervisors and every other position."
          }
        >
          {managesAll ? (
            <FormRow
              id="acc-role"
              label="Position"
              error={errors.role?.message}
            >
              <NativeSelect
                className="w-full"
                {...fieldAria("acc-role", errors.role?.message)}
                {...form.register("role", {
                  onChange: (e: { target: { value: string } }) =>
                    form.setValue(
                      "site_wide",
                      SITE_WIDE_ROLES.some((r) => r === e.target.value),
                    ),
                })}
              >
                {TENANT_ROLES.map((r) => (
                  <NativeSelectOption key={r} value={r}>
                    {POSITION_LABELS[r]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
          ) : (
            <div className="flex items-center gap-2 text-sm">
              <span className="font-semibold">Position:</span>
              <RoleBadge role="employee" />
            </div>
          )}
          {siteWide ? (
            <p className="text-sm text-muted-foreground">
              {POSITION_LABELS[role]} works across the whole site.
            </p>
          ) : (
            <div
              className="flex flex-col gap-2"
              role="group"
              aria-labelledby="acc-sections-label"
              aria-describedby={sectionError ? "acc-sections-error" : undefined}
            >
              <span id="acc-sections-label" className="text-sm font-semibold">
                Sections
              </span>
              <Controller
                control={form.control}
                name="section_ids"
                render={({ field }) => (
                  <div className="flex flex-wrap gap-2">
                    {sectionIds.map((id) => {
                      const checked = field.value.includes(id);
                      return (
                        <Label
                          key={id}
                          htmlFor={`acc-section-${id}`}
                          className={cn(
                            "flex min-h-11 cursor-pointer items-center gap-2 border border-input px-3",
                            checked &&
                              "border-accent-blue bg-accent-blue-soft text-accent-blue-soft-foreground",
                          )}
                        >
                          <Checkbox
                            id={`acc-section-${id}`}
                            checked={checked}
                            onCheckedChange={(on) =>
                              field.onChange(
                                on
                                  ? [...field.value, id]
                                  : field.value.filter((x) => x !== id),
                              )
                            }
                          />
                          {sectionName(id)}
                        </Label>
                      );
                    })}
                  </div>
                )}
              />
              {sectionError ? (
                <p
                  id="acc-sections-error"
                  role="alert"
                  className="text-sm font-medium text-destructive"
                >
                  {sectionError}
                </p>
              ) : null}
            </div>
          )}
        </FormSection>

        <FormSection
          title="Sign-in"
          description="Leave phone and email empty for crew who never sign in (they still appear on rosters)."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow id="acc-phone" label="Phone" error={errors.phone?.message}>
              <Input
                type="tel"
                inputMode="tel"
                autoComplete="off"
                {...fieldAria("acc-phone", errors.phone?.message)}
                {...form.register("phone")}
              />
            </FormRow>
            <FormRow id="acc-email" label="Email" error={errors.email?.message}>
              <Input
                type="email"
                inputMode="email"
                autoComplete="off"
                {...fieldAria("acc-email", errors.email?.message)}
                {...form.register("email")}
              />
            </FormRow>
          </div>
          {passwordOptional ? (
            <p className="text-sm text-muted-foreground">
              To change the password, use “Set a new password” in the account’s
              menu.
            </p>
          ) : (
            <FormRow
              id="acc-password"
              label="First password (8+ characters)"
              error={errors.password?.message}
            >
              <Input
                type="password"
                autoComplete="new-password"
                {...fieldAria("acc-password", errors.password?.message)}
                {...form.register("password")}
              />
            </FormRow>
          )}
        </FormSection>
        {message ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {message}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t px-6 py-4">
        <NeedsConnectionButton
          type="submit"
          size="lg"
          disabled={isSubmitting || (editing && !isDirty)}
        >
          {submit.state === "failed"
            ? "Not saved — Retry"
            : editing
              ? "Save changes"
              : "Create account"}
        </NeedsConnectionButton>
        <Button type="button" size="lg" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <SaveStateIndicator
          state={submit.state === "saved" ? "idle" : submit.state}
        />
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Dialogs: password, suspend, delete                                                         */
/* ------------------------------------------------------------------------------------------ */

function PasswordDialog({
  account,
  onClose,
}: {
  account: UserAccount;
  onClose: () => void;
}) {
  const form = useForm<SetPasswordForm>({
    resolver: zodResolver(SetPasswordForm),
    defaultValues: { password: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useSetUserPasswordMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    try {
      await submit.run({ id: account.id }, (idempotencyKey) =>
        mutation.mutateAsync({ userId: account.id, body: v, idempotencyKey }),
      );
      toast.success(
        `New password set for ${account.name}. They are signed out everywhere.`,
      );
      onClose();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["password"] });
    }
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Set a new password</DialogTitle>
            <DialogDescription>
              {account.name} is signed out everywhere and signs in with the new
              password.
            </DialogDescription>
          </DialogHeader>
          <FormRow
            id="pw-new"
            label="New password (8+ characters)"
            error={errors.password?.message}
          >
            <Input
              type="password"
              autoComplete="new-password"
              {...fieldAria("pw-new", errors.password?.message)}
              {...form.register("password")}
            />
          </FormRow>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <NeedsConnectionButton type="submit" disabled={isSubmitting}>
              Set password
            </NeedsConnectionButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConfirmDialog({
  title,
  description,
  confirmLabel,
  destructive,
  pending,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <NeedsConnectionButton
            variant={destructive ? "destructive" : "default"}
            onClick={onConfirm}
            disabled={pending}
          >
            {confirmLabel}
          </NeedsConnectionButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Pending = {
  kind: "password" | "suspend" | "delete";
  account: UserAccount;
} | null;

function useAccountActions(onDone: () => void) {
  const active = useSetUserActiveMutation();
  const remove = useDeleteUserMutation();
  const submit = useIdempotentSubmit();
  const setActive = (account: UserAccount, value: boolean) =>
    submit
      .run({ id: account.id, active: value }, (idempotencyKey) =>
        active.mutateAsync({
          userId: account.id,
          active: value,
          idempotencyKey,
        }),
      )
      .then((a) => {
        toast.success(
          a.active
            ? `${a.name} can sign in again`
            : `${a.name} is suspended and signed out`,
        );
        onDone();
      })
      .catch((error: unknown) =>
        toast.error(problemMessage(error).detail || "Not saved"),
      );
  const destroy = (account: UserAccount) =>
    submit
      .run({ id: account.id, delete: true }, (idempotencyKey) =>
        remove.mutateAsync({ userId: account.id, idempotencyKey }),
      )
      .then(() => {
        toast.success(`${account.name} deleted`);
        onDone();
      })
      .catch((error: unknown) =>
        toast.error(problemMessage(error).detail || "Not deleted"),
      );
  return { setActive, destroy, pending: active.isPending || remove.isPending };
}

/* ------------------------------------------------------------------------------------------ */
/* The list                                                                                   */
/* ------------------------------------------------------------------------------------------ */

function StatusBadge({ account }: { account: UserAccount }) {
  if (!account.active) {
    return (
      <Badge variant="destructive">
        <CirclePauseIcon aria-hidden="true" />
        Suspended
      </Badge>
    );
  }
  return (
    <Badge variant={account.can_sign_in ? "success" : "secondary"}>
      <CircleCheckIcon aria-hidden="true" />
      {account.can_sign_in ? "Active" : "Crew list only"}
    </Badge>
  );
}

/** Edit, password, suspend and delete, right in the row (each opens a centred dialog). */
function RowActions({
  account,
  onAction,
  onEdit,
}: {
  account: UserAccount;
  onAction: (kind: "password" | "suspend" | "delete") => void;
  onEdit: () => void;
}) {
  return (
    <div className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-9 px-2.5"
        aria-label={`Edit ${account.name}`}
        onClick={onEdit}
      >
        <PencilIcon aria-hidden="true" />
        Edit
      </Button>
      {account.email || account.phone ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9 px-2.5"
          aria-label={`Set a new password for ${account.name}`}
          onClick={() => onAction("password")}
        >
          <KeyRoundIcon aria-hidden="true" />
          Password
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-9 px-2.5"
        aria-label={`${account.active ? "Suspend" : "Unsuspend"} ${account.name}`}
        onClick={() => onAction("suspend")}
      >
        {account.active ? (
          <CirclePauseIcon aria-hidden="true" />
        ) : (
          <PlayIcon aria-hidden="true" />
        )}
        {account.active ? "Suspend" : "Unsuspend"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-9 px-2.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
        aria-label={`Delete ${account.name}`}
        onClick={() => onAction("delete")}
      >
        <Trash2Icon aria-hidden="true" />
        Delete
      </Button>
    </div>
  );
}

function PersonCell({ account }: { account: UserAccount }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar
        className={cn(
          "size-10",
          isLeader(account.role) && "ring-2 ring-accent-blue",
        )}
      >
        <AvatarFallback className="text-sm font-semibold">
          {initialsOf(account.name)}
        </AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-col">
        <span
          className={cn(
            "truncate",
            isLeader(account.role) ? "font-semibold" : "font-medium",
          )}
        >
          {account.name}
        </span>
        <span className="truncate text-sm text-muted-foreground">
          {account.job || POSITION_LABELS[account.role]}
        </span>
      </div>
    </div>
  );
}

/**
 * Accounts (ADD-22). The Project Manager manages every account at the site; a supervisor only the
 * employees of their own sections, and never creates another supervisor. The server enforces both.
 * Suspending, deleting or a new password signs the person out; nobody changes their own account.
 */
export function AccountsPanel({
  meId,
  mySectionIds,
}: {
  meId: string;
  mySectionIds: readonly string[];
}) {
  const managesAll = usePermission("user.manage");
  const users = useUsers({ limit: 200 });
  const sections = useSections();
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<Role | "all">("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [editor, setEditor] = useState<{ account: UserAccount | null } | null>(
    null,
  );
  const [pending, setPending] = useState<Pending>(null);
  const actions = useAccountActions(() => setPending(null));
  const sectionName = (id: string) =>
    sections.data?.items.find((s) => s.id === id)?.name ?? id;
  const sectionIds = managesAll
    ? (sections.data?.items ?? []).map((s) => s.id)
    : [...mySectionIds];

  const all = useMemo(() => users.data?.items ?? [], [users.data]);
  const counts = {
    total: all.length,
    active: all.filter((a) => a.active).length,
    suspended: all.filter((a) => !a.active).length,
  };
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter(
      (a) =>
        (roleFilter === "all" || a.role === roleFilter) &&
        (status === "all" || (status === "active" ? a.active : !a.active)) &&
        (!q ||
          `${a.name} ${a.job ?? ""} ${a.phone ?? ""} ${a.email ?? ""}`
            .toLowerCase()
            .includes(q)),
    );
  }, [all, query, roleFilter, status]);

  return (
    <div className={panelClass("card", "flex flex-col gap-0 p-0")}>
      {/* Toolbar: counts, search, filters and the one primary action. */}
      <div className="flex flex-col gap-4 border-b p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-2 text-sm"
            aria-label="Account totals"
          >
            <span className="font-semibold">{counts.total} people</span>
            <span className="text-muted-foreground">
              · {counts.active} active
            </span>
            {counts.suspended > 0 ? (
              <span className="text-muted-foreground">
                · {counts.suspended} suspended
              </span>
            ) : null}
          </div>
          <NeedsConnectionButton
            size="lg"
            onClick={() => setEditor({ account: null })}
          >
            <UserPlusIcon aria-hidden="true" />
            New account
          </NeedsConnectionButton>
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label="Search accounts"
              placeholder="Search by name, job, phone or email"
              className="h-11 pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {managesAll ? (
            <NativeSelect
              aria-label="Position"
              className="h-11"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as Role | "all")}
            >
              <NativeSelectOption value="all">All positions</NativeSelectOption>
              {TENANT_ROLES.map((r) => (
                <NativeSelectOption key={r} value={r}>
                  {POSITION_LABELS[r]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ) : null}
          <NativeSelect
            aria-label="Status"
            className="h-11"
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
          >
            <NativeSelectOption value="all">All statuses</NativeSelectOption>
            <NativeSelectOption value="active">Active</NativeSelectOption>
            <NativeSelectOption value="suspended">Suspended</NativeSelectOption>
          </NativeSelect>
        </div>
        {managesAll ? null : (
          <p className="text-sm text-muted-foreground">
            You manage the employees of your sections. The Project Manager
            manages supervisors and every other account.
          </p>
        )}
      </div>

      {users.isPending ? (
        <div className="p-5">
          <Skeleton className="h-48 w-full" aria-label="Loading accounts" />
        </div>
      ) : users.error ? (
        <div className="p-5">
          <ErrorState
            title={problemMessage(users.error).title}
            message={problemMessage(users.error).detail}
            onRetry={() => void users.refetch()}
          />
        </div>
      ) : shown.length === 0 ? (
        <div className="p-5">
          <EmptyState
            icon={UsersIcon}
            title={all.length === 0 ? "No accounts yet" : "No accounts match"}
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table aria-label="Accounts" className="min-w-[64rem]">
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead className="pl-5">Person</TableHead>
                <TableHead>Position</TableHead>
                <TableHead>Sections</TableHead>
                <TableHead>Sign-in</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-px pr-5 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((a) => (
                <TableRow
                  key={a.id}
                  aria-label={`${a.name}, ${POSITION_LABELS[a.role]}`}
                  className={cn(!a.active && "bg-muted/60")}
                >
                  <TableCell className="py-3 pl-5">
                    <PersonCell account={a} />
                  </TableCell>
                  <TableCell>
                    <RoleBadge role={a.role} />
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <div className="flex flex-wrap gap-1">
                      {a.section_ids.length === 0 ? (
                        <span className="text-sm text-muted-foreground">
                          Whole site
                        </span>
                      ) : (
                        a.section_ids.map((id) => (
                          <Badge key={id} variant="sage">
                            {sectionName(id)}
                          </Badge>
                        ))
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {a.phone || a.email ? (
                      <div className="flex flex-col">
                        {a.phone ? (
                          <span className="tabular-nums">{a.phone}</span>
                        ) : null}
                        {a.email ? (
                          <span className="text-muted-foreground">
                            {a.email}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">No sign-in</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <StatusBadge account={a} />
                  </TableCell>
                  <TableCell className="w-px pr-5 text-right whitespace-nowrap">
                    {a.id === meId ? (
                      <span className="text-sm text-muted-foreground">You</span>
                    ) : (
                      <RowActions
                        account={a}
                        onEdit={() => setEditor({ account: a })}
                        onAction={(kind) => setPending({ kind, account: a })}
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog
        open={editor !== null}
        onOpenChange={(open) => !open && setEditor(null)}
      >
        <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="border-b px-6 py-5">
            <DialogTitle>
              {editor?.account ? `Edit ${editor.account.name}` : "New account"}
            </DialogTitle>
            <DialogDescription>
              {editor?.account
                ? "Changes apply at once. A new position signs the person out."
                : "Name, position, sections and how they sign in."}
            </DialogDescription>
          </DialogHeader>
          {editor ? (
            <AccountEditor
              key={editor.account?.id ?? "new"}
              account={editor.account}
              managesAll={managesAll}
              sectionIds={sectionIds}
              sectionName={sectionName}
              onClose={() => setEditor(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {pending?.kind === "password" ? (
        <PasswordDialog
          account={pending.account}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === "suspend" ? (
        <ConfirmDialog
          title={
            pending.account.active
              ? `Suspend ${pending.account.name}?`
              : `Unsuspend ${pending.account.name}?`
          }
          description={
            pending.account.active
              ? "They are signed out at once and cannot sign in until you unsuspend the account. Their records stay."
              : "They can sign in again with their current password."
          }
          confirmLabel={pending.account.active ? "Suspend" : "Unsuspend"}
          destructive={pending.account.active}
          pending={actions.pending}
          onConfirm={() =>
            void actions.setActive(pending.account, !pending.account.active)
          }
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === "delete" ? (
        <ConfirmDialog
          title={`Delete ${pending.account.name}?`}
          description="The account disappears from every list and can never sign in again. Shifts, reports and cash records keep the name. This cannot be undone; suspend instead if they may come back."
          confirmLabel="Delete account"
          destructive
          pending={actions.pending}
          onConfirm={() => void actions.destroy(pending.account)}
          onClose={() => setPending(null)}
        />
      ) : null}
    </div>
  );
}
