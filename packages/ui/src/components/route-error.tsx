import { RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect } from "react";
import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";

/** A lazy route chunk that no longer exists (usually: a new version was deployed). */
function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && /dynamically imported module|Importing a module script failed|Loading chunk/i.test(error.message);
}

export interface RouteErrorProps {
  /**
   * "inline": inside the app shell, so the navigation stays usable (per-route error boundary).
   * "page" (default): the whole screen, for errors above the shell.
   */
  variant?: "page" | "inline";
}

/** Route error boundary: says what failed, and offers Reload and Back to start. */
export function RouteError({ variant = "page" }: RouteErrorProps) {
  const error = useRouteError();
  const chunk = isChunkLoadError(error);
  const message = chunk
    ? "A newer version of Mine360 is available. Reload to continue."
    : isRouteErrorResponse(error)
      ? `${error.status} ${error.statusText}`
      : error instanceof Error
        ? error.message
        : "Something went wrong.";

  useEffect(() => {
    console.error("[route error]", error);
  }, [error]);

  const body = (
    <>
      <h1 tabIndex={-1} className="text-2xl font-bold outline-none">
        This page could not be shown
      </h1>
      <Alert variant="destructive">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertTitle>{chunk ? "Update available" : "Error"}</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => window.location.reload()}>
          <RotateCcwIcon aria-hidden="true" />
          Reload
        </Button>
        <Button asChild variant="outline">
          <Link to="/">Back to start</Link>
        </Button>
      </div>
    </>
  );

  return variant === "inline" ? (
    <section aria-label="Page error" className="flex max-w-lg flex-col gap-4">
      {body}
    </section>
  ) : (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-4 p-4">{body}</main>
  );
}
