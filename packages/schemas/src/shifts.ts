import { z } from "zod";
import { Id, IsoDate, IsoDateTime, PageParams } from "./common";
import { PersonRef } from "./attendance";

// CONTRACT-PROPOSAL (CQ-49): day 06:00–18:00 and night 18:00–06:00 (Harare). A night shift belongs
// to the date it starts (ADD-10).
export const SHIFT_KINDS = ["day", "night"] as const;
export const ShiftKind = z.enum(SHIFT_KINDS);
export type ShiftKind = z.infer<typeof ShiftKind>;

// CONTRACT-PROPOSAL (CQ-49): the Project Manager's target for one section (ADD-17).
export const SectionTarget = z.object({ section_id: Id, target_t: z.number().nonnegative() });
export type SectionTarget = z.infer<typeof SectionTarget>;

// CONTRACT-PROPOSAL (CQ-55): #40, mines run without fixed hours. Each section's actual start
// (POST /shifts/{id}/start) and end (recorded when the section's shift is closed).
export const SectionHours = z.object({
  section_id: Id,
  started_at: IsoDateTime.nullable(),
  started_by_name: z.string().nullable(),
  ended_at: IsoDateTime.nullable(),
  ended_by_name: z.string().nullable(),
});
export type SectionHours = z.infer<typeof SectionHours>;

export const Shift = z.object({
  id: Id,
  date: IsoDate,
  kind: ShiftKind,
  starts_at: IsoDateTime,
  ends_at: IsoDateTime,
  site_id: Id,
  section_ids: z.array(Id),
  target_t: z.number().nonnegative().nullish(),
  section_targets: z.array(SectionTarget),
  targets_set_by_name: z.string().nullish(),
  targets_set_at: IsoDateTime.nullish(),
  notes: z.string().nullish(),
  planned_by_name: z.string(),
  section_hours: z.array(SectionHours).optional(),
});
export type Shift = z.infer<typeof Shift>;

// CONTRACT-PROPOSAL (CQ-49): supervisors plan their own sections into a day or night shift. When
// another supervisor already planned it, their sections are added. Targets are set separately.
export const CreateShiftRequest = z.object({
  date: IsoDate,
  kind: ShiftKind.optional(),
  section_ids: z.array(Id).min(1),
  notes: z.string().optional(),
  // CONTRACT-PROPOSAL (CQ-55): #40, the planned start and finish (default: the kind's usual hours).
  starts_at: IsoDateTime.optional(),
  ends_at: IsoDateTime.optional(),
});
export type CreateShiftRequest = z.infer<typeof CreateShiftRequest>;

// CONTRACT-PROPOSAL (CQ-55): POST /shifts/{id}/start (shift.close) → Shift. Once per section.
export const StartShiftRequest = z.object({ section_id: Id, started_at: IsoDateTime });
export type StartShiftRequest = z.infer<typeof StartShiftRequest>;

// CONTRACT-PROPOSAL (CQ-49): PUT /shifts/{id}/targets (shift.target, the Project Manager).
export const SetShiftTargetsRequest = z.object({
  target_t: z.number().nonnegative().optional(),
  section_targets: z.array(SectionTarget),
});
export type SetShiftTargetsRequest = z.infer<typeof SetShiftTargetsRequest>;

// CONTRACT-PROPOSAL (CQ-49): GET /shifts/{id}/on-duty (ADD-16). The supervisor's absent/leave mark wins;
// lateness counts from the shift start (10 min grace).
export const ON_DUTY_STATUSES = ["working", "late", "not_clocked_in", "finished", "absent", "leave"] as const;
export const OnDutyStatus = z.enum(ON_DUTY_STATUSES);
export type OnDutyStatus = z.infer<typeof OnDutyStatus>;
export const OnDutyRow = z.object({
  employee: PersonRef,
  section_id: Id.nullable(),
  job: z.string().nullable(),
  status: OnDutyStatus,
  clock_in_at: IsoDateTime.nullable(),
  clock_out_at: IsoDateTime.nullable(),
  late_by_min: z.number().int().nullable(),
});
export type OnDutyRow = z.infer<typeof OnDutyRow>;

// CONTRACT-PROPOSAL: filters for GET /shifts are not listed; proposed date range + paging.
export const ShiftListParams = PageParams.extend({
  from: IsoDate.optional(),
  to: IsoDate.optional(),
});
export type ShiftListParams = z.infer<typeof ShiftListParams>;

// CONTRACT-PROPOSAL: GET /sections. The contract has section ids everywhere but no names.
export const Section = z.object({
  id: Id,
  name: z.string(),
  supervisor_name: z.string().nullish(),
  // CONTRACT-PROPOSAL (CQ-55): who takes over a handover is chosen by id (ADD-20).
  supervisor_id: Id.nullish(),
});
export type Section = z.infer<typeof Section>;
