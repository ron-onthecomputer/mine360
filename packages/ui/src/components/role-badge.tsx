import type { Role } from "@mine360/schemas";
import { BanknoteIcon, ChefHatIcon, CrownIcon, FuelIcon, HardHatIcon, ShieldCheckIcon, ShieldIcon, UserIcon, type LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { isLeader, POSITION_LABELS } from "../lib/positions";

type Variant = ComponentProps<typeof Badge>["variant"];

const LOOK: Record<Role, { icon: LucideIcon; variant: Variant }> = {
  boss: { icon: CrownIcon, variant: "default" },
  site_manager: { icon: HardHatIcon, variant: "info" },
  storekeeper: { icon: FuelIcon, variant: "outline" },
  cashier: { icon: BanknoteIcon, variant: "outline" },
  employee: { icon: UserIcon, variant: "secondary" },
  guard: { icon: ShieldCheckIcon, variant: "secondary" },
  cook: { icon: ChefHatIcon, variant: "secondary" },
  platform_admin: { icon: ShieldIcon, variant: "outline" },
};

/** A person's position: icon + words, and a solid/coloured chip for the leaders. */
export function RoleBadge({ role, className }: { role: Role; className?: string }) {
  const look = LOOK[role];
  const Icon = look.icon;
  return (
    <Badge variant={look.variant} data-role={role} className={cn(isLeader(role) && "font-semibold", className)}>
      <Icon aria-hidden="true" />
      {POSITION_LABELS[role]}
    </Badge>
  );
}
