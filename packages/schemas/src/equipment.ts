import { z } from "zod";
import { Id, IsoDateTime, PageParams, PeriodParams } from "./common";

export const Equipment = z.object({
  id: Id,
  /** Permanent machine code, e.g. "EX 01" (INV-03). */
  code: z.string().min(1),
  category: z.string(),
  make_model: z.string().nullish(),
  tank_capacity_l: z.number().nonnegative(),
  status: z.string(),
  version: z.number().int(),
  // CONTRACT-PROPOSAL (CQ-52): the section the machine is based in; supervisors see their own machines.
  section_id: Id.nullish(),
  // CONTRACT-PROPOSAL (CQ-60): diesel or petrol (ADD-27).
  fuel_type: z.enum(["diesel", "petrol"]).nullish(),
  // CONTRACT-PROPOSAL (CQ-69): ADD-50 a tipper's designed carry capacity when full (t).
  designed_capacity_t: z.number().positive().nullish(),
});
export type Equipment = z.infer<typeof Equipment>;

export const EQUIPMENT_CATEGORIES = ["excavator", "loader", "tipper", "dozer", "grader", "water_bowser", "generator", "pump", "wash_plant", "other"] as const; // wash_plant: ADD-51 (CQ-68)
export const EquipmentCategory = z.enum(EQUIPMENT_CATEGORIES);
export type EquipmentCategory = z.infer<typeof EquipmentCategory>;

/** "EX 01", "TT 04": letters, digits, spaces and dashes (stored upper-case). */
export const EquipmentCode = z
  .string()
  .trim()
  .min(2, "At least 2 characters")
  .max(16, "At most 16 characters")
  .regex(/^[A-Za-z0-9][A-Za-z0-9 -]*$/, "Letters, digits, spaces and dashes only");

// CONTRACT-PROPOSAL (CQ-52): POST /equipment (equipment.add; ADD-23). A supervisor's machine starts in
// their section. An existing machine's tank size is changed by the Project Manager only (INV-04).
export const CreateEquipmentRequest = z.object({
  code: EquipmentCode,
  category: EquipmentCategory,
  make_model: z.string().optional(),
  tank_capacity_l: z.number().positive(),
  section_id: Id.optional(),
  fuel_type: z.enum(["diesel", "petrol"]).optional(),
  // CONTRACT-PROPOSAL (CQ-69): ADD-50 required for a tipper.
  designed_capacity_t: z.number().positive().max(100).optional(),
});
export type CreateEquipmentRequest = z.infer<typeof CreateEquipmentRequest>;

/** Versioned operating figures; a deployment keeps a frozen copy as its snapshot (INV-05). */
export const OperatingProfile = z.object({
  id: Id,
  equipment_id: Id,
  valid_from: IsoDateTime,
  tank_capacity_l: z.number().nonnegative(),
  bucket_size_m3: z.number().nonnegative().nullish(),
  typical_fill_pct: z.number().min(0).max(100).nullish(),
  travel_fuel_l_per_km: z.number().nonnegative(),
  travel_speed_kmh: z.number().positive(),
  working_fuel_l_per_h: z.number().nonnegative(),
  idle_fuel_l_per_h: z.number().nonnegative(),
  normal_cycle_s: z.number().positive().nullish(),
  min_reserve_l: z.number().nonnegative(),
  material_density_t_per_m3: z.number().positive().nullish(),
  figures_source: z.string(),
  checked_by_name: z.string(),
  created_at: IsoDateTime,
});
export type OperatingProfile = z.infer<typeof OperatingProfile>;

/**
 * POST /equipment/{id}/operating-profiles. The server answers TANK_MISMATCH when
 * tank_capacity_l differs from the register (INV-04).
 */
// CONTRACT-PROPOSAL: request body not spelled out; proposed = OperatingProfile minus server-set fields.
export const CreateOperatingProfileRequest = OperatingProfile.omit({
  id: true,
  equipment_id: true,
  checked_by_name: true,
  created_at: true,
}).extend({
  bucket_size_m3: z.number().nonnegative().optional(),
  typical_fill_pct: z.number().min(0).max(100).optional(),
  normal_cycle_s: z.number().positive().optional(),
  material_density_t_per_m3: z.number().positive().optional(),
});
export type CreateOperatingProfileRequest = z.infer<typeof CreateOperatingProfileRequest>;

export const EquipmentListParams = PageParams;
export type EquipmentListParams = z.infer<typeof EquipmentListParams>;

/** GET /reports/equipment?from=&to=&format=csv (CSV file; first rows state period and limit, INV-26). */
export const EquipmentReportParams = PeriodParams.extend({
  format: z.literal("csv"),
});
export type EquipmentReportParams = z.infer<typeof EquipmentReportParams>;
