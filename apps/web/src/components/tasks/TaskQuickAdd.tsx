// FILE: TaskQuickAdd.tsx
// Purpose: The list's last row, where a new task is typed: Enter adds it, Tab adds it and
//          opens its card with the cursor in the note (⌘↵ there hands it to an agent),
//          Escape clears the line. A title the server
//          rejects comes back if nothing new was typed.
// Layer: Tasks UI component
// Exports: TaskQuickAdd

import { type KeyboardEvent, type RefObject, useState } from "react";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";

import { cn } from "~/lib/utils";
import {
  SIDEBAR_ROW_HEIGHT_CLASS_NAME,
  SIDEBAR_ROW_RADIUS_CLASS_NAME,
} from "../../sidebarRowStyles";
import { useGT, msg } from "gt-react";
import { m } from "~/i18n/catalog";

export function TaskQuickAdd({
  inputRef,
  placeholder = m(msg("Add a task")),
  onCreate,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  placeholder?: string;
  /** `open` asks to open the new task's card right away (Tab). */
  onCreate: (title: string, options: { open: boolean; onError: () => void }) => void;
}) {
  const gt = useGT();

  const [draftTitle, setDraftTitle] = useState("");

  const addTask = (open: boolean) => {
    const title = draftTitle.trim();
    if (title.length === 0) return false;
    setDraftTitle("");
    onCreate(title, {
      open,
      // Give the typed title back if the server didn't take it and nothing new was typed.
      onError: () => setDraftTitle((current) => (current.length === 0 ? title : current)),
    });
    return true;
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposingKeyEvent(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      addTask(false);
    } else if (event.key === "Tab" && !event.shiftKey) {
      // An empty line keeps Tab's usual focus move.
      if (addTask(true)) event.preventDefault();
    } else if (event.key === "Escape") {
      setDraftTitle("");
      event.currentTarget.blur();
    }
  };

  return (
    <label
      className={cn(
        "flex items-center gap-ui-gap-xs px-ui-pad-sm",
        SIDEBAR_ROW_HEIGHT_CLASS_NAME,
        SIDEBAR_ROW_RADIUS_CLASS_NAME,
      )}
    >
      <svg viewBox="0 0 18 18" fill="none" aria-hidden className="size-4.5 shrink-0">
        <circle
          cx="9"
          cy="9"
          r="7.25"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2 3"
          className="text-muted-foreground/45"
        />
      </svg>
      <input
        ref={inputRef}
        aria-label={gt("New task")}
        placeholder={placeholder}
        value={draftTitle}
        onChange={(event) => setDraftTitle(event.target.value)}
        onKeyDown={handleKeyDown}
        className="font-system-ui h-control min-w-0 flex-1 bg-transparent text-ui text-foreground outline-none placeholder:text-muted-foreground/70"
      />
    </label>
  );
}
