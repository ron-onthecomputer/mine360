import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  type LucideIcon,
} from "lucide-react";
import { useId, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/utils";
import { Card } from "../ui/card";

export interface SectionCardProps {
  title: string;
  icon?: LucideIcon;
  /** Right side of the header: a "See all" link, a "…" menu or a badge. Not used together with `to`. */
  action?: ReactNode;
  /**
   * The evidence this card opens (SCP-02). The title becomes a link that covers the whole card;
   * controls inside the body stay clickable above it. For several evidence links use `footer`.
   */
  to?: string;
  /** Accessible name of the link when the title alone is not enough. */
  linkLabel?: string;
  description?: ReactNode;
  /** Evidence links under the body (SCP-02), e.g. <EvidenceLink>s. */
  footer?: ReactNode;
  /** Emphasise a problem: soft warning or danger fill. Pair it with a word in the body (never colour alone). */
  tone?: "default" | "warning" | "danger";
  /** Heading level of the title (default h2: pages have one h1). */
  as?: "h2" | "h3";
  size?: "default" | "sm";
  id?: string;
  className?: string;
  bodyClassName?: string;
  children?: ReactNode;
}

const TONE = {
  default: "",
  warning: "bg-warning-soft text-warning-soft-foreground ring-warning/50",
  danger: "bg-danger-soft text-danger-soft-foreground ring-destructive/50",
};

/**
 * The card anatomy of MASTER.md v2 §4.5: a small icon + title on the left, an action or an arrow
 * on the right, then the body and its evidence links. It is a region named by its title, so
 * screen readers (and tests) can find it. A card with `to` is one big link to its evidence (SCP-02).
 */
export function SectionCard({
  title,
  icon: Icon,
  action,
  to,
  linkLabel,
  description,
  footer,
  tone = "default",
  as: Heading = "h2",
  size = "default",
  id,
  className,
  bodyClassName,
  children,
}: SectionCardProps) {
  const titleId = useId();
  return (
    <Card
      size={size}
      interactive={Boolean(to)}
      className={cn("relative gap-4", TONE[tone], className)}
      id={id}
      role="region"
      aria-labelledby={titleId}
      data-tone={tone === "default" ? undefined : tone}
    >
      <div className="flex items-start justify-between gap-3 px-(--card-spacing)">
        <div className="flex min-w-0 flex-col gap-1">
          <Heading
            id={titleId}
            className="flex items-center gap-2 text-sm font-medium touch:text-base"
          >
            {Icon ? (
              <Icon
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0",
                  tone === "default" && "text-muted-foreground",
                )}
              />
            ) : null}
            {to ? (
              <Link
                to={to}
                aria-label={linkLabel}
                className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </Heading>
          {description ? (
            <p
              className={cn(
                "text-sm",
                tone === "default" && "text-muted-foreground",
              )}
            >
              {description}
            </p>
          ) : null}
        </div>
        {to ? (
          <ArrowUpRightIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        ) : action ? (
          <div className="relative z-10 shrink-0">{action}</div>
        ) : null}
      </div>
      {children ? (
        // Controls in the body sit above the stretched link.
        <div
          className={cn(
            "flex flex-col gap-3 px-(--card-spacing) [&_a]:relative [&_a]:z-10 [&_button]:relative [&_button]:z-10",
            bodyClassName,
          )}
        >
          {children}
        </div>
      ) : null}
      {footer ? (
        <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 px-(--card-spacing)">
          {footer}
        </div>
      ) : null}
    </Card>
  );
}

/** A link to the records behind a figure (SCP-02): text + arrow, at least min-h-9. */
export function EvidenceLink({
  to,
  children,
  className,
}: {
  to: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "relative z-10 inline-flex min-h-9 items-center gap-1 text-sm font-medium text-accent-blue underline-offset-4 hover:underline in-data-tone:text-current in-data-tone:underline",
        className,
      )}
    >
      {children}
      <ArrowRightIcon aria-hidden="true" className="size-3.5" />
    </Link>
  );
}

/** One count in a <dl>: small label above a figure. `warn` adds a word-free emphasis only when a label already says what it is. */
export function CountStat({
  label,
  value,
  warn = false,
}: {
  label: ReactNode;
  value: ReactNode;
  warn?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        {label}
      </dt>
      <dd
        className={cn(
          "tabular text-2xl leading-none font-normal",
          warn &&
            "font-semibold text-warning-soft-foreground dark:text-warning",
        )}
      >
        {value}
      </dd>
    </div>
  );
}
