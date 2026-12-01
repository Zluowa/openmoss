// FILE: KanbanTaskExtrasMenu.tsx
// Purpose: Compact plus-menu for kanban task mode/environment toggles.
// Layer: Kanban UI component
// Exports: KanbanTaskExtrasMenu

import type { ProviderInteractionMode } from "@moss/contracts";

import {
  ComposerPickerMenuPopup,
  ComposerPickerMenuSubPopup,
} from "~/components/chat/ComposerPickerMenuPopup";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import { CentralIcon } from "~/lib/central-icons";
import { BugIcon, ListTodoIcon, MessageCircleIcon, PlusIcon, WorktreeIcon } from "~/lib/icons";
import type { DraftThreadEnvMode } from "../../composerDraftStore";
import { useGT, T } from "gt-react";

interface KanbanTaskExtrasMenuProps {
  readonly interactionMode: ProviderInteractionMode;
  readonly onInteractionModeChange: (mode: ProviderInteractionMode) => void;
  readonly envMode: DraftThreadEnvMode;
  readonly onEnvModeChange: (mode: DraftThreadEnvMode) => void;
}

/**
 * The composer `+` analog: a single chrome icon button hosting the task's quick
 * toggles (Plan mode and Local/Worktree environment), mirroring how the
 * composer's ComposerExtrasMenu collapses mode switches behind one `+`.
 */
export function KanbanTaskExtrasMenu({
  interactionMode,
  onInteractionModeChange,
  envMode,
  onEnvModeChange,
}: KanbanTaskExtrasMenuProps) {
  const gt = useGT();

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="chrome"
            className="shrink-0 rounded-control"
            aria-label={gt("Task options")}
          />
        }
      >
        <PlusIcon aria-hidden="true" className="size-4" />
      </MenuTrigger>
      <ComposerPickerMenuPopup align="start">
        <MenuSub>
          <MenuSubTrigger>
            <T>Mode</T>
          </MenuSubTrigger>
          <ComposerPickerMenuSubPopup>
            <MenuRadioGroup
              value={interactionMode}
              onValueChange={(value) => {
                if (value === "default" || value === "plan" || value === "debug") {
                  onInteractionModeChange(value);
                }
              }}
            >
              <MenuRadioItem value="default">
                <span className="inline-flex items-center gap-2">
                  <MessageCircleIcon className="size-4 shrink-0" />
                  <T>Default</T>
                </span>
              </MenuRadioItem>
              <MenuRadioItem value="plan">
                <span className="inline-flex items-center gap-2">
                  <ListTodoIcon className="size-4 shrink-0" />
                  <T>Plan</T>
                </span>
              </MenuRadioItem>
              <MenuRadioItem value="debug">
                <span className="inline-flex items-center gap-2">
                  <BugIcon className="size-4 shrink-0" />
                  <T>Debug</T>
                </span>
              </MenuRadioItem>
            </MenuRadioGroup>
          </ComposerPickerMenuSubPopup>
        </MenuSub>
        <MenuSeparator />
        <MenuRadioGroup
          value={envMode}
          onValueChange={(value) => {
            if (value === "local" || value === "worktree") {
              onEnvModeChange(value);
            }
          }}
        >
          <MenuRadioItem value="local">
            <span className="inline-flex items-center gap-2">
              <CentralIcon name="macbook-air" className="size-4 shrink-0" />
              <T>Local</T>
            </span>
          </MenuRadioItem>
          <MenuRadioItem value="worktree">
            <span className="inline-flex items-center gap-2">
              <WorktreeIcon className="size-4 shrink-0" aria-hidden />
              <T>Worktree</T>
            </span>
          </MenuRadioItem>
        </MenuRadioGroup>
      </ComposerPickerMenuPopup>
    </Menu>
  );
}
