import type { ReactNode } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "./ui/field";

export interface FormRowProps {
  id: string;
  label: string;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
}

/** A labelled field with optional help text and its error, linked for screen readers (use fieldAria on the control). */
export function FormRow({ id, label, error, hint, children }: FormRowProps) {
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </Field>
  );
}
