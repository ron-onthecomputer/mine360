import { deployment, departedByCamera, meSiteManager } from "@mine360/schemas/testing";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { HttpResponse, http } from "msw/http";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { configureApiClient } from "./config";
import {
  downloadEquipmentReport,
  getDeployment,
  getDeploymentTimeline,
  listDeployments,
  positionsSocketUrl,
} from "./endpoints";
import { useLoginMutation } from "./hooks/auth";
import { queryKeys } from "./query-keys";
import { getAccessToken } from "./session";
import { server, url } from "./test/server";

describe("endpoint functions", () => {
  it("sends list filters as query parameters and parses the page", async () => {
    let query = "";
    server.use(
      http.get(url("/deployments"), ({ request }) => {
        query = new URL(request.url).search;
        return HttpResponse.json({ items: [deployment], next_cursor: "c2", limit_applied: 50 });
      }),
    );
    const page = await listDeployments({ shift_id: "shf_2026_11_26", status: "working", limit: 50 });
    expect(new URLSearchParams(query).get("shift_id")).toBe("shf_2026_11_26");
    expect(new URLSearchParams(query).get("status")).toBe("working");
    expect(page).toEqual({ items: [deployment], next_cursor: "c2", limit_applied: 50 });
  });

  it("encodes path segments", async () => {
    let path = "";
    server.use(
      http.get(url("/deployments/:id"), ({ request }) => {
        path = new URL(request.url).pathname;
        return HttpResponse.json(deployment);
      }),
    );
    await getDeployment("a/b c");
    expect(path).toBe("/api/v1/deployments/a%2Fb%20c");
  });

  it("parses array responses (timeline keeps one event per source, INV-02)", async () => {
    server.use(http.get(url("/deployments/dep_001/timeline"), () => HttpResponse.json([departedByCamera])));
    await expect(getDeploymentTimeline("dep_001")).resolves.toEqual([departedByCamera]);
  });

  it("downloads the equipment CSV as a Blob", async () => {
    server.use(
      http.get(url("/reports/equipment"), () =>
        new HttpResponse("Period,2026-11-01 to 2026-11-30\nLimit,200\n", { headers: { "Content-Type": "text/csv" } }),
      ),
    );
    const blob = await downloadEquipmentReport({ format: "csv", from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" });
    expect(blob).toBeInstanceOf(Blob);
    await expect(blob.text()).resolves.toContain("Period");
  });
});

describe("positionsSocketUrl", () => {
  afterEach(() => configureApiClient({ wsURL: "" }));

  it("builds {VITE_WS_URL}/ws/sites/{site}/positions?token=", () => {
    configureApiClient({ wsURL: "ws://localhost:8000/" });
    expect(positionsSocketUrl("site_riverbed", "a b")).toBe("ws://localhost:8000/ws/sites/site_riverbed/positions?token=a%20b");
  });

  it("falls back to the page origin", () => {
    expect(positionsSocketUrl("s1", "t")).toBe("ws://api.test/ws/sites/s1/positions?token=t");
  });
});

describe("useLoginMutation", () => {
  it("stores the access token in memory and seeds the me query", async () => {
    server.use(http.post(url("/auth/login"), () => HttpResponse.json({ access_token: "jwt-1", me: meSiteManager })));
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useLoginMutation(), { wrapper });

    await act(() => result.current.mutateAsync({ body: { phone_or_email: "farai@riverbed.test", password: "demo" } }));

    expect(getAccessToken()).toBe("jwt-1");
    expect(queryClient.getQueryData(queryKeys.me())).toEqual(meSiteManager);
  });
});
