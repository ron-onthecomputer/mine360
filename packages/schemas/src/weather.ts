import { z } from "zod";
import { Id, IsoDate, IsoDateTime, Latitude, Longitude } from "./common";

/* ------------------------------------------------------------------------------------------ */
/* Weather (ADD-79), additions.md Phase 9. CONTRACT-PROPOSAL (CQ-79)                            */
/* ------------------------------------------------------------------------------------------ */

/**
 * The point the forecast is for. Until a Site manager confirms it, it is the base camp on the site
 * map and the screen says "please confirm".
 */
export const SiteLocation = z.object({
  lat: Latitude,
  lon: Longitude,
  source: z.enum(["base_camp", "confirmed"]),
  confirmed_by_name: z.string().nullable(),
  confirmed_at: IsoDateTime.nullable(),
});
export type SiteLocation = z.infer<typeof SiteLocation>;

// CONTRACT-PROPOSAL (CQ-79): PUT /weather/location (settings.manage) confirms or corrects the point.
export const ConfirmSiteLocationRequest = z.object({ lat: Latitude, lon: Longitude });
export type ConfirmSiteLocationRequest = z.infer<typeof ConfirmSiteLocationRequest>;

export const ForecastDay = z.object({
  date: IsoDate,
  temp_min_c: z.number().nullable(),
  temp_max_c: z.number().nullable(),
  precipitation_mm: z.number().nonnegative().nullable(),
  precipitation_probability_pct: z.number().min(0).max(100).nullable(),
  wind_max_kmh: z.number().nonnegative().nullable(),
});
export type ForecastDay = z.infer<typeof ForecastDay>;

/**
 * GET /weather/forecast. Called by the server, never the browser, and cached for an hour. With no
 * provider or a failed call: available false and the reason; planning still works. Always a forecast
 * (an estimate), never a fact.
 */
// CONTRACT-PROPOSAL (CQ-79)
export const WeatherForecast = z.object({
  available: z.boolean(),
  provider: z.string().nullable(),
  /** True for the demo's made-up forecast (INV-25). */
  simulated: z.boolean(),
  location: SiteLocation,
  fetched_at: IsoDateTime.nullable(),
  period_from: IsoDate.nullable(),
  period_to: IsoDate.nullable(),
  reason: z.string().nullable(),
  days: z.array(ForecastDay),
});
export type WeatherForecast = z.infer<typeof WeatherForecast>;

export const WEATHER_ASSESSMENTS = ["suitable", "caution", "not_suitable"] as const;
export const WeatherAssessmentValue = z.enum(WEATHER_ASSESSMENTS);
export type WeatherAssessmentValue = z.infer<typeof WeatherAssessmentValue>;

/** ADD-79: the Site manager's own look at the weather, and what they decided. Nothing is cancelled automatically. */
export const WeatherAssessment = z.object({
  id: Id,
  date: IsoDate,
  shift_id: Id.nullable(),
  assessment: WeatherAssessmentValue,
  note: z.string().nullable(),
  /** What the Site manager decided (e.g. "Start an hour later"), recorded with the assessment. */
  decision: z.string().nullable(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type WeatherAssessment = z.infer<typeof WeatherAssessment>;

export const WeatherAssessmentParams = z.object({ date: IsoDate });
export type WeatherAssessmentParams = z.infer<typeof WeatherAssessmentParams>;

// CONTRACT-PROPOSAL (CQ-79): POST /weather/assessments (shift.plan). Caution or not suitable needs a note.
export const CreateWeatherAssessmentRequest = z.object({
  date: IsoDate,
  shift_id: Id.optional(),
  assessment: WeatherAssessmentValue,
  note: z.string().trim().max(300).optional(),
  decision: z.string().trim().max(300).optional(),
});
export type CreateWeatherAssessmentRequest = z.infer<typeof CreateWeatherAssessmentRequest>;
