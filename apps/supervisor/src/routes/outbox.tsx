import { OutboxList } from "@mine360/offline";
import { PageHeader } from "@mine360/ui";

// Route module (lazy-loaded): everything this user saved on the phone and its send status (INV-22).
export function Component() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Outbox" description="Problem reports and delay notes saved on this phone. They send by themselves when there is a connection." />
      <OutboxList title="Saved on this phone" />
    </div>
  );
}
