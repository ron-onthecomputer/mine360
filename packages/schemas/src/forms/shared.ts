import { z } from "zod";

/** <input type="datetime-local"> value in Africa/Harare: "2026-11-26T07:00". Converted to UTC on send. */
export const LocalDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time");

/** A number field (React Hook Form `valueAsNumber` gives NaN when empty). */
export const formNumber = (message = "Enter a number") =>
  z.number({ error: message }).refine((n) => Number.isFinite(n), message);

/**
 * Client-side order check (INV-07). `not_before` is the earlier event's local time; the server
 * stays the authority and its SEQUENCE_VIOLATION is mapped back to the field.
 */
export const OrderContext = z.object({
  not_before: LocalDateTime.optional(),
  /** e.g. "departure (07:18)", used in the message. */
  not_before_label: z.string().optional(),
});

export function checkOrder(
  value: { not_before?: string; not_before_label?: string },
  field: string,
  time: string,
  ctx: z.RefinementCtx,
): void {
  if (value.not_before && time && time < value.not_before) {
    ctx.addIssue({
      code: "custom",
      path: [field],
      message: `Cannot be before the ${value.not_before_label ?? "previous step"}`,
    });
  }
}
