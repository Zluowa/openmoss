// Purpose: Shared Local/Worktree chip and menu for the full and floating composers.
import type { ThreadEnvironmentMode } from "@moss/contracts";
import type { ReactNode } from "react";
import { CheckIcon, ChevronDownIcon, HandoffIcon, WorktreeIcon } from "~/lib/icons";
import { CentralIcon } from "~/lib/central-icons";
import {
  threadEnvironmentLabelText,
  type ThreadEnvironmentPresentation,
} from "~/lib/threadEnvironment";
import { COMPOSER_TOOLBAR_PICKER_TRIGGER_CLASS_NAME } from "./composerPickerStyles";
import { ComposerPickerMenuPopup } from "./ComposerPickerMenuPopup";
import {
  ENVIRONMENT_ROW_CLASS_NAME,
  ENVIRONMENT_ROW_ICON_CLASS_NAME,
  EnvironmentRowBody,
  EnvironmentRowChevron,
} from "./environment/EnvironmentRow";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuTrigger } from "../ui/menu";
import { useGT, T } from "gt-react";

/** Leading glyph treatment shared by every "Work in" menu row (16px, muted). */
const ENV_MENU_ICON_CLASS_NAME = "size-4 text-muted-foreground";

/**
 * One row of the "Work in" menu: `[glyph] [label …grows] [✓ when selected]`.
 * Centralizes the icon/label/check treatment so the local, worktree, and handoff
 * entries stay on one grid instead of repeating the same class strings per row.
 */
function WorkInMenuItem({
  icon,
  label,
  selected: selectedProp,
  disabled: disabledProp,
  onSelect,
}: {
  icon: ReactNode;
  label: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}) {
  const selected = selectedProp ?? false;
  const disabled = disabledProp ?? false;
  return (
    <MenuItem disabled={disabled} {...(onSelect ? { onClick: onSelect } : {})}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {selected ? (
        <CheckIcon className="size-4 shrink-0 text-[var(--color-text-foreground)]" />
      ) : null}
    </MenuItem>
  );
}

interface ComposerEnvironmentPickerProps {
  environmentPresentation: ThreadEnvironmentPresentation;
  onEnvModeChange: (mode: ThreadEnvironmentMode) => void;
  canSwitchToWorktree: boolean;
  canHandoffToLocal?: boolean;
  canHandoffToWorktree?: boolean;
  onHandoffToLocal?: (() => void) | undefined;
  onHandoffToWorktree?: (() => void) | undefined;
  handoffBusy?: boolean | undefined;
  isPanel?: boolean;
  disabled?: boolean;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children?: ReactNode;
}

export function ComposerEnvironmentPicker({
  environmentPresentation,
  onEnvModeChange,
  canSwitchToWorktree,
  canHandoffToLocal = false,
  canHandoffToWorktree = false,
  onHandoffToLocal,
  onHandoffToWorktree,
  handoffBusy = false,
  isPanel = false,
  disabled = false,
  onOpenChange,
  children,
}: ComposerEnvironmentPickerProps) {
  const gt = useGT();

  const envGlyph = (className: string) =>
    environmentPresentation.mode === "local" ? (
      <CentralIcon name="macbook-air" className={className} />
    ) : (
      <WorktreeIcon className={className} />
    );
  return (
    <Menu onOpenChange={onOpenChange}>
      <MenuTrigger
        disabled={disabled}
        render={
          <button
            type="button"
            data-composer-environment-picker="true"
            className={
              isPanel
                ? ENVIRONMENT_ROW_CLASS_NAME
                : `${COMPOSER_TOOLBAR_PICKER_TRIGGER_CLASS_NAME} shrink-0`
            }
          />
        }
      >
        {isPanel ? (
          <EnvironmentRowBody
            icon={envGlyph(ENVIRONMENT_ROW_ICON_CLASS_NAME)}
            label={threadEnvironmentLabelText(environmentPresentation.shortLabel)}
            trailing={<EnvironmentRowChevron />}
          />
        ) : (
          <>
            {envGlyph("size-4")}
            {threadEnvironmentLabelText(environmentPresentation.shortLabel)}
            <ChevronDownIcon className="size-3 opacity-60" />
          </>
        )}
      </MenuTrigger>
      <ComposerPickerMenuPopup
        data-composer-environment-menu="true"
        align="start"
        side={isPanel ? "bottom" : "top"}
        sideOffset={6}
        className="w-60 min-w-60"
      >
        <MenuGroup>
          <MenuGroupLabel>
            <T>Work in</T>
          </MenuGroupLabel>
          {environmentPresentation.mode === "local" ? (
            <WorkInMenuItem
              icon={<CentralIcon name="macbook-air" className={ENV_MENU_ICON_CLASS_NAME} />}
              label={threadEnvironmentLabelText(environmentPresentation.localOptionLabel)}
              selected
            />
          ) : (
            <WorkInMenuItem
              icon={<CentralIcon name="macbook-air" className={ENV_MENU_ICON_CLASS_NAME} />}
              label={threadEnvironmentLabelText(environmentPresentation.localOptionLabel)}
              onSelect={() => onEnvModeChange("local")}
            />
          )}
          {canSwitchToWorktree ? (
            <WorkInMenuItem
              icon={<WorktreeIcon className={ENV_MENU_ICON_CLASS_NAME} />}
              label={gt("New worktree")}
              onSelect={() => onEnvModeChange("worktree")}
            />
          ) : null}
          {environmentPresentation.mode === "worktree" && !canHandoffToLocal ? (
            <WorkInMenuItem
              icon={<WorktreeIcon className={ENV_MENU_ICON_CLASS_NAME} />}
              label={threadEnvironmentLabelText(environmentPresentation.worktreeOptionLabel)}
              selected
            />
          ) : null}
          {canHandoffToWorktree && onHandoffToWorktree ? (
            <WorkInMenuItem
              icon={<WorktreeIcon className={ENV_MENU_ICON_CLASS_NAME} />}
              label={gt("Hand off to new worktree")}
              disabled={handoffBusy}
              onSelect={() => onHandoffToWorktree()}
            />
          ) : null}
          {canHandoffToLocal && onHandoffToLocal ? (
            <WorkInMenuItem
              icon={<HandoffIcon className={ENV_MENU_ICON_CLASS_NAME} strokeWidth={1.75} />}
              label={gt("Hand off to local")}
              disabled={handoffBusy}
              onSelect={() => onHandoffToLocal()}
            />
          ) : null}
        </MenuGroup>

        {children}
      </ComposerPickerMenuPopup>
    </Menu>
  );
}
