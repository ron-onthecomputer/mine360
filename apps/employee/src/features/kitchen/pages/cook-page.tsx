import { zodResolver } from "@hookform/resolvers/zod";
import {
  problemMessage,
  useActionSubmit,
  useConfirmKitchenReceiptMutation,
  useCreateMealPlanMutation,
  useKitchenDay,
  useKitchenItems,
  useRecordMealActualsMutation,
} from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import { formatHarare, harareToday } from "@mine360/domain";
import { KitchenActualsForm, KitchenMealPlanForm, MEALS, type KitchenItem, type KitchenMealPlan, type Meal } from "@mine360/schemas";
import { Badge, Button, EmptyState, ErrorState, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, PageHeader, panelClass, SaveStateIndicator, Skeleton, Textarea, toast } from "@mine360/ui";
import { ChefHatIcon, CookingPotIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";

const MEAL_LABELS: Record<Meal, string> = { breakfast: "Breakfast", lunch: "Lunch", supper: "Supper", other: "Other meal" };
const STATUS: Record<KitchenMealPlan["status"], { label: string; variant: "outline" | "warning" | "info" | "success" }> = {
  planned: { label: "Waiting for the stores", variant: "warning" },
  issued: { label: "Issued: confirm it arrived", variant: "info" },
  received: { label: "In the kitchen", variant: "info" },
  served: { label: "Served", variant: "success" },
};

/** The cook's meal needs for today: what to cook, for how many, and what the stores must issue. */
function NeedsForm({ items, crew, onDone }: { items: KitchenItem[]; crew: number; onDone: () => void }) {
  const me = useMe();
  const form = useForm<KitchenMealPlanForm>({
    resolver: zodResolver(KitchenMealPlanForm),
    defaultValues: { meal: "lunch", meal_label: "", visitors: "0", contractors: "0", planned_portions: String(crew), menu: "", cook_name: me?.name ?? "", ingredients: [{ item_id: "", quantity: "" }] },
  });
  const rows = useFieldArray({ control: form.control, name: "ingredients" });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateMealPlanMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["meal", "planned_portions", "menu"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      date: harareToday(), meal: v.meal, visitors: Number(v.visitors), contractors: Number(v.contractors), planned_portions: Number(v.planned_portions), menu: v.menu.trim(),
      cook_name: v.cook_name.trim(), ingredients: v.ingredients.filter((i) => i.item_id).map((i) => ({ item_id: i.item_id, quantity: Number(i.quantity) })),
    };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }))) {
      toast.success("Meal needs sent: the stores issue the ingredients");
      onDone();
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Meal needs" className={panelClass("card", "flex flex-col gap-3")}>
      <p className="text-sm">{crew} people are expected today. The stores issue what you list.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id="cn-meal" label="Meal" error={errors.meal?.message}>
          <NativeSelect className="w-full" {...fieldAria("cn-meal", errors.meal?.message, true)} {...form.register("meal")}>
            {MEALS.map((m) => (
              <NativeSelectOption key={m} value={m}>
                {MEAL_LABELS[m]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id="cn-portions" label="Portions" error={errors.planned_portions?.message}>
          <Input inputMode="numeric" {...fieldAria("cn-portions", errors.planned_portions?.message, true)} {...form.register("planned_portions")} />
        </FormRow>
      </div>
      <FormRow id="cn-menu" label="What will you cook?" error={errors.menu?.message}>
        <Textarea rows={2} {...fieldAria("cn-menu", errors.menu?.message, true)} {...form.register("menu")} />
      </FormRow>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">Ingredients needed</legend>
        {rows.fields.map((f, i) => (
          <div key={f.id} className="grid gap-2 sm:grid-cols-[1fr_7rem_auto] sm:items-end">
            <FormRow id={`cn-item-${i}`} label="Item" error={errors.ingredients?.[i]?.item_id?.message}>
              <NativeSelect className="w-full" {...fieldAria(`cn-item-${i}`, errors.ingredients?.[i]?.item_id?.message)} {...form.register(`ingredients.${i}.item_id`)}>
                <NativeSelectOption value="">Choose…</NativeSelectOption>
                {items.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {item.name} ({item.balance} {item.unit} in the stores)
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
            <FormRow id={`cn-qty-${i}`} label="How much" error={errors.ingredients?.[i]?.quantity?.message}>
              <Input inputMode="decimal" {...fieldAria(`cn-qty-${i}`, errors.ingredients?.[i]?.quantity?.message)} {...form.register(`ingredients.${i}.quantity`)} />
            </FormRow>
            <Button type="button" variant="outline" disabled={rows.fields.length === 1} onClick={() => rows.remove(i)}>
              Remove
            </Button>
          </div>
        ))}
        {errors.ingredients?.root?.message || errors.ingredients?.message ? <p className="text-sm text-destructive">{errors.ingredients?.root?.message ?? errors.ingredients?.message}</p> : null}
        <Button type="button" variant="outline" className="self-start" onClick={() => rows.append({ item_id: "", quantity: "" })}>
          Add an ingredient
        </Button>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          Send the meal needs
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/** What was served, left over and wasted, and what was used of each ingredient. */
function MealForm({ plan, onDone }: { plan: KitchenMealPlan; onDone: () => void }) {
  const form = useForm<KitchenActualsForm>({
    resolver: zodResolver(KitchenActualsForm),
    defaultValues: {
      served: String(plan.planned_portions), leftover_portions: "0", waste_kg: "0", reason: "", planned_portions: plan.planned_portions,
      used: plan.ingredients.map((i) => ({ item_id: i.item.id, issued: i.quantity, quantity: String(i.quantity) })),
    },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordMealActualsMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["served", "leftover_portions", "waste_kg", "reason"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      served: Number(v.served), leftover_portions: Number(v.leftover_portions), waste_kg: Number(v.waste_kg), ...(v.reason?.trim() ? { reason: v.reason.trim() } : {}),
      ingredients_used: (v.used ?? []).filter((u) => u.quantity !== "").map((u) => ({ item_id: u.item_id, quantity: Number(u.quantity) })),
    };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ mealPlanId: plan.id, body, idempotencyKey }))) {
      toast.success("Meal recorded");
      onDone();
    }
  });
  const id = `meal-${plan.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Record ${MEAL_LABELS[plan.meal]}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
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
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold">Used of each ingredient</legend>
        {plan.ingredients.map((i, n) => (
          <FormRow key={i.item.id} id={`${id}-used-${n}`} label={`${i.item.name} used (${i.item.unit}, ${i.quantity} issued)`} error={errors.used?.[n]?.quantity?.message}>
            <Input inputMode="decimal" {...fieldAria(`${id}-used-${n}`, errors.used?.[n]?.quantity?.message)} {...form.register(`used.${n}.quantity`)} />
          </FormRow>
        ))}
      </fieldset>
      <FormRow id={`${id}-reason`} label={`Reason (needed when served differs from the ${plan.planned_portions} planned)`} error={errors.reason?.message}>
        <Input autoComplete="off" {...fieldAria(`${id}-reason`, errors.reason?.message)} {...form.register("reason")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          Record the meal
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

function MealCard({ plan }: { plan: KitchenMealPlan }) {
  const [recording, setRecording] = useState(false);
  const receive = useConfirmKitchenReceiptMutation();
  const action = useActionSubmit({ setError: () => undefined, fields: [] });
  const confirm = () => void action.run({ receive: plan.id }, (idempotencyKey) => receive.mutateAsync({ mealPlanId: plan.id, body: {}, idempotencyKey })).then((r) => r && toast.success("Received in the kitchen"));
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
        <span className="font-semibold">{plan.planned_portions} portions</span> for {plan.headcount.total} expected
      </p>
      <ul className="text-sm">
        {plan.ingredients.map((i) => (
          <li key={i.item.id}>
            {i.item.name}: {i.quantity} {i.item.unit}
            {i.short > 0 ? <span className="font-semibold"> ({i.short} {i.item.unit} short in the stores)</span> : null}
          </li>
        ))}
      </ul>
      {plan.issued_at ? (
        <p className="text-sm">
          Issued by {plan.issued_by_name}, {formatHarare(plan.issued_at)}
          {plan.received_at ? ` · received by ${plan.received_by_name ?? "—"}, ${formatHarare(plan.received_at)}` : ""}
        </p>
      ) : null}
      {plan.actuals ? (
        <p className="text-sm">
          Served {plan.actuals.served} · {plan.actuals.leftover_portions} left over · {plan.actuals.waste_kg} kg wasted · recorded by {plan.actuals.recorded_by_name}
        </p>
      ) : null}
      {plan.status === "issued" ? (
        <span className="flex flex-wrap items-center gap-2">
          <NeedsConnectionButton size="lg" onClick={confirm}>
            It arrived in the kitchen
          </NeedsConnectionButton>
          <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={confirm} />
        </span>
      ) : plan.status === "received" ? (
        recording ? (
          <MealForm plan={plan} onDone={() => setRecording(false)} />
        ) : (
          <Button type="button" size="lg" className="self-start" onClick={() => setRecording(true)}>
            Record the meal
          </Button>
        )
      ) : null}
    </li>
  );
}

/**
 * The cook's Kitchen (additions.md §L, CQ-85): today's meals. The cook sends meal needs, confirms that
 * what the stores issued reached the kitchen, and records what was served, used, left over and wasted.
 */
export function CookPage() {
  const day = useKitchenDay({ date: harareToday() });
  const items = useKitchenItems({ limit: 200 });
  const [planning, setPlanning] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Kitchen" description="Today's meals: what to cook, what the stores issued, and what was served." />
      {day.isPending ? (
        <Skeleton className="h-40 w-full" aria-label="Loading the kitchen" />
      ) : day.isError ? (
        <ErrorState title={problemMessage(day.error).title} message={problemMessage(day.error).detail} onRetry={() => void day.refetch()} />
      ) : (
        <>
          {planning ? (
            <NeedsForm items={items.data?.items ?? []} crew={day.data.crew_expected} onDone={() => setPlanning(false)} />
          ) : (
            <Button type="button" size="lg" className="self-start" onClick={() => setPlanning(true)}>
              <PlusIcon aria-hidden="true" />
              Send meal needs
            </Button>
          )}
          {day.data.plans.length === 0 ? (
            <EmptyState icon={ChefHatIcon} title="No meal planned for today" />
          ) : (
            <ul aria-label="Today's meals" className="flex flex-col gap-4">
              {day.data.plans.map((p) => (
                <MealCard key={p.id} plan={p} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
