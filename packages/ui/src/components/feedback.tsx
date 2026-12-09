import {
  CheckIcon,
  InboxIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
  WifiOffIcon,
  type LucideIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useOnlineStatus } from "../hooks/use-online-status";
import { cn } from "../lib/utils";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";

/* ------------------------------------------------------------------------------------------ */
/* NeedsConnectionButton (INV-23)                                                             */
/* ------------------------------------------------------------------------------------------ */

export interface NeedsConnectionButtonProps extends ComponentProps<
  typeof Button
> {
  /** Force the offline state (tests, or a known-unreachable server). Default: navigator.onLine. */
  offline?: boolean;
}

/**
 * A button for actions that need the server (deployment actions, attendance, approvals). Offline
 * it is disabled and says "Needs connection" instead of hiding (MASTER §9). Never optimistic.
 */
export function NeedsConnectionButton({
  offline,
  disabled,
  children,
  className,
  ...props
}: NeedsConnectionButtonProps) {
  const online = useOnlineStatus();
  const isOffline = offline ?? !online;
  return (
    <Button
      disabled={disabled || isOffline}
      data-offline={isOffline || undefined}
      className={className}
      {...props}
    >
      {isOffline ? (
        <>
          <WifiOffIcon aria-hidden="true" />
          Needs connection
        </>
      ) : (
        children
      )}
    </Button>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* SaveStateIndicator (INV-23: Saving… / Saved / Not saved – Retry)                           */
/* ------------------------------------------------------------------------------------------ */

/** Same names as useIdempotentSubmit's SubmitState in @mine360/api-client. */
export type SaveState = "idle" | "saving" | "saved" | "failed";

export interface SaveStateIndicatorProps {
  state: SaveState;
  /** Retries the same submission (the caller reuses its Idempotency-Key, INV-09). */
  onRetry?: () => void;
  /** Why it was not saved, e.g. the server's message. */
  error?: string | null;
  className?: string;
}

export function SaveStateIndicator({
  state,
  onRetry,
  error,
  className,
}: SaveStateIndicatorProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("flex min-h-control items-center gap-2 text-sm", className)}
    >
      {state === "saving" && (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <LoaderCircleIcon
            aria-hidden="true"
            className="size-4 animate-spin"
          />
          Saving…
        </span>
      )}
      {state === "saved" && (
        <span className="flex items-center gap-1.5 font-semibold text-success-soft-foreground">
          <CheckIcon aria-hidden="true" className="size-4" />
          Saved
        </span>
      )}
      {state === "failed" && (
        <span className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-danger-soft px-2 py-1 text-danger-soft-foreground">
          <TriangleAlertIcon aria-hidden="true" className="size-4" />
          <span className="font-semibold">Not saved</span>
          {error ? <span>{error}</span> : null}
          {onRetry ? (
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
              <RotateCcwIcon aria-hidden="true" />
              Retry
            </Button>
          ) : null}
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* EmptyState and ErrorState                                                                  */
/* ------------------------------------------------------------------------------------------ */

export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  /** e.g. a primary action or a RoadmapBadge. */
  children?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon: Icon = InboxIcon,
  children,
  className,
}: EmptyStateProps) {
  return (
    <section
      aria-label={title}
      className={cn(
        "flex flex-col items-center gap-3  border border-dashed border-input bg-card px-6 py-10 text-center",
        className,
      )}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-muted">
        <Icon aria-hidden="true" className="size-6 text-muted-foreground" />
      </span>
      <h2 className="text-base font-medium">{title}</h2>
      {description ? (
        <p className="max-w-prose text-sm text-muted-foreground">
          {description}
        </p>
      ) : null}
      {children}
    </section>
  );
}

export interface ErrorStateProps {
  title?: string;
  /** The error message to show, e.g. ProblemError.detail. */
  message?: string | null;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({
  title = "This could not be loaded",
  message,
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <Alert variant="destructive" className={className}>
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        {message ? (
          <p>{message}</p>
        ) : (
          <p>Check your connection and try again.</p>
        )}
        {onRetry ? (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RotateCcwIcon aria-hidden="true" />
            Retry
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* PageHeader (StatCard lives in ./stat/stat-card)                                                                               */
/* ------------------------------------------------------------------------------------------ */

export interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  /** Badges next to the title (e.g. SimulatedBadge). */
  badges?: ReactNode;
  /** Period selector and the page's one primary action. */
  actions?: ReactNode;
  className?: string;
}

/** The page's single h1 (focus target on route change, MASTER §8). */
export function PageHeader({
  title,
  description,
  badges,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex flex-wrap items-end justify-between gap-3",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            tabIndex={-1}
            className="text-2xl font-medium tracking-tight outline-none focus-visible:outline-3 lg:text-3xl"
          >
            {title}
          </h1>
          {badges}
        </div>
        {description ? (
          <p className="max-w-prose text-sm text-muted-foreground touch:text-base">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}

/** Banner shown while offline in field apps. */
export function OfflineBanner({ className }: { className?: string }) {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <Alert variant="info" className={className}>
      <WifiOffIcon aria-hidden="true" />
      <AlertTitle>You are offline</AlertTitle>
      <AlertDescription>
        Actions that need the server show "Needs connection" until you are back
        online.
      </AlertDescription>
    </Alert>
  );
}
