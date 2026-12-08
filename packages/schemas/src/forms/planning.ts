import { z } from "zod";
import { ExcavatorTaskKind, OreGradeLabel } from "../planning";
import { formNumber, LocalDateTime } from "./shared";

/** ADD-43: the geologist's grading of a work area, entered by the Site manager. Rock % is worked out. */
export const OreGradingForm = z.object({
  work_area_id: z.string().min(1, "Choose the work area"),
  sand_pct: formNumber("Enter the sand %").refine((n) => n >= 0 && n <= 100, "Between 0 and 100"),
  grade_g_per_t: formNumber("Enter the grade").refine((n) => n >= 0, "Cannot be negative"),
  label: OreGradeLabel,
  geologist_name: z.string().trim().min(1, "Who graded it?"),
  note: z.string().trim().max(500, "Keep it under 500 characters").optional(),
});
export type OreGradingForm = z.infer<typeof OreGradingForm>;

const amount = (message: string) => formNumber(message).refine((n) => n >= 0, "Cannot be negative");

/**
 * ADD-44, ADD-51: the day's plan. Fuel, oil and grease per machine; tonnes per work area. Each
 * machine and each area once; at least one line. Tonnes may be prefilled as a Preview from the
 * litres × the site's baseline t/L; the server's totals are the figures shown after saving.
 */
export const DailyPlanForm = z
  .object({
    note: z.string().trim().max(500, "Keep it under 500 characters").optional(),
    fuel_lines: z.array(
      z.object({
        equipment_id: z.string().min(1, "Choose the machine"),
        fuel_l: amount("Enter the fuel (L)"),
        oil_l: amount("Enter the oil (L)"),
        grease_kg: amount("Enter the grease (kg)"),
      }),
    ),
    area_lines: z.array(
      z.object({
        work_area_id: z.string().min(1, "Choose the work area"),
        planned_t: formNumber("Enter the tonnes").refine((n) => n > 0, "More than 0"),
      }),
    ),
  })
  .superRefine((value, ctx) => {
    if (value.fuel_lines.length === 0 && value.area_lines.length === 0) {
      ctx.addIssue({ code: "custom", path: ["area_lines"], message: "Plan at least one machine or work area" });
    }
    const seenMachines = new Set<string>();
    value.fuel_lines.forEach((line, i) => {
      if (line.equipment_id && seenMachines.has(line.equipment_id)) {
        ctx.addIssue({ code: "custom", path: ["fuel_lines", i, "equipment_id"], message: "Already planned" });
      }
      seenMachines.add(line.equipment_id);
      if (line.fuel_l === 0 && line.oil_l === 0 && line.grease_kg === 0) {
        ctx.addIssue({ code: "custom", path: ["fuel_lines", i, "fuel_l"], message: "Plan some fuel, oil or grease" });
      }
    });
    const seenAreas = new Set<string>();
    value.area_lines.forEach((line, i) => {
      if (line.work_area_id && seenAreas.has(line.work_area_id)) {
        ctx.addIssue({ code: "custom", path: ["area_lines", i, "work_area_id"], message: "Already planned" });
      }
      seenAreas.add(line.work_area_id);
    });
  });
export type DailyPlanForm = z.infer<typeof DailyPlanForm>;

/**
 * ADD-48: the excavator's tasks, each in a from–to window inside the deployment's planned hours,
 * in order and not overlapping. "Other" says what. The server is the authority (INV-07).
 */
export const TaskPlanForm = z
  .object({
    /** The deployment's planned start and finish (local), for the window checks. */
    window_from: LocalDateTime,
    window_to: LocalDateTime,
    tasks: z.array(
      z.object({
        kind: ExcavatorTaskKind,
        other_text: z.string().trim().max(120, "Keep it short").optional(),
        from_at: LocalDateTime,
        to_at: LocalDateTime,
      }),
    ),
  })
  .superRefine((value, ctx) => {
    value.tasks.forEach((task, i) => {
      if (task.kind === "other" && !task.other_text?.trim()) {
        ctx.addIssue({ code: "custom", path: ["tasks", i, "other_text"], message: "Say what the task is" });
      }
      if (task.to_at <= task.from_at) ctx.addIssue({ code: "custom", path: ["tasks", i, "to_at"], message: "Must end after it starts" });
      if (task.from_at < value.window_from) ctx.addIssue({ code: "custom", path: ["tasks", i, "from_at"], message: "Before the planned start" });
      if (task.to_at > value.window_to) ctx.addIssue({ code: "custom", path: ["tasks", i, "to_at"], message: "After the planned finish" });
      const previous = value.tasks[i - 1];
      if (previous && task.from_at < previous.to_at) {
        ctx.addIssue({ code: "custom", path: ["tasks", i, "from_at"], message: "Overlaps the task before" });
      }
    });
  });
export type TaskPlanForm = z.infer<typeof TaskPlanForm>;
