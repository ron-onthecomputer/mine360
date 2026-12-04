import { MapPinIcon, type LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";

/** The shared look of every status chip (Ref 2 "IN PROCESS"): square, uppercase, tracked. */
export const STATUS_CHIP_CLASS = "uppercase tracking-wide font-semibold";

export interface StatusChipProps extends Omit<ComponentProps<typeof Badge>, "children"> {
  icon: LucideIcon;
  /** The word: status is never colour alone. */
  label: string;
}

/** A square status chip with its icon and word. StatusBadge, MachineStateBadge and SeverityBadge share this shape. */
export function StatusChip({ icon: Icon, label, className, ...props }: StatusChipProps) {
  return (
    <Badge className={cn(STATUS_CHIP_CLASS, className)} {...props}>
      <Icon aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}

/** A section or work area (Ref 2 "Section 9" chips): sage fill, pin icon, the name. */
export function AreaChip({ name, className }: { name: string; className?: string }) {
  return (
    <Badge variant="sage" className={className} data-slot="area-chip">
      <MapPinIcon aria-hidden="true" />
      <span>{name}</span>
    </Badge>
  );
}
