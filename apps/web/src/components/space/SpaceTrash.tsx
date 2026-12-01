// FILE: SpaceTrash.tsx
// Purpose: 回收站 of the 资料空间: deleted pages, 资料空间 and files, each restorable until it
//          is deleted for good 30 days after it was trashed; per-item permanent delete and
//          清空回收站.
// Layer: Space UI

import { useEffect, useState } from "react";
import { SPACE_TRASH_RETENTION_DAYS } from "@moss/contracts";

import { PAGE_TITLE_CLASS_NAME } from "~/surfaceStyles";

import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { itemsForSection, trashDaysLeft, type SpaceItem } from "./spaceItems";
import { spaceItemMeta } from "./spaceKinds";
import { T, useGT } from "gt-react";

export function SpaceTrash(props: {
  items: readonly SpaceItem[];
  busy: boolean;
  error: string | null;
  onRestore: (item: SpaceItem) => void;
  /** False when this kind of item cannot be deleted for good from here. */
  canPurge: (item: SpaceItem) => boolean;
  onPurge: (items: readonly SpaceItem[]) => Promise<void>;
}) {
  const gt = useGT();

  const [confirm, setConfirm] = useState<readonly SpaceItem[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const trashed = itemsForSection(
    props.items,
    { type: "trash" },
    { tab: "mine", kind: "any", query: "" },
  );
  // One list, newest first; each row's icon says what kind it is.
  const visible = trashed;
  const purgeable = trashed.filter(props.canPurge);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-space-trash>
      <header className="flex flex-col gap-3 px-6 pt-6 pb-3 md:px-10 md:pt-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className={PAGE_TITLE_CLASS_NAME}>
              <T>Trash</T>
            </h1>
          </div>
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={props.busy || purgeable.length === 0}
            onClick={() => setConfirm(purgeable)}
          >
            <T>Empty trash</T>
          </Button>
        </div>
      </header>
      {props.error ? (
        <p role="alert" className="px-6 pb-2 text-ui text-destructive md:px-10">
          {props.error}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8 md:px-10">
        {visible.length === 0 ? (
          <p className="py-24 text-center text-ui text-muted-foreground">
            <T>Nothing here yet</T>
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5" aria-label={gt("Items in Trash")}>
            {visible.map((item) => {
              const meta = spaceItemMeta(item);
              const Icon = meta.icon;
              const days = trashDaysLeft(item.trashedAt!, now, SPACE_TRASH_RETENTION_DAYS);
              return (
                <li
                  key={item.key}
                  className="flex h-10 items-center gap-3 rounded-row px-2 hover:bg-accent"
                  data-space-trash-item={item.key}
                >
                  <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-ui">{item.title}</span>
                  <span className="shrink-0 text-ui-sm text-muted-foreground">
                    {days === 0
                      ? gt("Deletes permanently today")
                      : gt("Deletes permanently in {days} days", { days })}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={props.busy}
                    onClick={() => props.onRestore(item)}
                  >
                    <T>Restore</T>
                  </Button>
                  {props.canPurge(item) ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="text-destructive"
                      disabled={props.busy}
                      onClick={() => setConfirm([item])}
                    >
                      <T>Delete forever</T>
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => !open && !props.busy && setConfirm(null)}
      >
        <DialogPopup>
          <DialogTitle>
            <T>Delete permanently?</T>
          </DialogTitle>
          <p className="mt-3 text-ui text-muted-foreground">
            {confirm?.length === 1
              ? gt(
                  "“{title}” will be permanently deleted and can’t be recovered. Original files in chats aren’t affected.",
                  { title: confirm[0]!.title },
                )
              : gt(
                  "{value} items in Trash will be permanently deleted and can’t be recovered. Original files in chats aren’t affected.",
                  { value: confirm?.length ?? 0 },
                )}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={props.busy}
              onClick={() => setConfirm(null)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={props.busy}
              onClick={() => {
                const targets = confirm ?? [];
                void props.onPurge(targets).then(() => setConfirm(null));
              }}
            >
              <T>Delete forever</T>
            </Button>
          </div>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
