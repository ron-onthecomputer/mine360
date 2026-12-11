import { LogOutIcon, WifiIcon, WifiOffIcon, type LucideIcon } from "lucide-react";
import { useOnlineStatus } from "../../hooks/use-online-status";
import { initialsOf } from "../../lib/initials";
import { cn } from "../../lib/utils";
import { Avatar, AvatarFallback } from "../ui/avatar";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

/** One navigation entry. Apps filter the list by permission before passing it to a shell. */
export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Match the path exactly (for "/"). */
  end?: boolean;
  /**
   * ADD-84/85: a group entry stands for several pages. It is active when the current path is one of
   * these (a path matches itself and everything below it; "/" only itself) and no other entry
   * matches more precisely.
   */
  match?: readonly string[];
}

export interface ShellUser {
  name: string;
  /** "Project Manager", "Section Supervisor"… */
  roleLabel: string;
}

export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-60 focus:rounded-full focus:bg-card focus:shadow-overlay focus:px-3 focus:py-2"
    >
      Skip to main content
    </a>
  );
}

/** A round avatar with the user's initials. Decorative: the name is always next to it or in the label. */
export function InitialsAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <Avatar className={cn("size-8", className)} aria-hidden="true">
      <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">{initialsOf(name)}</AvatarFallback>
    </Avatar>
  );
}

export function UserMenu({ user, onSignOut }: { user: ShellUser; onSignOut: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-round" aria-label={`${initialsOf(user.name)}, account: ${user.name}`}>
          <InitialsAvatar name={user.name} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="font-semibold">{user.name}</span>
          <span className="text-xs font-normal text-muted-foreground">{user.roleLabel}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOutIcon aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Connection status: icon + word, never colour alone. */
export function OnlineIndicator({ className }: { className?: string }) {
  const online = useOnlineStatus();
  const Icon = online ? WifiIcon : WifiOffIcon;
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        "inline-flex items-center gap-1.5 border px-2 py-0.5 text-xs font-semibold",
        online ? "border-success/40 bg-success-soft text-success-soft-foreground" : "border-warning/40 bg-warning-soft text-warning-soft-foreground",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {online ? "Online" : "Offline"}
    </span>
  );
}
