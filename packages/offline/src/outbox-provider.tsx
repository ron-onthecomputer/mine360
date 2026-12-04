import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Outbox, OutboxOptions } from "./outbox";
import { countItems } from "./counts";
import { OutboxContext } from "./outbox-context";
import type { OutboxItem } from "./outbox-db";

export interface OutboxProviderProps {
  tenantId: string;
  userId: string;
  options?: OutboxOptions;
  children: ReactNode;
}

/**
 * Opens the signed-in user's outbox (mine360-outbox-<tenantId>-<userId>) and runs its sync
 * engine. Render it inside the signed-in layout only: a different user on the same device gets a
 * different database and never sees or sends these items (INV-22).
 */
export function OutboxProvider({ tenantId, userId, options, children }: OutboxProviderProps) {
  // Options are read when the outbox opens (tests inject a sender and a clock).
  const optionsRef = useRef(options);
  const [state, setState] = useState<{ outbox: Outbox | null; items: OutboxItem[]; ready: boolean }>({
    outbox: null,
    items: [],
    ready: false,
  });

  useEffect(() => {
    // Dexie and the sync engine load after first paint, keeping them out of the initial bundle.
    // Each run opens its own Outbox: a closed IndexedDB connection is never reused.
    let outbox: Outbox | null = null;
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    import("./outbox")
      .then(({ Outbox: OutboxClass }) => {
        if (cancelled) return;
        outbox = new OutboxClass(tenantId, userId, optionsRef.current);
        outbox.start();
        const opened = outbox;
        unsubscribe = opened.subscribe((items) => setState({ outbox: opened, items, ready: true }));
      })
      .catch((error: unknown) => console.error("[offline] The outbox could not be opened", error));
    return () => {
      cancelled = true;
      unsubscribe?.();
      outbox?.close();
      setState({ outbox: null, items: [], ready: false });
    };
  }, [tenantId, userId]);

  const value = useMemo(() => ({ ...state, counts: countItems(state.items) }), [state]);
  return <OutboxContext.Provider value={value}>{children}</OutboxContext.Provider>;
}
