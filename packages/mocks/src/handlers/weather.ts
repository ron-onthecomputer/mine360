import { ConfirmSiteLocationRequest, CreateWeatherAssessmentRequest, IsoDate, type ForecastDay, type WeatherForecast } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { addDays, harareDate } from "../clock";
import { parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";

const READERS = ["overview.view", "shift.view", "executive.view"] as const;

/**
 * The mocks never call a weather service: the demo shows a made-up forecast marked simulated (INV-25).
 * The backend calls Open-Meteo (app/modules/weather).
 */
function simulatedDays(today: string): ForecastDay[] {
  // additions.md §L: seven days, like the backend's Open-Meteo request.
  const days: [number, number, number, number, number][] = [
    [16, 29, 0, 10, 14],
    [17, 27, 4.2, 60, 22],
    [15, 26, 12.5, 85, 30],
    [15, 27, 6.1, 55, 24],
    [16, 28, 0.8, 20, 18],
    [17, 30, 0, 5, 12],
    [17, 31, 0, 5, 10],
  ];
  return days.map(([min, max, rain, prob, wind], i) => ({
    date: addDays(today, i), temp_min_c: min, temp_max_c: max, precipitation_mm: rain, precipitation_probability_pct: prob, wind_max_kmh: wind,
  }));
}

/** additions.md Phase 9 (CQ-79): the site's forecast point, the forecast, and the Site manager's assessments (ADD-79). */
export function weatherHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/weather/location", { permission: [...READERS] }, ({ ctx }) => ok(ctx.db().siteLocation)),

    r.put("/weather/location", { permission: "settings.manage" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(ConfirmSiteLocationRequest, body);
      db.siteLocation = { lat: input.lat, lon: input.lon, source: "confirmed", confirmed_by_name: user.person.name, confirmed_at: ctx.clock().toISOString() };
      return ok(db.siteLocation);
    }),

    r.get("/weather/forecast", { permission: [...READERS] }, ({ ctx }) => {
      const db = ctx.db();
      const today = harareDate(ctx.clock());
      const days = simulatedDays(today);
      const forecast: WeatherForecast = {
        available: true, provider: "Simulated (demo)", simulated: true, location: db.siteLocation, fetched_at: ctx.clock().toISOString(),
        period_from: today, period_to: days.at(-1)?.date ?? today, reason: null, days,
      };
      return ok(forecast);
    }),

    r.get("/weather/assessments", { permission: [...READERS] }, ({ ctx, url }) => {
      const date = url.searchParams.get("date") ?? harareDate(ctx.clock());
      if (!IsoDate.safeParse(date).success) throw problem("VALIDATION_ERROR", "Give the date.", [{ field: "date", message: "YYYY-MM-DD" }]);
      return ok(ctx.db().weatherAssessments.filter((a) => a.date === date).sort((a, b) => b.recorded_at.localeCompare(a.recorded_at)));
    }),

    // ADD-79: weather can suggest a change; the Site manager decides and that decision is recorded.
    r.post("/weather/assessments", { permission: "shift.plan" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateWeatherAssessmentRequest, body);
      if (input.shift_id && !db.shifts.some((s) => s.id === input.shift_id && s.date === input.date)) {
        throw problem("VALIDATION_ERROR", "No such shift that day.", [{ field: "shift_id", message: "No such shift that day" }]);
      }
      if (input.assessment !== "suitable" && !input.note?.trim()) {
        throw problem("VALIDATION_ERROR", "Say what you see.", [{ field: "note", message: "Say what you see (rain, flooding, lightning…)" }]);
      }
      const row = {
        id: ctx.newId("wa"), date: input.date, shift_id: input.shift_id ?? null, assessment: input.assessment, note: input.note?.trim() || null,
        decision: input.decision?.trim() || null, recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(),
      };
      db.weatherAssessments.push(row);
      return created(row);
    }),
  ];
}
