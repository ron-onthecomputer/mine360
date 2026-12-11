import { zodResolver } from "@hookform/resolvers/zod";
import { useActionSubmit, useConfirmSiteLocationMutation, useCreateWeatherAssessmentMutation, useWeatherAssessments, useWeatherForecast } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { SiteLocationForm, WeatherAssessmentForm, WEATHER_ASSESSMENTS, type SiteLocation, type WeatherAssessmentValue } from "@mine360/schemas";
import { Badge, Button, EstimateBadge, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, SaveStateIndicator, SectionCard, SimulatedBadge, Skeleton, toast } from "@mine360/ui";
import { CloudSunIcon, MapPinIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

const temp = (c: number | null) => (c === null ? "?" : `${Math.round(c)}°`);
const pct = (p: number | null) => (p === null ? "?" : `${Math.round(p)} %`);
/** "Sat 12" for a forecast date (YYYY-MM-DD). */
const dayName = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" });

const LABELS: Record<WeatherAssessmentValue, string> = { suitable: "Suitable", caution: "Caution", not_suitable: "Not suitable" };
const VARIANT: Record<WeatherAssessmentValue, "success" | "warning" | "destructive"> = { suitable: "success", caution: "warning", not_suitable: "destructive" };

function AssessmentForm({ date, shiftId, onDone }: { date: string; shiftId: string | undefined; onDone: () => void }) {
  const form = useForm<WeatherAssessmentForm>({ resolver: zodResolver(WeatherAssessmentForm), defaultValues: { assessment: "suitable", note: "", decision: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateWeatherAssessmentMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["assessment", "note", "decision"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { date, assessment: v.assessment, ...(shiftId ? { shift_id: shiftId } : {}), ...(v.note?.trim() ? { note: v.note.trim() } : {}), ...(v.decision?.trim() ? { decision: v.decision.trim() } : {}) };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }))) {
      toast.success("Weather assessment recorded");
      onDone();
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Record a weather assessment" className="flex flex-col gap-2">
      <FormRow id="wa-assessment" label="Conditions" error={errors.assessment?.message}>
        <NativeSelect className="w-full" {...fieldAria("wa-assessment", errors.assessment?.message, true)} {...form.register("assessment")}>
          {WEATHER_ASSESSMENTS.map((a) => (
            <NativeSelectOption key={a} value={a}>
              {LABELS[a]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <FormRow id="wa-note" label="What you see (needed unless suitable)" error={errors.note?.message}>
        <Input autoComplete="off" {...fieldAria("wa-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <FormRow id="wa-decision" label="Your decision (optional)" error={errors.decision?.message}>
        <Input autoComplete="off" {...fieldAria("wa-decision", errors.decision?.message)} {...form.register("decision")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Record it
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

function LocationForm({ location, onDone }: { location: SiteLocation; onDone: () => void }) {
  const form = useForm<SiteLocationForm>({ resolver: zodResolver(SiteLocationForm), defaultValues: { lat: String(location.lat), lon: String(location.lon) } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useConfirmSiteLocationMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["lat", "lon"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { lat: Number(v.lat), lon: Number(v.lon) };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }))) onDone();
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Confirm the forecast point" className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <FormRow id="wl-lat" label="Latitude" error={errors.lat?.message}>
          <Input inputMode="decimal" {...fieldAria("wl-lat", errors.lat?.message, true)} {...form.register("lat")} />
        </FormRow>
        <FormRow id="wl-lon" label="Longitude" error={errors.lon?.message}>
          <Input inputMode="decimal" {...fieldAria("wl-lon", errors.lon?.message, true)} {...form.register("lon")} />
        </FormRow>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Confirm the point
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/**
 * ADD-79: the server's forecast (an estimate; "Simulated" in the demo) beside the Site manager's own
 * assessment and decision. Nothing is cancelled automatically; the Site manager decides.
 */
export function WeatherCard({ date, shiftId }: { date: string; shiftId: string | undefined }) {
  const forecast = useWeatherForecast();
  const assessments = useWeatherAssessments({ date });
  const [open, setOpen] = useState<null | "assess" | "point">(null);
  const f = forecast.data;
  const latest = assessments.data?.[0];
  const today = f?.days[0];
  return (
    <SectionCard title="Weather" icon={CloudSunIcon} as="h3" action={f?.simulated ? <SimulatedBadge /> : undefined}>
      {forecast.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : !f || !f.available ? (
        <>
          <p className="font-semibold">Forecast unavailable</p>
          <p className="text-sm text-muted-foreground">{f?.reason ?? "The forecast could not be loaded."} Judge the conditions on site.</p>
        </>
      ) : (
        <div className="flex flex-col gap-1 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <EstimateBadge kind="forecast" />
          </p>
          {today ? (
            <p>
              <span className="font-semibold">
                Today {temp(today.temp_max_c)} / {temp(today.temp_min_c)}
              </span>{" "}
              · rain {pct(today.precipitation_probability_pct)}
            </p>
          ) : null}
          {f.days.length > 1 ? (
            <details>
              <summary className="cursor-pointer font-medium">Next {f.days.length - 1} days</summary>
              <table aria-label="Seven-day forecast" className="mt-1 w-full text-xs tabular-nums">
                <tbody>
                  {f.days.slice(1).map((d) => (
                    <tr key={d.date} className="border-t">
                      <th scope="row" className="py-0.5 text-left font-medium">
                        {dayName(d.date)}
                      </th>
                      <td className="py-0.5 text-right">
                        {temp(d.temp_max_c)} / {temp(d.temp_min_c)}
                      </td>
                      <td className="py-0.5 text-right">rain {pct(d.precipitation_probability_pct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {f.provider}
            {f.fetched_at ? `, ${formatHarare(f.fetched_at)}` : ""}
          </p>
        </div>
      )}
      {f ? (
        <p className="flex flex-wrap items-center gap-1 text-xs">
          <MapPinIcon aria-hidden="true" className="size-3.5" />
          {f.location.lat}, {f.location.lon}
          {f.location.source === "base_camp" ? <span className="font-semibold">· please confirm</span> : null}
        </p>
      ) : null}
      {latest ? (
        <div className="flex flex-col gap-1 border-t pt-2 text-sm">
          <span className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={VARIANT[latest.assessment]}>
              {latest.assessment !== "suitable" ? <TriangleAlertIcon aria-hidden="true" /> : null}
              {LABELS[latest.assessment]}
            </Badge>
            {latest.recorded_by_name}, {formatHarare(latest.recorded_at)}
          </span>
          {latest.note ? <span>{latest.note}</span> : null}
          {latest.decision ? <span>Decision: {latest.decision}</span> : null}
        </div>
      ) : (
        <p className="border-t pt-2 text-sm text-muted-foreground">No assessment yet.</p>
      )}
      {open === "assess" ? (
        <AssessmentForm date={date} shiftId={shiftId} onDone={() => setOpen(null)} />
      ) : open === "point" && f ? (
        <LocationForm location={f.location} onDone={() => setOpen(null)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <RequirePermission perm="shift.plan">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen("assess")}>
              Record an assessment
            </Button>
          </RequirePermission>
          {f?.location.source === "base_camp" ? (
            <RequirePermission perm="settings.manage">
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen("point")}>
                Confirm the point
              </Button>
            </RequirePermission>
          ) : null}
        </div>
      )}
    </SectionCard>
  );
}
