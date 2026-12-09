import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-none border border-transparent px-2 py-0.5 text-xs font-medium touch:h-6 touch:text-sm whitespace-nowrap transition-colors focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        destructive:
          "border-destructive/40 bg-danger-soft text-danger-soft-foreground [a]:hover:bg-danger-soft/80",
        success:
          "border-success/40 bg-success-soft text-success-soft-foreground",
        warning:
          "border-warning/40 bg-warning-soft text-warning-soft-foreground",
        info: "border-info/40 bg-info-soft text-info-soft-foreground",
        // Sections and work areas (Ref 2 "Section 9" chips). Fill only, with its own foreground.
        sage: "bg-accent-sage text-accent-sage-foreground",
        outline:
          "border-input text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
        // Evidence sources (INV-02, MASTER §2.2): machine evidence is solid; manual is an outline
        // with a dashed border so it can never pass for a camera confirmation.
        "source-camera": "bg-source-camera text-on-solid",
        "source-gps": "bg-source-gps text-on-solid",
        "source-manual":
          "border-dashed border-source-manual bg-transparent text-source-manual",
        "source-system":
          "border-source-system bg-transparent text-source-system",
        // Estimate kinds (INV-11): measured is solid; estimates are outlined; forecast is dashed.
        "estimate-expected":
          "border-estimate-expected bg-transparent text-estimate-expected",
        "estimate-camera":
          "border-estimate-camera bg-transparent text-estimate-camera",
        "estimate-gps": "border-estimate-gps bg-transparent text-estimate-gps",
        "estimate-forecast":
          " border-estimate-forecast bg-transparent text-estimate-forecast",
        "estimate-measured": "bg-estimate-measured text-on-solid",
        // INV-25: simulated and not-yet-built features are labelled.
        simulated: "border-simulated bg-transparent text-simulated",
        roadmap:
          "border-dashed border-muted-foreground bg-transparent text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span";

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
