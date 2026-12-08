import { WORKSPACES } from "@mine360/auth";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@mine360/ui";
import { ArrowRightIcon, LayoutGridIcon } from "lucide-react";

/** The page's path inside this app (one-link hosting serves it under /supervisor/). */
function pathInApp(): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const path = window.location.pathname.startsWith(base) ? window.location.pathname.slice(base.length) : window.location.pathname;
  return path || "/";
}

/**
 * ADD-37: the Supervisor app is retired. Site managers (formerly the Project Manager and the section
 * supervisors), the Fuel Controller and the cashier all work in Management, which opens old
 * Supervisor addresses (e.g. /more/requests) at their new page.
 */
export function MovedPage() {
  const management = WORKSPACES.management;
  const target = `${management.url.replace(/\/$/, "")}${pathInApp()}${window.location.search}`;
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <span className="mb-2 flex size-12 items-center justify-center rounded-full bg-muted">
            <LayoutGridIcon aria-hidden="true" className="size-6 text-muted-foreground" />
          </span>
          <CardTitle>
            <h1 className="text-2xl font-medium tracking-tight">The Supervisor app has moved</h1>
          </CardTitle>
          <CardDescription>
            Site managers, the Fuel Controller and the cashier now work in Mine360 {management.name}: the shift board, attendance, releases,
            requests, fuel and cash are all there.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild size="lg" className="w-full">
            <a href={target}>
              Open Mine360 {management.name}
              <ArrowRightIcon aria-hidden="true" />
            </a>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
