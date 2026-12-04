import { ExternalLinkIcon } from "lucide-react";
import { Button } from "./ui/button";

/**
 * Opens a stored photo, receipt or invoice in a new tab (ADD-05). Server links expire after an
 * hour. Demo-mode data URLs cannot be opened as a page by browsers, so those are shown inline.
 */
export function StoredFileLink({ url, label, onOpen }: { url: string; label: string; onOpen?: () => void }) {
  if (url.startsWith("data:image/")) {
    return (
      <details onToggle={(e) => e.currentTarget.open && onOpen?.()}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold">{label}</summary>
        <img src={url} alt={label} className="max-h-96 max-w-full rounded-lg" />
      </details>
    );
  }
  return (
    <Button asChild variant="outline" size="lg" className="w-fit">
      <a href={url} target="_blank" rel="noopener noreferrer" onClick={onOpen}>
        <ExternalLinkIcon aria-hidden="true" />
        {label}
      </a>
    </Button>
  );
}
