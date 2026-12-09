import {
  newIdempotencyKey as newClientId,
  problemMessage,
  useStockpileSummary,
  useTripCounts,
} from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import {
  formatHarare,
  harareToday,
  ORE_GRADE_LABEL_TEXT,
} from "@mine360/domain";
import {
  OUTBOX_STATUS_LABELS,
  useOutbox,
  type OutboxItem,
} from "@mine360/offline";
import type { CreateTripCountRequest, Stockpile } from "@mine360/schemas";
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  panelClass,
  Skeleton,
  toast,
} from "@mine360/ui";
import { GemIcon, MountainIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";

type TripItem = Extract<OutboxItem, { endpoint: "trip-counts" }>;

interface Tap {
  client_id: string;
  tapped_at: string;
  /** Still on this phone (offline outbox), not yet accepted by the server. */
  local: boolean;
}

/**
 * The guard's undoable taps on a pile today, newest last: server taps not undone, plus taps still in
 * the outbox; minus those an undo (sent or waiting) already reverses.
 */
function liveTaps(
  pileId: string,
  server: {
    client_id: string;
    tapped_at: string;
    kind: string;
    undone: boolean;
    pile_id: string;
  }[],
  queued: TripItem[],
): Tap[] {
  const reversed = new Set(
    queued
      .filter((i) => i.payload.kind === "undo" && i.status !== "rejected")
      .map((i) => i.payload.reverses_client_id ?? ""),
  );
  const fromServer = server
    .filter((t) => t.pile_id === pileId && t.kind === "trip" && !t.undone)
    .map((t) => ({
      client_id: t.client_id,
      tapped_at: t.tapped_at,
      local: false,
    }));
  const known = new Set(fromServer.map((t) => t.client_id));
  const fromPhone = queued
    .filter(
      (i) =>
        i.payload.kind === "trip" &&
        i.payload.pile_id === pileId &&
        i.status !== "rejected" &&
        !known.has(i.payload.client_id),
    )
    .map((i) => ({
      client_id: i.payload.client_id,
      tapped_at: i.payload.tapped_at,
      local: i.status !== "sent",
    }));
  return [...fromServer, ...fromPhone]
    .filter((t) => !reversed.has(t.client_id))
    .sort((a, b) => a.tapped_at.localeCompare(b.tapped_at));
}

function PileCounter({
  pile,
  taps,
  onTap,
  onUndo,
  busy,
}: {
  pile: Stockpile;
  taps: Tap[];
  onTap: () => void;
  onUndo: (tap: Tap) => void;
  busy: boolean;
}) {
  const Icon = pile.grade === "high" ? GemIcon : MountainIcon;
  const last = taps.at(-1);
  const waiting = taps.filter((t) => t.local).length;
  const headingId = `pile-${pile.id}`;
  return (
    <section
      aria-labelledby={headingId}
      className={panelClass("card", "flex flex-col gap-3")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id={headingId}
          className="flex items-center gap-2 text-lg font-semibold"
        >
          <Icon aria-hidden="true" className="size-5" />
          {pile.name}
        </h2>
        <span className="text-sm font-semibold">
          {ORE_GRADE_LABEL_TEXT[pile.grade]}
        </span>
      </div>
      <p aria-live="polite" className="text-base">
        <span className="tabular text-4xl font-bold">{taps.length}</span> trips
        today
        {waiting > 0 ? (
          <span className="ml-2 text-sm text-muted-foreground">
            ({waiting} waiting to send)
          </span>
        ) : null}
      </p>
      <Button
        type="button"
        className="h-24 w-full text-2xl"
        disabled={busy}
        onClick={onTap}
      >
        <span aria-hidden="true">+1 trip</span>
        <span className="sr-only">{`+1 trip to ${pile.name}`}</span>
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-12 self-start"
        disabled={!last || busy}
        onClick={() => last && onUndo(last)}
      >
        <Undo2Icon aria-hidden="true" />
        <span aria-hidden="true">
          Undo last{last ? ` (${formatHarare(last.tapped_at, "time")})` : ""}
        </span>
        <span className="sr-only">{`Undo last${last ? ` (${formatHarare(last.tapped_at, "time")})` : ""} on ${pile.name}`}</span>
      </Button>
    </section>
  );
}

/**
 * The gate guard's home (ADD-49): one large "+1 trip" per active pile, today's count, and "Undo last"
 * (a reversal, never an edit). Each tap keeps the phone's time and rides the per-user offline outbox
 * (INV-22): it counts at once on screen, "Waiting to send" until the server accepts it.
 */
export function TripCounterPage() {
  const me = useMe();
  const today = harareToday();
  const { outbox, items } = useOutbox();
  const summary = useStockpileSummary(
    { date: today },
    { refetchInterval: 60_000 },
  );
  const mine = useTripCounts(
    { date: today, limit: 200 },
    { refetchInterval: 60_000 },
  );
  const [busy, setBusy] = useState(false);
  const queued = items.filter(
    (i): i is TripItem => i.endpoint === "trip-counts",
  );
  const piles = (summary.data?.piles ?? [])
    .map((p) => p.pile)
    .filter((p) => p.active);
  const rejected = queued.filter((i) => i.status === "rejected");

  async function send(
    payload: CreateTripCountRequest & { client_id: string },
    summaryText: string,
  ) {
    if (!outbox) return;
    setBusy(true);
    try {
      await outbox.enqueue("trip-counts", payload, summaryText);
    } catch (error) {
      toast.error(
        problemMessage(error).detail || "Could not save the tap on this phone",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Trip counter"
        description={`${me?.name ?? "Gate guard"} · each tipper that unloads: tap its pile once.`}
      />
      {rejected.length > 0 ? (
        <p role="alert" className="font-semibold text-destructive">
          {rejected.length} tap{rejected.length === 1 ? " was" : "s were"}{" "}
          refused: {OUTBOX_STATUS_LABELS.rejected}. See the outbox.
        </p>
      ) : null}
      {/* Offline, the piles and counts already loaded stay usable: a failed refresh never hides them. */}
      {summary.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading the piles" />
      ) : !summary.data ? (
        <ErrorState
          title={problemMessage(summary.error).title}
          message={problemMessage(summary.error).detail}
          onRetry={() => void summary.refetch()}
        />
      ) : piles.length === 0 ? (
        <EmptyState
          title="No open piles"
          description="A Site manager opens the piles to count against."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {piles.map((pile) => (
            <PileCounter
              key={pile.id}
              pile={pile}
              busy={busy || !outbox}
              taps={liveTaps(pile.id, mine.data?.items ?? [], queued)}
              onTap={() =>
                void send(
                  {
                    client_id: newClientId(),
                    pile_id: pile.id,
                    kind: "trip",
                    tapped_at: new Date().toISOString(),
                  },
                  `+1 trip · ${pile.name}`,
                )
              }
              onUndo={(tap) =>
                void send(
                  {
                    client_id: newClientId(),
                    pile_id: pile.id,
                    kind: "undo",
                    reverses_client_id: tap.client_id,
                    tapped_at: new Date().toISOString(),
                  },
                  `Undo trip ${formatHarare(tap.tapped_at, "time")} · ${pile.name}`,
                )
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
