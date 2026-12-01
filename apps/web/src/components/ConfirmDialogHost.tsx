// FILE: ConfirmDialogHost.tsx
// Purpose: Draws the one confirmation dialog (`confirmDialogStore`) with the shared AlertDialog:
//          the question, one line of detail, 取消 and 确定. Mounted once at the app root.
// Layer: App-level UI host
// Exports: ConfirmDialogHost, mountDetachedConfirmDialogHost

import { useEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";

import {
  readConfirm,
  registerConfirmHost,
  settleConfirm,
  subscribeConfirm,
} from "../confirmDialogStore";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { T } from "gt-react";

export function ConfirmDialogHost() {
  useEffect(() => registerConfirmHost(), []);
  const request = useSyncExternalStore(subscribeConfirm, readConfirm, () => null);
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) settleConfirm(false);
      }}
    >
      <AlertDialogPopup className="max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          {request?.description ? (
            <AlertDialogDescription>{request.description}</AlertDialogDescription>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => settleConfirm(false)}>
            <T>Cancel</T>
          </Button>
          <Button onClick={() => settleConfirm(true)}>
            <T>OK</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** For a surface without the app shell: a host of its own, attached to the page once. */
export function mountDetachedConfirmDialogHost(): void {
  const container = document.createElement("div");
  container.dataset.confirmDialogHost = "";
  document.body.append(container);
  createRoot(container).render(<ConfirmDialogHost />);
}
