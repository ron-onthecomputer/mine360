import type { DashboardSummary } from "@mine360/schemas";
import { Alert, AlertDescription, AlertTitle } from "@mine360/ui";
import { CctvIcon } from "lucide-react";

/**
 * INV-14: when a camera is offline or stale, say so plainly. Counts from that camera are
 * incomplete and no operator delay is inferred from them.
 */
export function CameraProblemBanner({ cameras }: { cameras: DashboardSummary["cameras"] }) {
  if (cameras.problem === 0) return null;
  return (
    <Alert variant="warning">
      <CctvIcon aria-hidden="true" />
      <AlertTitle>Camera problem ({cameras.problem})</AlertTitle>
      <AlertDescription>
        A camera for this section is offline or not sending frames. Its cycle counts are incomplete and no operator delays are
        inferred from it.
      </AlertDescription>
    </Alert>
  );
}
