import { NeedsConnectionButton, SaveStateIndicator, type SaveState } from "./feedback";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { LoaderCircleIcon } from "lucide-react";
import { useRef, type FormEventHandler, type ReactNode } from "react";

export interface ActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  submitLabel: string;
  /** Destructive actions (cancel) use the destructive button. */
  destructive?: boolean;
  onSubmit: FormEventHandler<HTMLFormElement>;
  isSubmitting: boolean;
  state: SaveState;
  failure: string | null;
  children: ReactNode;
}

/**
 * Dialog form for one lifecycle action. Needs the server (INV-23): the submit button says "Needs
 * connection" offline; a failure stays visible with Retry, which resends the same submission.
 */
export function ActionDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  destructive,
  onSubmit,
  isSubmitting,
  state,
  failure,
  children,
}: ActionDialogProps) {
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {children}
          {state === "failed" || state === "saving" ? (
            <SaveStateIndicator
              state={state}
              error={failure}
              // Resubmits the same values: same payload, same Idempotency-Key (INV-09).
              onRetry={() => formRef.current?.requestSubmit()}
            />
          ) : null}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <NeedsConnectionButton type="submit" variant={destructive ? "destructive" : "default"} disabled={isSubmitting}>
              {isSubmitting ? (
                <>
                  <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
                  Saving…
                </>
              ) : (
                submitLabel
              )}
            </NeedsConnectionButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
