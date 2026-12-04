import { ChatPanel } from "@mine360/auth";
import { PageHeader } from "@mine360/ui";

// Route module (lazy-loaded): the site chat (ADD-33).
export function Component() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Site chat" description="Talk to everyone at the site. Tap Acknowledge when you have read a message." />
      <ChatPanel />
    </div>
  );
}
