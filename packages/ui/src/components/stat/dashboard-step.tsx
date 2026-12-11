import { useId, type ReactNode } from "react";

/** One numbered step of a dashboard (ADD-82, ADD-83): the order the work or the questions come in. */
export function DashboardStep({ step, title, description, id, children }: { step: number; title: string; description?: ReactNode; id?: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} id={id} className="flex scroll-mt-20 flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id={titleId} className="flex items-center gap-2 text-lg font-semibold">
          <span aria-hidden="true" className="inline-flex size-7 items-center justify-center bg-foreground text-sm text-background tabular-nums">
            {step}
          </span>
          {title}
        </h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}
