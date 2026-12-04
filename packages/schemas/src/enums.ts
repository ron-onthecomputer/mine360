import { z } from "zod";

/** Enums listed in the "Enums" section of docs/api-contract.md. */

export const TIME_SOURCES = ["manual", "camera", "gps", "system"] as const;
export const TimeSource = z.enum(TIME_SOURCES);
export type TimeSource = z.infer<typeof TimeSource>;

export const DEPLOYMENT_STATUSES = [
  "released",
  "departed",
  "working",
  "paused",
  "finished",
  "returned",
  "cancelled",
] as const;
export const DeploymentStatus = z.enum(DEPLOYMENT_STATUSES);
export type DeploymentStatus = z.infer<typeof DeploymentStatus>;

export const MEASUREMENT_STATUSES = ["measured", "not_yet_available", "not_measurable"] as const;
export const MeasurementStatus = z.enum(MEASUREMENT_STATUSES);
export type MeasurementStatus = z.infer<typeof MeasurementStatus>;

export const ESTIMATE_KINDS = ["expected", "camera_estimate", "gps_estimate", "forecast", "measured"] as const;
export const EstimateKind = z.enum(ESTIMATE_KINDS);
export type EstimateKind = z.infer<typeof EstimateKind>;

export const ROLES = [
  "boss",
  "project_manager",
  "supervisor",
  "employee",
  "storekeeper",
  "cashier",
  "platform_admin",
] as const;
export const Role = z.enum(ROLES);
export type Role = z.infer<typeof Role>;

export const VEHICLE_STATES = ["off", "idle", "travelling", "working", "paused", "stale"] as const;
export const VehicleState = z.enum(VEHICLE_STATES);
export type VehicleState = z.infer<typeof VehicleState>;
