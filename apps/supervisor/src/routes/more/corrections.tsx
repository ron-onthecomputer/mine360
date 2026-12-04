import { CorrectionsPanel } from "@mine360/auth";
import { PageHeader } from "@mine360/ui";
import { useSearchParams } from "react-router";

// Route module (lazy-loaded): Corrections (INV-21, ADD-09).
export function Component() {
  const [params] = useSearchParams();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Corrections" description="Correction requests for your sections: who asked, what changes, who decided and why." />
      <CorrectionsPanel highlightId={params.get("id")} />
    </div>
  );
}
