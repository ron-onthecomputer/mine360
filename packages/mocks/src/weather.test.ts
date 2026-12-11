import { ProblemDetails, SiteLocation, WeatherAssessment, WeatherForecast } from "@mine360/schemas";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { useMockApi, type CallResult } from "./test/harness";

/** additions.md Phase 9 (CQ-79): the same rules as backend/tests/test_weather.py. Seed day 26 Nov. */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);

describe("weather (ADD-79)", () => {
  it("gives a forecast marked simulated in the demo, for the base camp until the point is confirmed", async () => {
    const boss = await login("boss");
    const forecast = WeatherForecast.parse((await call("GET", "/weather/forecast", { token: boss })).body);
    expect(forecast).toMatchObject({ available: true, simulated: true, location: { source: "base_camp", lat: -17.1, lon: 31.05 }, period_from: "2026-11-26" });
    expect(forecast.days).toHaveLength(7); // additions.md §L: a seven-day forecast
  });

  it("lets a Site manager confirm the point and record an assessment with a decision; caution needs a note", async () => {
    const manager = await login("manager");
    const point = SiteLocation.parse((await call("PUT", "/weather/location", { token: manager, body: { lat: -17.0921, lon: 31.0617 } })).body);
    const noNote = await call("POST", "/weather/assessments", { token: manager, body: { date: "2026-11-26", assessment: "caution" } });
    const made = await call("POST", "/weather/assessments", {
      token: manager,
      body: { date: "2026-11-26", shift_id: "shf_2026_11_26", assessment: "not_suitable", note: "Lightning over the north pit", decision: "Stop the pit until 15:00" },
    });
    const wrongShift = await call("POST", "/weather/assessments", { token: manager, body: { date: "2026-11-26", shift_id: "shf_2026_11_25", assessment: "suitable" } });
    const byBoss = await call("POST", "/weather/assessments", { token: await login("boss"), body: { date: "2026-11-26", assessment: "suitable" } });
    const list = z.array(WeatherAssessment).parse((await call("GET", "/weather/assessments?date=2026-11-26", { token: manager })).body);

    expect(point).toMatchObject({ source: "confirmed", confirmed_by_name: "Tatenda Moyo" });
    expect(problemOf(noNote).errors?.[0]?.field).toBe("note");
    expect(WeatherAssessment.parse(made.body)).toMatchObject({ assessment: "not_suitable", decision: "Stop the pit until 15:00", recorded_by_name: "Tatenda Moyo" });
    expect(problemOf(wrongShift).errors?.[0]?.field).toBe("shift_id");
    expect(byBoss.status).toBe(403);
    expect(list.map((a) => a.assessment)).toEqual(["not_suitable", "suitable"]);
  });
});
