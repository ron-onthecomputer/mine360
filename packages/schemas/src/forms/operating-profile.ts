import { z } from "zod";
import { CreateEquipmentRequest, CreateOperatingProfileRequest } from "../equipment";
import { formNumber, LocalDateTime } from "./shared";

/** An optional number field: empty (NaN from valueAsNumber) means "not given". */
const optionalNumber = (check: z.ZodNumber) =>
  z.preprocess((v) => (typeof v === "number" && Number.isNaN(v) ? undefined : v), check.optional());

/**
 * "New version" of a machine's operating figures. Versions are never edited in place: each save
 * adds one, valid from a time after the current version. The tank size must match the register;
 * if it does not, the server answers TANK_MISMATCH and the Project Manager resolves it (INV-04).
 */
export const OperatingProfileForm = CreateOperatingProfileRequest.extend({
  valid_from: LocalDateTime,
  tank_capacity_l: formNumber("Enter the tank size").pipe(z.number().positive("More than 0 L")),
  bucket_size_m3: optionalNumber(z.number().positive("More than 0 m³").max(30, "Check the bucket size")),
  typical_fill_pct: optionalNumber(z.number().min(1, "1–100 %").max(100, "1–100 %")),
  travel_fuel_l_per_km: formNumber("Enter the travel fuel use").pipe(z.number().nonnegative("0 or more")),
  travel_speed_kmh: formNumber("Enter the travel speed").pipe(z.number().positive("More than 0 km/h").max(120, "Check the speed")),
  working_fuel_l_per_h: formNumber("Enter the working fuel use").pipe(z.number().nonnegative("0 or more")),
  idle_fuel_l_per_h: formNumber("Enter the idle fuel use").pipe(z.number().nonnegative("0 or more")),
  normal_cycle_s: optionalNumber(z.number().positive("More than 0 s")),
  min_reserve_l: formNumber("Enter the reserve").pipe(z.number().nonnegative("0 or more")),
  material_density_t_per_m3: optionalNumber(z.number().positive("More than 0 t/m³").max(5, "Check the density")),
  figures_source: z.string().trim().min(3, "Say where the figures come from (e.g. manufacturer sheet, 3 test shifts)"),
  /** Local time of the current version's valid_from: the new one must start after it. */
  not_before: LocalDateTime.optional(),
}).superRefine((v, ctx) => {
  if (Number.isFinite(v.min_reserve_l) && Number.isFinite(v.tank_capacity_l) && v.min_reserve_l >= v.tank_capacity_l) {
    ctx.addIssue({ code: "custom", path: ["min_reserve_l"], message: "Must be less than the tank size" });
  }
  if (v.not_before && v.valid_from && v.valid_from <= v.not_before) {
    ctx.addIssue({ code: "custom", path: ["valid_from"], message: "Must be after the current version's start" });
  }
});
export type OperatingProfileForm = z.input<typeof OperatingProfileForm>;
export type OperatingProfileFormValues = z.output<typeof OperatingProfileForm>;

/** Register a machine (ADD-23). The code is stored upper-case; the section defaults to the supervisor's own. */
export const RegisterEquipmentForm = CreateEquipmentRequest.extend({
  tank_capacity_l: formNumber("Enter the tank size").pipe(z.number().positive("More than 0 L").max(100_000, "Check the tank size")),
  make_model: z.string().trim().max(80, "At most 80 characters"),
  section_id: z.string().min(1, "Choose a section"),
  /** ADD-50: a tipper's designed carry capacity (t); NaN when empty. Required for tippers. */
  designed_capacity_t: z.union([z.number(), z.nan()]).optional(),
}).superRefine((v, ctx) => {
  const capacity = v.designed_capacity_t;
  const given = capacity !== undefined && Number.isFinite(capacity);
  if (v.category === "tipper" && !given) {
    ctx.addIssue({ code: "custom", path: ["designed_capacity_t"], message: "Enter how many tonnes a full load carries" });
  } else if (given && (capacity <= 0 || capacity > 100)) {
    ctx.addIssue({ code: "custom", path: ["designed_capacity_t"], message: "Between 0 and 100 t" });
  }
});
export type RegisterEquipmentForm = z.input<typeof RegisterEquipmentForm>;
export type RegisterEquipmentFormValues = z.output<typeof RegisterEquipmentForm>;
