import { zodResolver } from "@hookform/resolvers/zod";
import {
  problemMessage,
  useActionSubmit,
  useCreateKitchenItemMutation,
  useCreateKitchenMovementMutation,
  useCreateMealPlanMutation,
  useConfirmKitchenReceiptMutation,
  useIssueMealPlanMutation,
  useKitchenDay,
  useKitchenItems,
  useKitchenMovements,
  useRecordMealActualsMutation,
} from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare, formatMoney, harareToday } from "@mine360/domain";
import {
  KitchenActualsForm,
  KitchenItemForm,
  KitchenMealPlanForm,
  KitchenMovementForm,
  MEALS,
  type KitchenItem,
  type KitchenMealPlan,
  type KitchenMovementKind,
  type Meal,
} from "@mine360/schemas";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from "@mine360/ui";
import { CookingPotIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { DayPicker } from "../../shared/components/day-picker";
import { useDayParam } from "../../shared/hooks/use-day-param";

const MEAL_LABELS: Record<Meal, string> = { breakfast: "Breakfast", lunch: "Lunch", supper: "Supper", other: "Other meal" };
const KIND_LABELS: Record<KitchenMovementKind, string> = { receipt: "Received into the stores", issue: "Issued out", count: "Counted (balance found)" };
const STATUS: Record<KitchenMealPlan["status"], { label: string; variant: "outline" | "info" | "success" }> = {
  planned: { label: "Planned", variant: "outline" },
  issued: { label: "Issued by the stores", variant: "info" },
  // additions.md §L (CQ-85): the kitchen confirmed what the stores issued.
  received: { label: "Received in the kitchen", variant: "info" },
  served: { label: "Served", variant: "success" },
};

function Buttons({ children, state, failure, onRetry, onCancel }: { children: ReactNode; state: string; failure: string | null; onRetry: () => void; onCancel: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <SaveStateIndicator state={state === "saved" ? "idle" : (state as "idle")} error={failure} onRetry={onRetry} />
    </div>
  );
}

function PlanForm({ date, items, crew, onDone }: { date: string; items: KitchenItem[]; crew: number; onDone: () => void }) {
  const form = useForm<KitchenMealPlanForm>({
    resolver: zodResolver(KitchenMealPlanForm),
    defaultValues: { meal: "lunch", meal_label: "", visitors: "0", contractors: "0", planned_portions: String(crew), menu: "", cook_name: "", ingredients: [{ item_id: "", quantity: "" }] },
  });
  const rows = useFieldArray({ control: form.control, name: "ingredients" });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateMealPlanMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["meal", "meal_label", "visitors", "contractors", "planned_portions", "menu", "cook_name"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      date, meal: v.meal, visitors: Number(v.visitors), contractors: Number(v.contractors), planned_portions: Number(v.planned_portions), menu: v.menu.trim(),
      cook_name: v.cook_name.trim(), ingredients: v.ingredients.filter((i) => i.item_id).map((i) => ({ item_id: i.item_id, quantity: Number(i.quantity) })),
      ...(v.meal_label?.trim() ? { meal_label: v.meal_label.trim() } : {}),
    };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (saved) {
      toast.success(`${MEAL_LABELS[saved.meal]} planned for ${saved.date}`);
      onDone();
    }
  });
  const text = (name: "visitors" | "contractors" | "planned_portions" | "cook_name" | "meal_label", label: string, numeric = false) => (
    <FormRow id={`kp-${name}`} label={label} error={errors[name]?.message}>
      <Input inputMode={numeric ? "numeric" : undefined} autoComplete="off" {...fieldAria(`kp-${name}`, errors[name]?.message)} {...form.register(name)} />
    </FormRow>
  );
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Plan a meal" className={panelClass("card", "flex flex-col gap-4")}>
      <p className="text-sm">
        {crew} crew are expected from attendance and the day's work schedule (each person once). Add visitors and contractors you have authorised.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id="kp-meal" label="Meal" error={errors.meal?.message}>
          <NativeSelect className="w-full" {...fieldAria("kp-meal", errors.meal?.message, true)} {...form.register("meal")}>
            {MEALS.map((m) => (
              <NativeSelectOption key={m} value={m}>
                {MEAL_LABELS[m]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        {text("meal_label", "Name (optional, for another meal)")}
        {text("cook_name", "Cook")}
        {text("visitors", "Authorised visitors", true)}
        {text("contractors", "Contractors", true)}
        {text("planned_portions", "Planned portions", true)}
      </div>
      <FormRow id="kp-menu" label="Menu" error={errors.menu?.message}>
        <Textarea rows={2} {...fieldAria("kp-menu", errors.menu?.message, true)} {...form.register("menu")} />
      </FormRow>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">Ingredients from the stores</legend>
        {rows.fields.map((f, i) => (
          <div key={f.id} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
            <FormRow id={`kp-item-${i}`} label="Item" error={errors.ingredients?.[i]?.item_id?.message}>
              <NativeSelect className="w-full" {...fieldAria(`kp-item-${i}`, errors.ingredients?.[i]?.item_id?.message)} {...form.register(`ingredients.${i}.item_id`)}>
                <NativeSelectOption value="">Choose…</NativeSelectOption>
                {items.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {item.name} ({item.balance} {item.unit} in stock)
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
            <FormRow id={`kp-qty-${i}`} label="Quantity" error={errors.ingredients?.[i]?.quantity?.message}>
              <Input inputMode="decimal" autoComplete="off" {...fieldAria(`kp-qty-${i}`, errors.ingredients?.[i]?.quantity?.message)} {...form.register(`ingredients.${i}.quantity`)} />
            </FormRow>
            <Button type="button" variant="outline" onClick={() => rows.remove(i)} disabled={rows.fields.length === 1}>
              Remove
            </Button>
          </div>
        ))}
        {errors.ingredients?.root?.message || errors.ingredients?.message ? <p className="text-sm text-destructive">{errors.ingredients?.root?.message ?? errors.ingredients?.message}</p> : null}
        <Button type="button" variant="outline" className="self-start" onClick={() => rows.append({ item_id: "", quantity: "" })}>
          Add an ingredient
        </Button>
      </fieldset>
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save the plan
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

function ActualsForm({ plan, onDone }: { plan: KitchenMealPlan; onDone: () => void }) {
  const form = useForm<KitchenActualsForm>({
    resolver: zodResolver(KitchenActualsForm),
    defaultValues: { served: String(plan.planned_portions), leftover_portions: "0", waste_kg: "0", reason: "", planned_portions: plan.planned_portions },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordMealActualsMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["served", "leftover_portions", "waste_kg", "reason"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { served: Number(v.served), leftover_portions: Number(v.leftover_portions), waste_kg: Number(v.waste_kg), ...(v.reason?.trim() ? { reason: v.reason.trim() } : {}) };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ mealPlanId: plan.id, body, idempotencyKey }));
    if (saved) onDone();
  });
  const id = `ka-${plan.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`What was served at ${MEAL_LABELS[plan.meal]}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id={`${id}-served`} label="Meals served" error={errors.served?.message}>
          <Input inputMode="numeric" {...fieldAria(`${id}-served`, errors.served?.message, true)} {...form.register("served")} />
        </FormRow>
        <FormRow id={`${id}-left`} label="Leftover portions" error={errors.leftover_portions?.message}>
          <Input inputMode="numeric" {...fieldAria(`${id}-left`, errors.leftover_portions?.message, true)} {...form.register("leftover_portions")} />
        </FormRow>
        <FormRow id={`${id}-waste`} label="Waste (kg)" error={errors.waste_kg?.message}>
          <Input inputMode="decimal" {...fieldAria(`${id}-waste`, errors.waste_kg?.message, true)} {...form.register("waste_kg")} />
        </FormRow>
      </div>
      <FormRow id={`${id}-reason`} label={`Reason (needed when served differs from the ${plan.planned_portions} planned)`} error={errors.reason?.message}>
        <Input autoComplete="off" {...fieldAria(`${id}-reason`, errors.reason?.message)} {...form.register("reason")} />
      </FormRow>
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Record the meal
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

function PlanCard({ plan, canManage }: { plan: KitchenMealPlan; canManage: boolean }) {
  const [recording, setRecording] = useState(false);
  // additions.md §L: the storekeeper (or a Site manager) issues; the kitchen (cook or Site manager) confirms.
  const canIssue = usePermission(["kitchen.manage", "kitchen.stores"]);
  const issue = useIssueMealPlanMutation();
  const receive = useConfirmKitchenReceiptMutation();
  const action = useActionSubmit({ setError: () => undefined, fields: [] });
  const doIssue = () => void action.run({ issue: plan.id }, (idempotencyKey) => issue.mutateAsync({ mealPlanId: plan.id, idempotencyKey })).then((r) => r && toast.success("Ingredients issued from the stores"));
  const doReceive = () =>
    void action.run({ receive: plan.id }, (idempotencyKey) => receive.mutateAsync({ mealPlanId: plan.id, body: {}, idempotencyKey })).then((r) => r && toast.success("Received in the kitchen"));
  const status = STATUS[plan.status];
  return (
    <li className={panelClass("card", "flex flex-col gap-3")} data-plan={plan.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <CookingPotIcon aria-hidden="true" className="size-5" />
          {plan.meal_label ?? MEAL_LABELS[plan.meal]} · {plan.menu}
        </h2>
        <Badge variant={status.variant} data-status={plan.status}>
          {status.label}
        </Badge>
      </div>
      <p className="text-sm">
        <span className="font-semibold">{plan.planned_portions} portions planned</span> for {plan.headcount.total} expected ({plan.headcount.crew} crew, {plan.headcount.visitors} visitors,{" "}
        {plan.headcount.contractors} contractors) · cook {plan.cook_name} · planned by {plan.planned_by_name}
      </p>
      <p className="text-xs text-muted-foreground">Crew: {plan.headcount.basis.join(" · ")}</p>
      <Table>
        <TableCaption className="sr-only">Ingredients for {MEAL_LABELS[plan.meal]}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Ingredient</TableHead>
            <TableHead className="text-right">Needed</TableHead>
            <TableHead className="text-right">In stock</TableHead>
            <TableHead className="text-right">Short</TableHead>
            <TableHead className="text-right">Estimated cost</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {plan.ingredients.map((i) => (
            <TableRow key={i.item.id}>
              <TableCell>{i.item.name}</TableCell>
              <TableCell className="text-right tabular-nums">
                {i.quantity} {i.item.unit}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {i.available} {i.item.unit}
              </TableCell>
              <TableCell className="text-right tabular-nums">{i.short > 0 ? <span className="font-semibold">{i.short} {i.item.unit}</span> : "—"}</TableCell>
              <TableCell className="text-right tabular-nums">{i.cost ? formatMoney(i.cost) : "Price not configured"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-sm">
        Estimated cost (estimate): <span className="font-semibold">{plan.estimated_cost ? formatMoney(plan.estimated_cost) : "not known"}</span>
        {plan.unpriced.length > 0 ? ` — leaves out ${plan.unpriced.join(", ")} (no price)` : ""}
      </p>
      {plan.shortages.length > 0 ? (
        <p role="alert" className="flex items-start gap-1 text-sm font-semibold">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Short: {plan.shortages.join("; ")}. Receive stock before issuing.
        </p>
      ) : null}
      {plan.issued_at ? (
        <p className="text-sm">
          Issued from the stores by {plan.issued_by_name}, {formatHarare(plan.issued_at)}
          {plan.received_at ? ` · received in the kitchen by ${plan.received_by_name ?? "—"}, ${formatHarare(plan.received_at)}${plan.receipt_note ? ` — "${plan.receipt_note}"` : ""}` : " · not yet confirmed by the kitchen"}
        </p>
      ) : null}
      {plan.actuals ? (
        <p className="text-sm">
          Served {plan.actuals.served} · {plan.actuals.leftover_portions} leftover portions · {plan.actuals.waste_kg} kg wasted
          {plan.actuals.reason ? ` — "${plan.actuals.reason}"` : ""} · recorded by {plan.actuals.recorded_by_name}
          {plan.unusual_waste ? (
            <Badge variant="warning" className="ml-2">
              <TriangleAlertIcon aria-hidden="true" />
              Unusual waste
            </Badge>
          ) : null}
        </p>
      ) : null}
      {recording ? (
        <ActualsForm plan={plan} onDone={() => setRecording(false)} />
      ) : plan.status === "planned" && canIssue ? (
        <span className="flex flex-wrap items-center gap-2">
          <NeedsConnectionButton onClick={doIssue} disabled={plan.shortages.length > 0}>
            Issue the ingredients
          </NeedsConnectionButton>
          <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={doIssue} />
        </span>
      ) : plan.status === "issued" && canManage ? (
        <span className="flex flex-wrap items-center gap-2">
          <NeedsConnectionButton onClick={doReceive}>Confirm received in the kitchen</NeedsConnectionButton>
          <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={doReceive} />
        </span>
      ) : plan.status === "received" && canManage ? (
        <Button type="button" className="self-start" onClick={() => setRecording(true)}>
          Record what was served
        </Button>
      ) : null}
    </li>
  );
}

function ItemForm({ onDone }: { onDone: () => void }) {
  const form = useForm<KitchenItemForm>({ resolver: zodResolver(KitchenItemForm), defaultValues: { name: "", unit: "kg", currency: "USD", unit_price: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateKitchenItemMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["name", "unit", "unit_price"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { name: v.name.trim(), unit: v.unit.trim(), currency: v.currency, ...(v.unit_price ? { unit_price: v.unit_price } : {}) };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }))) onDone();
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Add a kitchen item" className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <div className="grid gap-3 sm:grid-cols-4">
        <FormRow id="ki-name" label="Item" error={errors.name?.message}>
          <Input autoComplete="off" {...fieldAria("ki-name", errors.name?.message, true)} {...form.register("name")} />
        </FormRow>
        <FormRow id="ki-unit" label="Unit" error={errors.unit?.message}>
          <Input autoComplete="off" {...fieldAria("ki-unit", errors.unit?.message, true)} {...form.register("unit")} />
        </FormRow>
        <FormRow id="ki-currency" label="Currency" error={errors.currency?.message}>
          <NativeSelect className="w-full" {...form.register("currency")}>
            <NativeSelectOption value="USD">USD</NativeSelectOption>
            <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
          </NativeSelect>
        </FormRow>
        <FormRow id="ki-price" label="Price per unit (optional)" error={errors.unit_price?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria("ki-price", errors.unit_price?.message)} {...form.register("unit_price")} />
        </FormRow>
      </div>
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Add the item
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

function MovementForm({ items, date, onDone }: { items: KitchenItem[]; date: string; onDone: () => void }) {
  const form = useForm<KitchenMovementForm>({ resolver: zodResolver(KitchenMovementForm), defaultValues: { item_id: "", kind: "receipt", quantity: "", date, note: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateKitchenMovementMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["item_id", "kind", "quantity", "date", "note"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { item_id: v.item_id, kind: v.kind, quantity: Number(v.quantity), date: v.date, ...(v.note?.trim() ? { note: v.note.trim() } : {}) };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }))) {
      toast.success("Recorded in the kitchen stores");
      onDone();
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Record stock in or out" className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <div className="grid gap-3 sm:grid-cols-4">
        <FormRow id="km-item" label="Item" error={errors.item_id?.message}>
          <NativeSelect className="w-full" {...fieldAria("km-item", errors.item_id?.message, true)} {...form.register("item_id")}>
            <NativeSelectOption value="">Choose…</NativeSelectOption>
            {items.map((i) => (
              <NativeSelectOption key={i.id} value={i.id}>
                {i.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id="km-kind" label="What happened" error={errors.kind?.message}>
          <NativeSelect className="w-full" {...form.register("kind")}>
            {(Object.keys(KIND_LABELS) as KitchenMovementKind[]).map((k) => (
              <NativeSelectOption key={k} value={k}>
                {KIND_LABELS[k]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id="km-qty" label="Quantity" error={errors.quantity?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria("km-qty", errors.quantity?.message, true)} {...form.register("quantity")} />
        </FormRow>
        <FormRow id="km-date" label="Date" error={errors.date?.message}>
          <Input type="date" {...fieldAria("km-date", errors.date?.message, true)} {...form.register("date")} />
        </FormRow>
      </div>
      <FormRow id="km-note" label="Note (optional): delivery note, supplier" error={errors.note?.message}>
        <Input autoComplete="off" {...fieldAria("km-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Record it
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

/** ADD-72: the kitchen stores: each item's balance from the ledger, and the latest lines. */
export function Stores({ date, canManage, canAddItems }: { date: string; canManage: boolean; canAddItems: boolean }) {
  const items = useKitchenItems({ limit: 200 });
  const movements = useKitchenMovements({ limit: 15 });
  const [open, setOpen] = useState<null | "item" | "movement">(null);
  const list = items.data?.items ?? [];
  return (
    <section aria-label="Kitchen stores" className={panelClass("card", "flex flex-col gap-3")}>
      <h2 className="font-semibold">Kitchen stores</h2>
      {items.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : items.error ? (
        <ErrorState message={problemMessage(items.error).detail} onRetry={() => void items.refetch()} />
      ) : (
        <Table>
          <TableCaption className="sr-only">Kitchen stock</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead className="text-right">In stock</TableHead>
              <TableHead className="text-right">Price</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((i) => (
              <TableRow key={i.id}>
                <TableCell>{i.name}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {i.balance} {i.unit}
                </TableCell>
                <TableCell className="text-right">{i.unit_price ? `${formatMoney(i.unit_price)} / ${i.unit}` : <span className="font-semibold">Price not configured</span>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {canManage ? (
        open === "item" ? (
          <ItemForm onDone={() => setOpen(null)} />
        ) : open === "movement" ? (
          <MovementForm items={list} date={date} onDone={() => setOpen(null)} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen("movement")}>
              Record stock in or out
            </Button>
            {canAddItems ? (
              <Button type="button" variant="outline" onClick={() => setOpen("item")}>
                Add an item
              </Button>
            ) : null}
          </div>
        )
      ) : null}
      {movements.data && movements.data.items.length > 0 ? (
        <ul aria-label="Latest stock lines" className="flex flex-col gap-1 text-sm">
          {movements.data.items.map((m) => (
            <li key={m.id}>
              {m.date} · {KIND_LABELS[m.kind]}: {m.quantity} {m.item.unit} {m.item.name}
              {m.note ? ` — ${m.note}` : ""} · {m.recorded_by_name}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * Plans › Kitchen (ADD-71, ADD-72): the day's meals from attendance and the work schedule (each
 * person once), their ingredients against the stores, the estimated cost of the priced items, and
 * what was served, left over and wasted. Stock comes only from the ledger.
 */
export function KitchenPage() {
  const [date, setDate] = useDayParam();
  const canManage = usePermission("kitchen.manage");
  const canKeepStores = usePermission(["kitchen.manage", "kitchen.stores"]);
  const [planning, setPlanning] = useState(false);
  const day = useKitchenDay({ date });
  const items = useKitchenItems({ limit: 200 });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Kitchen"
        actions={<DayPicker date={date} onChange={setDate} />}
      />
      {day.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading the kitchen" />
      ) : day.error ? (
        <ErrorState title={problemMessage(day.error).title} message={problemMessage(day.error).detail} onRetry={() => void day.refetch()} />
      ) : (
        <>
          <p className="text-sm">
            <span className="font-semibold">{day.data.crew_expected} crew expected</span> on {date}: {day.data.crew_basis.join(" · ")}.
          </p>
          {canManage && date >= harareToday() ? (
            planning ? (
              <PlanForm date={date} items={items.data?.items ?? []} crew={day.data.crew_expected} onDone={() => setPlanning(false)} />
            ) : (
              <Button type="button" className="self-start" onClick={() => setPlanning(true)}>
                <PlusIcon aria-hidden="true" />
                Plan a meal for {date}
              </Button>
            )
          ) : null}
          {day.data.plans.length === 0 ? (
            <EmptyState icon={CookingPotIcon} title="No meal planned for this day" />
          ) : (
            <ul className="flex flex-col gap-4">
              {day.data.plans.map((p) => (
                <PlanCard key={p.id} plan={p} canManage={canManage} />
              ))}
            </ul>
          )}
        </>
      )}
      <Stores date={date} canManage={canKeepStores} canAddItems={canManage} />
    </div>
  );
}
