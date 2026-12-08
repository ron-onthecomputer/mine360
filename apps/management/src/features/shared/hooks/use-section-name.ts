import { useSections } from "@mine360/api-client";

/** A section's name, or "Site" for records that belong to no section. */
export function useSectionName() {
  const sections = useSections();
  return (id: string | null | undefined) => (id ? (sections.data?.items.find((s) => s.id === id)?.name ?? id) : "Site");
}
