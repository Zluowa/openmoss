// FILE: PublishTermsDialog.tsx
// Purpose: The notice shown once before the first 站点 is published on this Moss.
// Layer: Space sharing (owned by sharing)
// Why: A published site is served from a Moss domain to people the owner may not know, so the
//      owner confirms once that they are responsible for what they publish.

import { Button } from "../../ui/button";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { T, msg, useMessages } from "gt-react";

const POINTS = [
  msg(
    "Sites are served through Moss’s sharing service. Depending on the visibility you choose, people you don’t know may see them.",
  ),
  msg(
    "Only publish content you have the right to make public. Don’t publish other people’s private information, account keys or illegal content.",
  ),
  msg(
    "Visitors see the version from when you published. You can update it, make it visible only to you, or unpublish it at any time.",
  ),
  msg(
    "Publishing requires signing in to a Moss account, and the site is recorded under that account. Sites that break the usage rules may be taken offline.",
  ),
];

export function PublishTermsDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onAccept: () => void;
}) {
  const m = useMessages();
  return (
    <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialogPopup className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Before you publish</T>
          </AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            <ul className="mt-1 flex list-disc flex-col gap-1.5 pl-4 text-ui-sm">
              {POINTS.map((point) => (
                <li key={point}>{m(point)}</li>
              ))}
            </ul>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button size="sm" variant="ghost" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button size="sm" onClick={props.onAccept}>
            <T>I understand, continue publishing</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
