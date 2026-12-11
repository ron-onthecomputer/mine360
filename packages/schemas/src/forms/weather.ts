import { z } from "zod";
import { WeatherAssessmentValue } from "../weather";

/** ADD-79: the Site manager's assessment; caution or not suitable needs a note. */
export const WeatherAssessmentForm = z
  .object({
    assessment: WeatherAssessmentValue,
    note: z.string().trim().max(300).optional(),
    decision: z.string().trim().max(300).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.assessment !== "suitable" && !v.note?.trim()) ctx.addIssue({ code: "custom", path: ["note"], message: "Say what you see (rain, flooding, lightning…)" });
  });
export type WeatherAssessmentForm = z.infer<typeof WeatherAssessmentForm>;

/** ADD-79: confirm or correct the forecast point (decimal degrees). */
export const SiteLocationForm = z.object({
  lat: z.string().trim().regex(/^-?\d{1,2}(\.\d{1,6})?$/, "Latitude, e.g. -17.1").refine((v) => Math.abs(Number(v)) <= 90, "Between -90 and 90"),
  lon: z.string().trim().regex(/^-?\d{1,3}(\.\d{1,6})?$/, "Longitude, e.g. 31.05").refine((v) => Math.abs(Number(v)) <= 180, "Between -180 and 180"),
});
export type SiteLocationForm = z.infer<typeof SiteLocationForm>;
