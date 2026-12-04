import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@mine360/ui";
import { useCallback, useState } from "react";
import { useOutbox } from "../outbox-context";

/**
 * Wraps sign-out: with items still waiting (or rejected), the user is warned first. The items stay
 * in this user's database on the phone and send the next time they sign in; nobody else can see
 * or send them (INV-22).
 */
export function useOutboxSignOutGuard(signOut: () => void | Promise<void>) {
  const { counts } = useOutbox();
  const [open, setOpen] = useState(false);
  const unsent = counts.waiting + counts.rejected;

  const requestSignOut = useCallback(() => {
    if (unsent > 0) setOpen(true);
    else void signOut();
  }, [unsent, signOut]);

  const dialog = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{unsent === 1 ? "1 report is not sent yet" : `${unsent} reports are not sent yet`}</DialogTitle>
          <DialogDescription>
            {counts.waiting > 0 ? `${counts.waiting} waiting to send` : ""}
            {counts.waiting > 0 && counts.rejected > 0 ? " and " : ""}
            {counts.rejected > 0 ? `${counts.rejected} rejected and needing attention` : ""}. They stay on this phone in your
            account only and are sent the next time you sign in. Anyone else who signs in here will not see them.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" className="h-control-lg" onClick={() => setOpen(false)}>
            Stay signed in
          </Button>
          <Button
            variant="destructive"
            className="h-control-lg"
            onClick={() => {
              setOpen(false);
              void signOut();
            }}
          >
            Sign out anyway
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { requestSignOut, dialog };
}
