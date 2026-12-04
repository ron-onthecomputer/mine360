import { Badge } from "@mine360/ui";
import { BanIcon, LoaderCircleIcon, RadioIcon, RefreshCwIcon, WifiOffIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { LiveConnection } from "../live/use-live-positions";

export interface ConnectionStatusProps {
  connection: LiveConnection;
  retryAtMs: number | null;
}

/** Live-feed state as icon + words, announced politely when it changes. */
export function ConnectionStatus({ connection, retryAtMs }: ConnectionStatusProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (connection !== "reconnecting" || retryAtMs === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [connection, retryAtMs]);

  const seconds = retryAtMs !== null ? Math.max(0, Math.ceil((retryAtMs - now) / 1000)) : null;
  const view = {
    connecting: { variant: "secondary", icon: LoaderCircleIcon, text: "Connecting to live positions…" },
    live: { variant: "success", icon: RadioIcon, text: "Live" },
    reconnecting: { variant: "warning", icon: RefreshCwIcon, text: "Connection lost — retrying" },
    offline: { variant: "info", icon: WifiOffIcon, text: "Offline — positions resume when you are back online" },
    denied: { variant: "destructive", icon: BanIcon, text: "Live positions are not available to your role" },
  } as const;
  const { variant, icon: Icon, text } = view[connection];

  return (
    <span role="status" aria-live="polite" data-connection={connection}>
      <Badge variant={variant}>
        <Icon aria-hidden="true" className={connection === "connecting" ? "animate-spin" : undefined} />
        <span>{text}</span>
        {connection === "reconnecting" && seconds !== null && seconds > 0 && (
          // The countdown is visual only, so screen readers are not told every second.
          <span aria-hidden="true" className="tabular-nums">
            in {seconds} s
          </span>
        )}
      </Badge>
    </span>
  );
}
