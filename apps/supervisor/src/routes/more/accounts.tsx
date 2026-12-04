import { AccountsPanel, useMe } from "@mine360/auth";
import { PageHeader } from "@mine360/ui";

// Route module (lazy-loaded): accounts of my crew (ADD-22). Employees of my sections only.
export function Component() {
  const me = useMe();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Crew accounts" description="Add employees to your sections, stop accounts and set new passwords." />
      {me ? <AccountsPanel meId={me.id} mySectionIds={me.section_ids} /> : null}
    </div>
  );
}
