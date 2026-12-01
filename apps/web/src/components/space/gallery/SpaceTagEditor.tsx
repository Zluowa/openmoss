// FILE: SpaceTagEditor.tsx
// Purpose: Reusable tag editor and dialog for 资料空间 items (single item and multi-select batch):
//          autocomplete suggestions, Enter/comma/blur commit with IME guard, normalized deduplication,
//          and clean handling of note #hashtags.
// Layer: Space UI (gallery)

import {
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useMemo,
  useRef,
  useState,
} from "react";

import { CheckIcon, PlusIcon, TagIcon, XIcon } from "~/lib/icons";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import { cn } from "~/lib/utils";

import { Button } from "../../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { spaceItemDisplayTitle, type SpaceItem } from "../spaceItems";
import { useOptionalGallery } from "./GalleryContext";
import { useGalleryLocalStore } from "./galleryLocalStore";
import { countTags, normalizeTag, parseTagInput, type TagCount } from "./galleryModel";
import { useGT, T } from "gt-react";

const SUGGESTION_IDLE_LIMIT = 10;

export function SpaceItemTagEditor(props: {
  readonly items: readonly SpaceItem[];
  readonly compact?: boolean;
  readonly autoFocus?: boolean;
  readonly onNavigateTag?: ((tag: string) => void) | undefined;
  readonly onDraftCommitRef?: { current: (() => void) | null } | undefined;
}) {
  const gt = useGT();

  const { items, compact = false, autoFocus = false, onNavigateTag, onDraftCommitRef } = props;
  const gallery = useOptionalGallery();
  const localTags = useGalleryLocalStore((state) => state.tags);
  const definedTags = useGalleryLocalStore((state) => state.definedTags);
  const addTagsToItems = useGalleryLocalStore((state) => state.addTagsToItems);
  const removeTagFromItems = useGalleryLocalStore((state) => state.removeTagFromItems);

  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(!compact);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const itemKeys = useMemo(() => items.map((item) => item.key), [items]);
  const isBatch = items.length > 1;

  const tagCountsInSelection = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      const tags = gallery ? gallery.tagsOf(item) : (localTags[item.key] ?? []);
      for (const raw of new Set(tags.map(normalizeTag).filter(Boolean))) {
        map.set(raw, (map.get(raw) ?? 0) + 1);
      }
    }
    return map;
  }, [gallery, items, localTags]);

  const appliedTags = useMemo(
    () =>
      [...tagCountsInSelection.entries()]
        .map(([tag, count]) => ({ tag, count, partial: isBatch && count < items.length }))
        .toSorted(
          (a, b) => Number(a.partial) - Number(b.partial) || a.tag.localeCompare(b.tag, "zh-CN"),
        ),
    [isBatch, items.length, tagCountsInSelection],
  );

  const allTags: readonly TagCount[] = useMemo(
    () => gallery?.allTags ?? countTags(items, (item) => localTags[item.key] ?? [], definedTags),
    [definedTags, gallery, items, localTags],
  );

  const query = normalizeTag(draft);
  const parsedDraft = useMemo(() => parseTagInput(draft), [draft]);
  // The dialog lists every tag with the item's own ticked and first; the side panel shows the
  // item's tags as chips above, so its list offers only the others.
  const suggestions = useMemo(() => {
    const matched = query
      ? allTags.filter((entry) => entry.tag.includes(query))
      : compact
        ? allTags.filter((entry) => (tagCountsInSelection.get(entry.tag) ?? 0) < items.length)
        : allTags.toSorted(
            (a, b) =>
              (tagCountsInSelection.get(b.tag) ?? 0) - (tagCountsInSelection.get(a.tag) ?? 0),
          );
    const ordered = query
      ? matched.toSorted(
          (a, b) =>
            Number(b.tag.startsWith(query)) - Number(a.tag.startsWith(query)) ||
            b.count - a.count ||
            a.tag.localeCompare(b.tag, "zh-CN"),
        )
      : matched;
    return query || !compact ? ordered : ordered.slice(0, SUGGESTION_IDLE_LIMIT);
  }, [allTags, compact, items.length, query, tagCountsInSelection]);

  const newTagsInDraft = useMemo(() => {
    const existing = new Set(allTags.map((entry) => entry.tag));
    return parsedDraft.filter((tag) => !existing.has(tag));
  }, [allTags, parsedDraft]);

  const suppressKeysForTag = (tag: string): ReadonlySet<string> | undefined => {
    if (!gallery) return undefined;
    const keys = new Set(
      items.filter((item) => gallery.noteTagsOf(item).includes(tag)).map((item) => item.key),
    );
    return keys.size > 0 ? keys : undefined;
  };

  const commitDraft = (raw = draft): boolean => {
    const parsed = parseTagInput(raw);
    if (parsed.length === 0) return false;
    addTagsToItems(itemKeys, parsed);
    setDraft("");
    return true;
  };

  if (onDraftCommitRef) onDraftCommitRef.current = () => void commitDraft();

  const removeTag = (tag: string) => {
    const suppressNoteTagKeys = suppressKeysForTag(tag);
    removeTagFromItems(itemKeys, tag, suppressNoteTagKeys ? { suppressNoteTagKeys } : undefined);
  };

  const toggleTag = (tag: string) => {
    if ((tagCountsInSelection.get(tag) ?? 0) === items.length) removeTag(tag);
    else addTagsToItems(itemKeys, [tag]);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isImeComposingKeyEvent(event)) return;
    if (event.key === "Enter" || event.key === "," || event.key === "，") {
      event.preventDefault();
      commitDraft();
      return;
    }
    // Escape clears a draft first; on an empty field it closes the dialog as usual.
    if (event.key === "Escape" && (draft || compact)) {
      event.stopPropagation();
      setDraft("");
      if (compact) setAdding(false);
    }
  };

  const handleContainerBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const nextFocus = event.relatedTarget as Node | null;
    if (nextFocus && editorRef.current?.contains(nextFocus)) return;
    if (draft.trim()) commitDraft();
    if (compact) setAdding(false);
  };

  return (
    <div
      ref={editorRef}
      className="flex flex-col gap-2"
      data-gallery-tags
      onBlur={handleContainerBlur}
    >
      {compact ? (
        <span className="text-ui-xs text-muted-foreground">
          <T>Labels</T>
        </span>
      ) : null}
      {compact && appliedTags.length > 0 ? (
        <div
          className={cn(compact ? "flex flex-col gap-0.5" : "flex flex-wrap gap-1.5")}
          data-space-applied-tags
        >
          {appliedTags.map(({ tag, count, partial }) => (
            <span
              key={tag}
              className={cn(
                "group/tag inline-flex items-center gap-0.5",
                !compact &&
                  "rounded-full border border-border/80 bg-[var(--color-background-elevated-secondary)] py-0.5 ps-2 pe-0.5",
              )}
              data-space-tag-chip={tag}
            >
              {compact ? (
                <Button
                  size="xs"
                  variant="ghost"
                  className="justify-start px-1.5"
                  aria-label={gt("Tag {tag}", { tag })}
                  onClick={() => onNavigateTag?.(tag)}
                >
                  <span className="text-muted-foreground">#</span>
                  {tag}
                </Button>
              ) : partial ? (
                <Button
                  size="xs"
                  variant="ghost"
                  className="h-auto gap-1 rounded-full px-1 py-0 text-ui-xs text-muted-foreground hover:text-foreground"
                  aria-label={gt("Add tag {tag} to all selected items", { tag })}
                  onClick={() => addTagsToItems(itemKeys, [tag])}
                >
                  <span>#{tag}</span>
                  <span className="tabular-nums">
                    {count}/{items.length}
                  </span>
                </Button>
              ) : (
                <span className="text-ui-xs text-foreground">
                  <span className="text-muted-foreground">#</span>
                  {tag}
                </span>
              )}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Remove tag {tag}", { tag })}
                className={cn(
                  "rounded-full",
                  compact && "opacity-0 group-hover/tag:opacity-100 focus-visible:opacity-100",
                )}
                onClick={() => removeTag(tag)}
              >
                <XIcon aria-hidden className="size-3" />
              </Button>
            </span>
          ))}
        </div>
      ) : null}

      {adding ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <Input
              ref={inputRef}
              size="sm"
              autoFocus={autoFocus || compact}
              aria-label={gt("Add labels")}
              placeholder={compact ? gt("Enter tag name") : gt("Search or create a tag")}
              value={draft}
              onChange={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={handleKeyDown}
            />
            {!compact && parsedDraft.length > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                type="button"
                onClick={() => {
                  commitDraft();
                  inputRef.current?.focus();
                }}
              >
                <T>Add</T>
              </Button>
            ) : null}
          </div>
          {newTagsInDraft.length > 0 ? (
            <Button
              size="xs"
              variant="ghost"
              type="button"
              className="justify-start gap-1.5 px-2 text-foreground"
              data-space-tag-create-option
              onClick={() => {
                commitDraft();
                inputRef.current?.focus();
              }}
            >
              <PlusIcon aria-hidden className="size-3.5 text-muted-foreground" />
              <span className="truncate">
                <T>New tag</T> {newTagsInDraft.map((tag) => `#${tag}`).join(" ")}
              </span>
            </Button>
          ) : null}
          {suggestions.length > 0 ? (
            <div
              // Rows are 28px with 2px between, so the list ends on a whole row (5 or 7).
              className={cn(
                "flex flex-col gap-0.5 overflow-y-auto",
                compact ? "max-h-[148px]" : "max-h-[208px]",
              )}
              role="group"
              aria-label={gt("Existing tags")}
              data-space-tag-suggestions
            >
              {suggestions.map((entry) => {
                const count = tagCountsInSelection.get(entry.tag) ?? 0;
                const allSelected = count === items.length;
                const someSelected = isBatch && count > 0 && count < items.length;
                return (
                  <Button
                    key={entry.tag}
                    size="xs"
                    variant="ghost"
                    type="button"
                    aria-pressed={allSelected}
                    data-space-tag-suggestion={entry.tag}
                    className={cn(
                      "h-7 min-h-7 w-full shrink-0 justify-between px-2 font-normal",
                      allSelected && "text-foreground",
                    )}
                    onClick={() => {
                      toggleTag(entry.tag);
                      setDraft("");
                      inputRef.current?.focus();
                    }}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <TagIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{entry.tag}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-ui-xs tabular-nums text-muted-foreground">
                      {someSelected ? `${count}/${items.length}` : entry.count}
                      {allSelected ? (
                        <CheckIcon aria-hidden className="size-3.5 text-foreground" />
                      ) : null}
                    </span>
                  </Button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : (
        <Button
          size="xs"
          variant="ghost"
          type="button"
          className="justify-start self-start px-1.5 text-muted-foreground"
          onClick={() => setAdding(true)}
        >
          <PlusIcon aria-hidden />
          <T>Add labels</T>
        </Button>
      )}
    </div>
  );
}

export function SpaceTagDialog(props: {
  readonly items: readonly SpaceItem[];
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onNavigateTag?: ((tag: string) => void) | undefined;
}) {
  const { items, open, onOpenChange, onNavigateTag } = props;
  const gt = useGT();
  const commitRef = useRef<(() => void) | null>(null);
  const title =
    items.length === 1
      ? gt("Manage tags · {title}", { title: spaceItemDisplayTitle(items[0]!) })
      : gt("Manage tags ({count, plural, one {# selected} other {# selected}})", {
          count: items.length,
        });

  return (
    <Dialog open={open && items.length > 0} onOpenChange={onOpenChange}>
      {open && items.length > 0 ? (
        <DialogPopup className="max-w-sm" data-space-tag-dialog>
          <DialogHeader>
            <DialogTitle className="truncate">{title}</DialogTitle>
          </DialogHeader>
          <DialogPanel className="pt-2">
            <SpaceItemTagEditor
              items={items}
              autoFocus
              onNavigateTag={(tag) => {
                onOpenChange(false);
                onNavigateTag?.(tag);
              }}
              onDraftCommitRef={commitRef}
            />
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => {
                commitRef.current?.();
                onOpenChange(false);
              }}
            >
              <T>Done</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      ) : null}
    </Dialog>
  );
}
