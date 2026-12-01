// FILE: KeyboardShortcutsSettingsPanel.tsx
// Purpose: Settings → Keybindings: every built-in command with its shortcuts, each one
//          changed, added, or removed in place, plus the reset back to what ships.
// Layer: Settings UI components
// Depends on: the shortcut editor model, the recorder dialog, server keybindings config, and the Kbd pill.

import type {
  ResolvedKeybindingsConfig,
  ServerConfig,
  ServerKeybindingEdit,
} from "@moss/contracts";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { IconButton } from "~/components/ui/icon-button";
import { SearchInput } from "~/components/ui/search-input";
import { Kbd, ShortcutKbd } from "~/components/ui/kbd";
import { toastManager } from "~/components/ui/toast";
import { showConfirmDialogFallback } from "~/confirmDialogFallback";
import {
  buildShortcutEditorRows,
  filterShortcutEditorRows,
  shortcutRemoveEdits,
  type ShortcutEditorBinding,
  type ShortcutEditorRow,
  type ShortcutEditorSource,
} from "~/keybindingEditor";
import { CentralIcon } from "~/lib/central-icons";
import { AddPlusIcon, PencilIcon, TrashCanIcon } from "~/lib/icons";
import { ensureNativeApi, readNativeApi } from "~/nativeApi";
import { serverConfigQueryOptions, serverQueryKeys } from "~/lib/serverReactQuery";
import { cn, getNavigatorPlatform, isMacPlatform } from "~/lib/utils";
import {
  SETTINGS_CARD_ROW_CLASS_NAME,
  SETTINGS_CARD_ROW_TITLE_CLASS_NAME,
} from "~/settingsPanelStyles";
import { SettingsCard, SettingsEmptyState } from "./SettingsPanelPrimitives";
import { SettingsRestoreDefaultsButton } from "./SettingControls";
import { ShortcutRecorderDialog, type ShortcutRecorderTarget } from "./ShortcutRecorderDialog";
import { useGT, T, Var } from "gt-react";

// Stable empty reference while the server config query is still loading.
const EMPTY_KEYBINDINGS: ResolvedKeybindingsConfig = [];

/** The live bindings as editor rows, and the one call that changes them. */
function useShortcutEditor() {
  const gt = useGT();

  const serverConfigQuery = useQuery(serverConfigQueryOptions());
  const queryClient = useQueryClient();
  const source: ShortcutEditorSource = {
    keybindings: serverConfigQuery.data?.keybindings ?? EMPTY_KEYBINDINGS,
    defaultKeybindings: serverConfigQuery.data?.defaultKeybindings,
    platform: getNavigatorPlatform(),
  };

  const applyEdits = async (edits: ServerKeybindingEdit[]): Promise<boolean> => {
    if (edits.length === 0) return true;
    try {
      const result = await ensureNativeApi().realtimeVoice.editKeybindings({ edits });
      // Issues arrive with the config update that follows the write; the edit reply
      // does not carry them.
      queryClient.setQueryData(serverQueryKeys.config(), (current: ServerConfig | undefined) =>
        current ? { ...current, keybindings: result.keybindings } : current,
      );
      return true;
    } catch {
      // The server refuses edits made from bindings that changed in the meantime; load
      // the current ones so the list and an open dialog show what is really there.
      void queryClient.invalidateQueries({ queryKey: serverQueryKeys.config() });
      toastManager.add({ type: "error", title: gt("Could not change shortcuts") });
      return false;
    }
  };

  return {
    source,
    rows: buildShortcutEditorRows(source),
    isLoading: serverConfigQuery.data === undefined,
    applyEdits,
  };
}

/** Header action for the Keybindings section: puts every built-in shortcut back. */
export function KeyboardShortcutsResetButton() {
  const gt = useGT();

  const { rows, isLoading, applyEdits } = useShortcutEditor();
  const [isResetting, setIsResetting] = useState(false);
  const customized = rows.some((row) => !row.isDefault);

  const resetAll = async () => {
    const message = [
      gt("Restore all shortcuts to their defaults?"),
      gt("Shortcuts for project scripts are kept."),
    ].join("\n");
    const api = readNativeApi();
    const confirmed = api
      ? await api.dialogs.confirm(message)
      : await showConfirmDialogFallback(message);
    if (!confirmed) return;
    setIsResetting(true);
    try {
      if (await applyEdits([{ type: "reset" }])) {
        toastManager.add({ type: "success", title: gt("Shortcuts reset to defaults") });
      }
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <SettingsRestoreDefaultsButton
      disabled={isLoading || !customized || isResetting}
      onClick={() => void resetAll()}
    />
  );
}

export function KeyboardShortcutsSettingsPanel() {
  const gt = useGT();

  const { source, rows, isLoading, applyEdits } = useShortcutEditor();
  const [query, setQuery] = useState("");
  const [recorderTarget, setRecorderTarget] = useState<ShortcutRecorderTarget | null>(null);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const recorderSessionRef = useRef(0);
  const [isRemoving, setIsRemoving] = useState(false);
  const filteredRows = filterShortcutEditorRows(rows, query);

  const record = (row: ShortcutEditorRow, binding: ShortcutEditorBinding | null) => {
    recorderSessionRef.current += 1;
    setRecorderTarget({ row, binding, session: recorderSessionRef.current });
    setRecorderOpen(true);
  };
  const remove = async (binding: ShortcutEditorBinding) => {
    if (isRemoving) return;
    setIsRemoving(true);
    try {
      await applyEdits(shortcutRemoveEdits(binding));
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="relative w-full">
        <SearchInput
          type="search"
          nativeInput
          placeholder={gt("Search shortcuts")}
          value={query}
          aria-label={gt("Search shortcuts")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            }
          }}
          className="[&>[data-slot=input]]:pr-9"
        />
        {/* Shortcuts are searchable too; the hint shows this computer's modifier key. */}
        {isMacPlatform(getNavigatorPlatform()) ? (
          <CentralIcon
            name="cmd-box"
            className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/70"
          />
        ) : (
          <Kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2">
            Ctrl
          </Kbd>
        )}
      </div>

      {isLoading ? (
        <SettingsEmptyState>
          <T>Loading shortcuts…</T>
        </SettingsEmptyState>
      ) : filteredRows.length > 0 ? (
        <SettingsCard>
          {filteredRows.map((row) => (
            <ShortcutRow
              key={row.id}
              row={row}
              disabled={isRemoving}
              onRecord={(binding) => record(row, binding)}
              onRemove={(binding) => void remove(binding)}
            />
          ))}
        </SettingsCard>
      ) : (
        <SettingsEmptyState>
          <T>
            No shortcuts match &ldquo;<Var>{query}</Var>&rdquo;.
          </T>
        </SettingsEmptyState>
      )}

      <ShortcutRecorderDialog
        open={recorderOpen}
        target={recorderTarget}
        source={source}
        onOpenChange={setRecorderOpen}
        onApply={applyEdits}
      />
    </div>
  );
}

function ShortcutRow({
  row,
  disabled,
  onRecord,
  onRemove,
}: {
  row: ShortcutEditorRow;
  disabled: boolean;
  onRecord: (binding: ShortcutEditorBinding | null) => void;
  onRemove: (binding: ShortcutEditorBinding) => void;
}) {
  const gt = useGT();

  return (
    <div
      className={cn(
        SETTINGS_CARD_ROW_CLASS_NAME,
        // Tighter than a regular settings row: this list runs to dozens of commands. The
        // density setting still scales it.
        "group/shortcut flex flex-wrap items-center gap-x-3 gap-y-1.5 py-[calc(var(--app-density-settings-row-padding-y,0.625rem)*0.6)]",
      )}
    >
      <div className="min-w-0 flex-1 basis-48">
        <div className={cn(SETTINGS_CARD_ROW_TITLE_CLASS_NAME, "leading-snug")}>{row.label}</div>
      </div>
      <div className="flex min-w-0 max-w-full flex-col gap-0.5">
        {row.bindings.length > 0 ? (
          row.bindings.map((binding, index) => (
            <div key={binding.id} className="flex min-h-6 flex-wrap items-center gap-0.5">
              <ShortcutKbd shortcutLabel={binding.label} groupClassName="mr-1.5 shrink-0" />
              <IconButton
                label={gt("Change the shortcut {label} for {label2}", {
                  label: binding.label,
                  label2: row.label,
                })}
                tooltip={gt("Change shortcut")}
                disabled={disabled}
                onClick={() => onRecord(binding)}
              >
                <PencilIcon className="size-3" />
              </IconButton>
              {index === row.bindings.length - 1 ? (
                <IconButton
                  label={gt("Add another shortcut for {label}", { label: row.label })}
                  tooltip={gt("Add another shortcut")}
                  className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover/shortcut:opacity-100 pointer-coarse:opacity-100"
                  disabled={disabled}
                  onClick={() => onRecord(null)}
                >
                  <AddPlusIcon className="size-3" />
                </IconButton>
              ) : null}
              <IconButton
                label={gt("Remove the shortcut {label} from {label2}", {
                  label: binding.label,
                  label2: row.label,
                })}
                tooltip={gt("Remove shortcut")}
                className="ml-auto"
                disabled={disabled}
                onClick={() => onRemove(binding)}
              >
                <TrashCanIcon />
              </IconButton>
            </div>
          ))
        ) : (
          <div className="flex min-h-6 flex-wrap items-center gap-0.5">
            <span className="mr-1.5 text-ui text-muted-foreground">
              <T>Unassigned</T>
            </span>
            <IconButton
              label={gt("Set a shortcut for {label}", { label: row.label })}
              tooltip={gt("Set shortcut")}
              disabled={disabled}
              onClick={() => onRecord(null)}
            >
              <PencilIcon className="size-3" />
            </IconButton>
            {/* Empty slots where a bound row has add and remove, so the pencils line up. */}
            <span aria-hidden className="size-6 shrink-0" />
            <span aria-hidden className="ml-auto size-6 shrink-0" />
          </div>
        )}
      </div>
    </div>
  );
}
