// FILE: PageShortcutsDialog.tsx
// Purpose: 键盘快捷键 for a 资料空间 page: the keys the page editor answers, grouped the way a
//          person looks for them (writing, blocks, find, comments and AI).
// Layer: Space page chrome
// Exports: PageShortcutsDialog, PAGE_SHORTCUT_GROUPS

import { isMacNavigatorPlatform } from "~/lib/utils";

import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../../ui/dialog";
import { Kbd, KbdGroup } from "../../ui/kbd";
import { T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

/** Keys as written for Windows; `Mod` is Ctrl there and ⌘ on a Mac. */
export const PAGE_SHORTCUT_GROUPS: readonly {
  title: string;
  rows: readonly { label: string; keys: readonly string[] }[];
}[] = [
  {
    title: m(msg("Writing")),
    rows: [
      { label: m(msg("Insert")), keys: ["/"] },
      { label: m(msg("Mention a page, file, or Moss")), keys: ["@"] },
      { label: m(msg("Bold")), keys: ["Mod", "B"] },
      { label: m(msg("Italic")), keys: ["Mod", "I"] },
      { label: m(msg("Strikethrough")), keys: ["Mod", "Shift", "S"] },
      { label: m(msg("Inline code")), keys: ["Mod", "E"] },
      { label: m(msg("Link")), keys: ["Mod", "K"] },
      { label: m(msg("New line within the same block")), keys: ["Shift", "Enter"] },
      { label: m(msg("Undo")), keys: ["Mod", "Z"] },
      { label: m(msg("Redo")), keys: ["Mod", "Shift", "Z"] },
    ],
  },
  {
    title: m(msg("Blocks")),
    rows: [
      { label: m(msg("Heading 1–6")), keys: ["Mod", "Alt", "1–6"] },
      { label: m(msg("Code block")), keys: ["Mod", "Alt", "8"] },
      { label: m(msg("Select current block")), keys: ["Esc"] },
      { label: m(msg("Duplicate block")), keys: ["Mod", "D"] },
      { label: m(msg("Move block up")), keys: ["Mod", "Shift", "↑"] },
      { label: m(msg("Move block down")), keys: ["Mod", "Shift", "↓"] },
      { label: m(msg("Indent list, next table cell")), keys: ["Tab"] },
      { label: m(msg("Outdent, previous table cell")), keys: ["Shift", "Tab"] },
    ],
  },
  {
    title: m(msg("Find")),
    rows: [
      { label: m(msg("Find in page")), keys: ["Mod", "F"] },
      { label: m(msg("Find and replace")), keys: ["Mod", "H"] },
      { label: m(msg("Next result")), keys: ["Enter"] },
      { label: m(msg("Previous result")), keys: ["Shift", "Enter"] },
      { label: m(msg("Page navigation")), keys: ["Mod", "Shift", "E"] },
    ],
  },
  {
    title: m(msg("Comments and AI")),
    rows: [
      { label: m(msg("Comment on selected text")), keys: ["Mod", "Alt", "M"] },
      { label: m(msg("Next / previous comment")), keys: ["Alt", "↓ ↑"] },
      { label: m(msg("Edit selection with AI")), keys: ["Mod", "J"] },
      { label: m(msg("Send comment")), keys: ["Enter"] },
      { label: m(msg("New line in comment")), keys: ["Shift", "Enter"] },
    ],
  },
];

export function PageShortcutsDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mac = isMacNavigatorPlatform();
  const key = (name: string) =>
    name === "Mod" ? (mac ? "⌘" : "Ctrl") : name === "Alt" && mac ? "⌥" : name;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Keyboard shortcuts</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2" data-page-shortcuts>
            {PAGE_SHORTCUT_GROUPS.map((group) => (
              <section key={group.title} className="flex flex-col gap-1">
                <h3 className="mb-1 text-ui-sm font-medium text-muted-foreground">{group.title}</h3>
                {group.rows.map((row) => (
                  <div key={row.label} className="flex min-h-7 items-center justify-between gap-3">
                    <span className="text-ui">{row.label}</span>
                    <KbdGroup>
                      {row.keys.map((name, index) => (
                        <Kbd key={`${index}:${name}`}>{key(name)}</Kbd>
                      ))}
                    </KbdGroup>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
