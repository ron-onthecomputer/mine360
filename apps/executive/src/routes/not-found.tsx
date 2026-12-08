import { Button, EmptyState, PageHeader } from "@mine360/ui";
import { MapPinnedIcon } from "lucide-react";
import { Link } from "react-router";

// Route module (lazy-loaded): any path inside the app that has no page.
export function Component() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Page not found" />
      <EmptyState icon={MapPinnedIcon} title="There is no page at this address" description="It may have moved, or the link is wrong.">
        <Button asChild variant="outline">
          <Link to="/">Back to start</Link>
        </Button>
      </EmptyState>
    </div>
  );
}
