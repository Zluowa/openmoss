import type { AutomationCreateInput } from "@moss/contracts";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { useGT, T } from "gt-react";

/** A lost creation reply always retries the original settings and request id. */
export function AutomationCreationPendingDialog(props: {
  open: boolean;
  pending: AutomationCreateInput;
  error: string | null;
  busy: boolean;
  retryDisabled?: boolean;
  onOpenChange: (open: boolean) => void;
  onRetry: () => void;
}) {
  const gt = useGT();

  return (
    <Dialog open={props.open} onOpenChange={(next) => !props.busy && props.onOpenChange(next)}>
      <DialogPopup showCloseButton={false} className="max-w-lg">
        <DialogTitle>{props.pending.name}</DialogTitle>
        <Alert variant={props.error ? "error" : "default"}>
          <AlertTitle>
            {props.busy ? gt("Creating automation") : gt("Confirm automation creation")}
          </AlertTitle>
          <AlertDescription>
            {props.error ? `${props.error} ` : ""}
            <T>
              The result of this creation is awaiting confirmation. Retrying uses the same request
              and original settings.
            </T>
          </AlertDescription>
        </Alert>
        <p className="mt-3 whitespace-pre-wrap text-ui text-muted-foreground">
          {props.pending.prompt}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" disabled={props.busy} onClick={() => props.onOpenChange(false)}>
            <T>Close</T>
          </Button>
          <Button disabled={props.busy || props.retryDisabled} onClick={props.onRetry}>
            {props.busy ? gt("Creating…") : gt("Retry creation")}
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
