import { deployment, departedByCamera, ex01 } from "@mine360/schemas/testing";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw/http";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { useDepartDeploymentMutation, useDeployment, useDeploymentTimeline } from "./hooks/deployments";
import { useEquipment } from "./hooks/equipment";
import { IDEMPOTENCY_HEADER } from "./idempotency";
import { queryKeys } from "./query-keys";
import { server, url } from "./test/server";

function setup(mutationRetry: number | false = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: mutationRetry, retryDelay: 1 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

const departed = { ...deployment, status: "departed" as const };
const departBody = { occurred_at: "2026-11-26T05:18:00Z" };

describe("query hooks", () => {
  it("fetches and parses with the factory key", async () => {
    server.use(http.get(url("/equipment/eq_ex01"), () => HttpResponse.json(ex01)));
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useEquipment("eq_ex01"), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(ex01);
    expect(queryClient.getQueryData(queryKeys.equipment.detail("eq_ex01"))).toEqual(ex01);
  });

  it("exposes failures as ProblemError", async () => {
    server.use(
      http.get(url("/deployments/dep_x"), () =>
        HttpResponse.json(
          { type: "about:blank", title: "Forbidden", status: 403, code: "SECTION_FORBIDDEN", detail: "Not your section" },
          { status: 403 },
        ),
      ),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useDeployment("dep_x"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ status: 403, code: "SECTION_FORBIDDEN" });
  });
});

describe("mutation hooks", () => {
  it("sends the caller's idempotency key", async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(url("/deployments/dep_001/depart"), ({ request }) => {
        keys.push(request.headers.get(IDEMPOTENCY_HEADER));
        return HttpResponse.json(departed);
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useDepartDeploymentMutation(), { wrapper });

    await act(() => result.current.mutateAsync({ deploymentId: "dep_001", body: departBody, idempotencyKey: "submit-key-1" }));
    expect(keys).toEqual(["submit-key-1"]);
  });

  it("reuses one generated key across automatic retries of the same mutate() call", async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(url("/deployments/dep_001/depart"), ({ request }) => {
        keys.push(request.headers.get(IDEMPOTENCY_HEADER));
        return keys.length < 3 ? HttpResponse.error() : HttpResponse.json(departed);
      }),
    );
    const { wrapper } = setup(2);
    const { result } = renderHook(() => useDepartDeploymentMutation(), { wrapper });

    await act(() => result.current.mutateAsync({ deploymentId: "dep_001", body: departBody }));
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toBeTruthy();
  });

  it("is not optimistic and refetches only the affected queries (INV-23)", async () => {
    const hits: Record<string, number> = {};
    const hit = (name: string) => {
      hits[name] = (hits[name] ?? 0) + 1;
    };
    server.use(
      http.get(url("/deployments/:id"), ({ params }) => {
        hit(`deployment:${String(params.id)}`);
        return HttpResponse.json({ ...deployment, id: String(params.id) });
      }),
      http.get(url("/deployments/:id/timeline"), () => {
        hit("timeline:dep_001");
        return HttpResponse.json([departedByCamera]);
      }),
      http.get(url("/equipment/eq_ex01"), () => {
        hit("equipment:eq_ex01");
        return HttpResponse.json(ex01);
      }),
      http.post(url("/deployments/dep_001/depart"), async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return HttpResponse.json(departed);
      }),
    );
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(
      () => ({
        target: useDeployment("dep_001"),
        timeline: useDeploymentTimeline("dep_001"),
        other: useDeployment("dep_002"),
        equipment: useEquipment("eq_ex01"),
        depart: useDepartDeploymentMutation(),
      }),
      { wrapper },
    );
    await waitFor(() =>
      expect(
        result.current.target.isSuccess &&
          result.current.timeline.isSuccess &&
          result.current.other.isSuccess &&
          result.current.equipment.isSuccess,
      ).toBe(true),
    );

    const pending = result.current.depart.mutateAsync({ deploymentId: "dep_001", body: departBody });
    // While the server has not answered, the cached deployment is unchanged.
    expect(queryClient.getQueryData<typeof deployment>(queryKeys.deployments.detail("dep_001"))?.status).toBe("returned");
    await act(() => pending);

    expect(hits["timeline:dep_001"]).toBe(2); // refetched after the command
    expect(hits["deployment:dep_001"]).toBe(2);
    expect(hits["deployment:dep_002"]).toBe(1); // another deployment: untouched
    expect(hits["equipment:eq_ex01"]).toBe(1); // equipment: untouched by a departure
  });
});
