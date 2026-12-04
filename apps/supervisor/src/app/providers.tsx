import { SessionProvider } from "@mine360/auth";
import { ThemeProvider } from "@mine360/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { createQueryClient } from "./query-client";

// Loaded after the first screen: toasts are never needed to paint it (performance budget, claude.md §4).
const Toaster = lazy(() => import("@mine360/ui/components/ui/sonner").then((m) => ({ default: m.Toaster })));

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);

  return (
    <ThemeProvider defaultTheme="light">
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          {children}
          <Suspense fallback={null}>
            <Toaster position="top-center" richColors={false} closeButton />
          </Suspense>
        </SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
