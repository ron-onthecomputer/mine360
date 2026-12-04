import { createContext, useContext } from "react";
import type { OutboxCounts } from "./counts";
import type { Outbox } from "./outbox";
import type { OutboxItem } from "./outbox-db";

export interface OutboxContextValue {
  /** Null for a moment while the database opens. */
  outbox: Outbox | null;
  items: OutboxItem[];
  counts: OutboxCounts;
  /** False until the first read from IndexedDB. */
  ready: boolean;
}

export const OutboxContext = createContext<OutboxContextValue | null>(null);

/** The signed-in user's outbox. Must be inside <OutboxProvider>. */
export function useOutbox(): OutboxContextValue {
  const value = useContext(OutboxContext);
  if (!value) throw new Error("useOutbox() needs an <OutboxProvider> (the signed-in layout).");
  return value;
}
