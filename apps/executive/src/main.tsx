import { configureApiClient } from "@mine360/api-client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";
import { Providers } from "./app/providers";
import { router } from "./app/router";
import "./styles.css";

// Identifies this app to the API (X-Client-App header).
// One-link hosting: all the apps share one session as "portal" (scripts/build-portal.mjs).
configureApiClient({ clientApp: import.meta.env.VITE_CLIENT_APP || "executive" });

/**
 * VITE_USE_MOCKS (anything but "false"): MSW serves the mock API before the first request. The
 * check reads import.meta.env inline so a build with mocks off drops the mock chunk entirely.
 */
async function enableMocks(): Promise<void> {
  if (import.meta.env.VITE_USE_MOCKS === "false") return;
  const { startMocks } = await import("@mine360/mocks");
  await startMocks();
}

function render(): void {
  const container = document.getElementById("root");
  if (!container) throw new Error("Root element #root not found");

  createRoot(container).render(
    <StrictMode>
      <Providers>
        <RouterProvider router={router} />
      </Providers>
    </StrictMode>,
  );
}

enableMocks()
  .catch((error: unknown) => console.error("[mocks] Mock API failed to start", error))
  .finally(render);
