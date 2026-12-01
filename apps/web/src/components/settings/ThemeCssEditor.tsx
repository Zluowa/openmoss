// FILE: ThemeCssEditor.tsx
// Purpose: A plain code box for a theme pack's custom styles: Tab indents, Enter keeps indentation.
// Layer: Web settings UI
// Exports: ThemeCssEditor
// Origin: Ported from apps/web/src/components/settings/ThemeCssEditor.tsx in T3 Code
//   (https://github.com/pingdotgg/t3code, MIT) at 1d1489d0b8 (PR #35247). Moss changes: Moss
//   control styles and the length limit.

import { THEME_CSS_MAX_LENGTH } from "@moss/contracts";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import { useId, useState, type KeyboardEvent } from "react";

import { cn } from "~/lib/utils";
import { SETTINGS_CONTROL_RADIUS_CLASS_NAME } from "~/settingsPanelStyles";
import { Button } from "../ui/button";
import { useGT, T } from "gt-react";

export function ThemeCssEditor({
  value,
  ariaLabel,
  onChange,
}: {
  value: string;
  ariaLabel: string;
  onChange: (value: string) => void;
}) {
  const gt = useGT();

  const hintId = useId();
  const [tabIndents, setTabIndents] = useState(true);

  function replaceSelection(editor: HTMLTextAreaElement, replacement: string) {
    // Native insertion preserves undo history for indentation as well as typing.
    if (!document.execCommand("insertText", false, replacement)) {
      editor.setRangeText(replacement, editor.selectionStart, editor.selectionEnd, "end");
    }
    onChange(editor.value);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (isImeComposingKeyEvent(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const editor = event.currentTarget;
    if (event.key === "Escape") {
      // The first Escape frees Tab for focus moves; it must not close Settings.
      if (!tabIndents) return;
      event.preventDefault();
      event.stopPropagation();
      setTabIndents(false);
      return;
    }
    if (event.key === "Tab" && tabIndents) {
      event.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      const lineStart = start === 0 ? 0 : editor.value.lastIndexOf("\n", start - 1) + 1;
      if (start === end && !event.shiftKey) {
        replaceSelection(editor, "  ");
      } else if (start === end) {
        const indent = editor.value.slice(lineStart).match(/^(?: {1,2}|\t)/)?.[0] ?? "";
        if (!indent) return;
        editor.setSelectionRange(lineStart, lineStart + indent.length);
        replaceSelection(editor, "");
        editor.setSelectionRange(
          Math.max(lineStart, start - indent.length),
          Math.max(lineStart, end - indent.length),
        );
      } else {
        // A selection ending at a line's start leaves that next line untouched.
        const blockEnd = end > start && editor.value[end - 1] === "\n" ? end - 1 : end;
        const selected = editor.value.slice(lineStart, blockEnd);
        const replacement = selected
          .split("\n")
          .map((line) => (event.shiftKey ? line.replace(/^(?: {1,2}|\t)/, "") : `  ${line}`))
          .join("\n");
        editor.setSelectionRange(lineStart, blockEnd);
        replaceSelection(editor, replacement);
        editor.setSelectionRange(lineStart, lineStart + replacement.length);
      }
    } else if (event.key === "Enter" && editor.selectionStart === editor.selectionEnd) {
      const precedingLine = editor.value.slice(0, editor.selectionStart).split("\n").at(-1) ?? "";
      const indent = precedingLine.match(/^[\t ]*/)?.[0] ?? "";
      event.preventDefault();
      replaceSelection(editor, `\n${indent}${precedingLine.trimEnd().endsWith("{") ? "  " : ""}`);
    }
  }

  return (
    <div className="space-y-2">
      <div
        className={cn(
          SETTINGS_CONTROL_RADIUS_CLASS_NAME,
          "overflow-hidden border border-[color:var(--color-border)] bg-[var(--color-background-elevated-secondary)] text-foreground focus-within:border-[color:var(--color-border-focus)]",
        )}
      >
        <textarea
          aria-label={ariaLabel}
          aria-describedby={hintId}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          translate="no"
          wrap="off"
          maxLength={THEME_CSS_MAX_LENGTH}
          data-theme-css-editor=""
          className="block h-52 w-full resize-y bg-transparent p-3 font-chat-code text-chat-code leading-5 outline-none"
          // oxlint-disable-next-line moss/no-untranslated-copy -- sample CSS
          placeholder={"[data-chat-header] {\n  border-bottom: 1px solid var(--color-border);\n}"}
          value={value}
          onFocus={() => setTabIndents(true)}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={handleKeyDown}
        />
      </div>
      {/* Read by screen readers only: the keys are the same as any code box. */}
      <p id={hintId} className="sr-only">
        {tabIndents
          ? gt("Tab indents. Shift+Tab unindents. Press Escape, then Tab to leave.")
          : gt("Tab moves to the next control.")}
      </p>
      <div className="flex justify-end">
        <Button size="xs" variant="outline" disabled={!value} onClick={() => onChange("")}>
          <T>Clear</T>
        </Button>
      </div>
    </div>
  );
}
