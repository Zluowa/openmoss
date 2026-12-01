import type { ProjectScript, ProjectScriptIcon, ResolvedKeybindingsConfig } from "@moss/contracts";
import {
  BugIcon,
  ChevronDownIcon,
  FlaskConicalIcon,
  HammerIcon,
  ListChecksIcon,
  PlayIcon,
  PlusIcon,
  PlusSignIcon,
  SettingsIcon,
} from "~/lib/icons";
import React, { type FormEvent, type KeyboardEvent, useCallback, useMemo, useState } from "react";

import {
  keybindingValueForCommand,
  decodeProjectScriptKeybindingRule,
} from "~/lib/projectScriptKeybindings";
import {
  commandForProjectScript,
  nextProjectScriptId,
  primaryProjectScript,
} from "~/projectScripts";
import { shortcutLabelForCommand } from "~/keybindings";
import { keybindingFromKeyboardEvent } from "~/lib/keybindingCapture";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import {
  CHAT_HEADER_SPLIT_LEADING_CLASS_NAME,
  CHAT_HEADER_SPLIT_TRAILING_CLASS_NAME,
  ChatHeaderIconButton,
  ChatHeaderSplitDivider,
  ChatHeaderSplitGroup,
} from "./chat/chatHeaderControls";
import { ComposerPickerMenuPopup } from "./chat/ComposerPickerMenuPopup";
import {
  ENVIRONMENT_ROW_CLASS_NAME,
  ENVIRONMENT_ROW_ICON_CLASS_NAME,
  EnvironmentRow,
  EnvironmentRowBody,
  EnvironmentRowChevron,
} from "./chat/environment/EnvironmentRow";
import { useTranslation } from "~/localization";
import { cn } from "~/lib/utils";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Menu, MenuItem, MenuShortcut, MenuTrigger } from "./ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "./ui/popover";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";
import { useGT, T, Var, msg } from "gt-react";
import { m } from "~/i18n/catalog";

const SCRIPT_ICONS: Array<{ id: ProjectScriptIcon; label: string }> = [
  { id: "play", label: m(msg("Play")) },
  { id: "test", label: m(msg("Test")) },
  { id: "lint", label: m(msg("Lint")) },
  { id: "configure", label: m(msg("Configure")) },
  { id: "build", label: m(msg("Build")) },
  { id: "debug", label: m(msg("Debug")) },
];

function ScriptIcon({
  icon,
  className: classNameProp,
}: {
  icon: ProjectScriptIcon;
  className?: string;
}) {
  const className = classNameProp ?? "size-4";
  if (icon === "test") return <FlaskConicalIcon className={className} />;
  if (icon === "lint") return <ListChecksIcon className={className} />;
  if (icon === "configure") return <SettingsIcon className={className} />;
  if (icon === "build") return <HammerIcon className={className} />;
  if (icon === "debug") return <BugIcon className={className} />;
  return <PlayIcon className={className} />;
}

export interface NewProjectScriptInput {
  name: string;
  command: string;
  icon: ProjectScriptIcon;
  runOnWorktreeCreate: boolean;
  keybinding: string | null;
}

interface ProjectScriptsControlProps {
  scripts: ProjectScript[];
  keybindings: ResolvedKeybindingsConfig;
  preferredScriptId?: string | null;
  showInlineControls?: boolean;
  /**
   * `toolbar` (default) is the chat-header split button; `panel` renders the upstream
   * thread-details rows in the Environment card: "Run <action> ▾" once an action
   * exists, "Add project script" before that.
   */
  displayMode?: "toolbar" | "panel";
  onRunScript: (script: ProjectScript) => void;
  onAddScript: (input: NewProjectScriptInput) => Promise<void> | void;
  onUpdateScript: (scriptId: string, input: NewProjectScriptInput) => Promise<void> | void;
  onDeleteScript: (scriptId: string) => Promise<void> | void;
}

export default function ProjectScriptsControl({
  scripts,
  keybindings,
  preferredScriptId: preferredScriptIdProp,
  showInlineControls: showInlineControlsProp,
  displayMode: displayModeProp,
  onRunScript,
  onAddScript,
  onUpdateScript,
  onDeleteScript,
}: ProjectScriptsControlProps) {
  const gt = useGT();

  const preferredScriptId = preferredScriptIdProp ?? null;
  const showInlineControls = showInlineControlsProp ?? true;
  const isPanel = (displayModeProp ?? "toolbar") === "panel";
  const { format, t } = useTranslation();
  const addScriptFormId = React.useId();
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [icon, setIcon] = useState<ProjectScriptIcon>("play");
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [runOnWorktreeCreate, setRunOnWorktreeCreate] = useState(false);
  const [keybinding, setKeybinding] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  // Manual memoization kept: this file does not compile under React Compiler (see compile-report).
  const primaryScript = useMemo(() => {
    if (preferredScriptId) {
      const preferred = scripts.find((script) => script.id === preferredScriptId);
      if (preferred) return preferred;
    }
    return primaryProjectScript(scripts);
  }, [preferredScriptId, scripts]);
  const isEditing = editingScriptId !== null;
  const actionMenuItemClassName =
    "group grid min-h-9 grid-cols-[1rem_minmax(0,1fr)_1.5rem] items-center gap-2 rounded-control-xs px-2.5 py-1.5 text-ui-lg leading-none data-highlighted:bg-transparent data-highlighted:text-foreground hover:bg-[var(--color-background-button-secondary-hover)] hover:text-foreground focus-visible:bg-[var(--color-background-button-secondary-hover)] focus-visible:text-foreground data-highlighted:hover:bg-[var(--color-background-button-secondary-hover)] data-highlighted:hover:text-foreground data-highlighted:focus-visible:bg-[var(--color-background-button-secondary-hover)] data-highlighted:focus-visible:text-foreground [&>svg,&>[data-slot=central-icon]]:mx-0 [&>svg,&>[data-slot=central-icon]]:size-4";

  const captureKeybinding = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Tab") return;
    event.preventDefault();
    if (event.key === "Backspace" || event.key === "Delete") {
      setKeybinding("");
      return;
    }
    const next = keybindingFromKeyboardEvent(event);
    if (!next) return;
    setKeybinding(next);
  };

  const submitAddScript = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedCommand = command.trim();
    if (trimmedName.length === 0) {
      setValidationError(gt("Name is required."));
      return;
    }
    if (trimmedCommand.length === 0) {
      setValidationError(gt("Command is required."));
      return;
    }

    setValidationError(null);
    try {
      const scriptIdForValidation =
        editingScriptId ??
        nextProjectScriptId(
          trimmedName,
          scripts.map((script) => script.id),
        );
      const keybindingRule = decodeProjectScriptKeybindingRule({
        keybinding,
        command: commandForProjectScript(scriptIdForValidation),
      });
      const payload = {
        name: trimmedName,
        command: trimmedCommand,
        icon,
        runOnWorktreeCreate,
        keybinding: keybindingRule?.key ?? null,
      } satisfies NewProjectScriptInput;
      if (editingScriptId) {
        await onUpdateScript(editingScriptId, payload);
      } else {
        await onAddScript(payload);
      }
      setDialogOpen(false);
      setIconPickerOpen(false);
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : gt("Failed to save action."));
    }
  };

  const openAddDialog = () => {
    setEditingScriptId(null);
    setName("");
    setCommand("");
    setIcon("play");
    setIconPickerOpen(false);
    setRunOnWorktreeCreate(false);
    setKeybinding("");
    setValidationError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (script: ProjectScript) => {
    setEditingScriptId(script.id);
    setName(script.name);
    setCommand(script.command);
    setIcon(script.icon);
    setIconPickerOpen(false);
    setRunOnWorktreeCreate(script.runOnWorktreeCreate);
    setKeybinding(keybindingValueForCommand(keybindings, commandForProjectScript(script.id)) ?? "");
    setValidationError(null);
    setDialogOpen(true);
  };

  const confirmDeleteScript = useCallback(() => {
    if (!editingScriptId) return;
    setDeleteConfirmOpen(false);
    setDialogOpen(false);
    void onDeleteScript(editingScriptId);
  }, [editingScriptId, onDeleteScript]);

  const scriptsMenuPopup = (align: "start" | "end") => (
    <ComposerPickerMenuPopup align={align} className="min-w-64" sideOffset={8}>
      {scripts.map((script) => {
        const shortcutLabel = shortcutLabelForCommand(
          keybindings,
          commandForProjectScript(script.id),
        );
        return (
          <MenuItem
            key={script.id}
            className={actionMenuItemClassName}
            onClick={() => onRunScript(script)}
          >
            <ScriptIcon icon={script.icon} className="size-4 text-muted-foreground" />
            <span className="min-w-0 truncate">
              {script.runOnWorktreeCreate
                ? gt("{name} (setup)", { name: script.name })
                : script.name}
            </span>
            <span className="flex min-w-0 items-center justify-end">
              {shortcutLabel && (
                <MenuShortcut className="ms-0 transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0">
                  {shortcutLabel}
                </MenuShortcut>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-6 rounded-control-xs opacity-50 transition-opacity sm:pointer-events-none sm:opacity-0 sm:group-hover:pointer-events-auto sm:group-hover:opacity-100 sm:group-focus-visible:pointer-events-auto sm:group-focus-visible:opacity-100"
                aria-label={gt("Edit {name}", { name: script.name })}
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  openEditDialog(script);
                }}
              >
                <SettingsIcon className="size-4" />
              </Button>
            </span>
          </MenuItem>
        );
      })}
      <MenuItem className={actionMenuItemClassName} onClick={openAddDialog}>
        <PlusIcon className="size-4 text-muted-foreground" />
        <span className="col-span-2 min-w-0 truncate">
          <T>Add action</T>
        </span>
      </MenuItem>
    </ComposerPickerMenuPopup>
  );

  const panelControls = !showInlineControls ? null : primaryScript ? (
    // Split row, as in the upstream card: run the preferred action, or pick another.
    <div className="group/details-split flex w-full min-w-0 items-center rounded-row">
      <button
        type="button"
        className={cn(ENVIRONMENT_ROW_CLASS_NAME, "min-w-0 flex-1")}
        aria-label={format("chat.environment.runScript", { name: primaryScript.name })}
        onClick={() => onRunScript(primaryScript)}
      >
        <EnvironmentRowBody
          icon={
            <ScriptIcon icon={primaryScript.icon} className={ENVIRONMENT_ROW_ICON_CLASS_NAME} />
          }
          label={format("chat.environment.runScript", { name: primaryScript.name })}
        />
      </button>
      <span
        aria-hidden
        className="h-4 w-px shrink-0 bg-transparent group-hover/details-split:bg-border"
      />
      <Menu highlightItemOnHover={false}>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={t("chat.environment.scriptActions")}
              className={cn(ENVIRONMENT_ROW_CLASS_NAME, "w-8 shrink-0 justify-center px-0")}
            />
          }
        >
          <EnvironmentRowChevron />
        </MenuTrigger>
        {scriptsMenuPopup("start")}
      </Menu>
    </div>
  ) : (
    <EnvironmentRow
      icon={<PlusIcon aria-hidden className={ENVIRONMENT_ROW_ICON_CLASS_NAME} />}
      label={t("chat.environment.addProjectScript")}
      onClick={openAddDialog}
    />
  );

  return (
    <>
      {isPanel ? (
        panelControls
      ) : showInlineControls && primaryScript ? (
        // Icon-only, flat header controls: the action's name lives in the tooltip.
        <ChatHeaderSplitGroup label={gt("Project actions")}>
          <ChatHeaderIconButton
            tone="surface"
            label={gt("Run {name}", { name: primaryScript.name })}
            title={gt("Run {name}", { name: primaryScript.name })}
            className={CHAT_HEADER_SPLIT_LEADING_CLASS_NAME}
            onClick={() => onRunScript(primaryScript)}
          >
            <ScriptIcon icon={primaryScript.icon} className="size-4 shrink-0" />
          </ChatHeaderIconButton>
          <ChatHeaderSplitDivider />
          <Menu highlightItemOnHover={false}>
            <MenuTrigger
              render={
                <ChatHeaderIconButton
                  tone="surface"
                  label={gt("Script actions")}
                  title={gt("Script actions")}
                  className={CHAT_HEADER_SPLIT_TRAILING_CLASS_NAME}
                />
              }
            >
              <ChevronDownIcon className="size-3" />
            </MenuTrigger>
            {scriptsMenuPopup("end")}
          </Menu>
        </ChatHeaderSplitGroup>
      ) : !isPanel && showInlineControls ? (
        <ChatHeaderIconButton
          tone="surface"
          label={gt("Add action")}
          title={gt("Add action")}
          onClick={openAddDialog}
        >
          <PlusSignIcon className="size-4" />
        </ChatHeaderIconButton>
      ) : null}

      <Dialog
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setIconPickerOpen(false);
          }
        }}
        onOpenChangeComplete={(open) => {
          if (open) return;
          setEditingScriptId(null);
          setName("");
          setCommand("");
          setIcon("play");
          setRunOnWorktreeCreate(false);
          setKeybinding("");
          setValidationError(null);
        }}
        open={dialogOpen}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{isEditing ? gt("Edit Action") : gt("Add Action")}</DialogTitle>
            <DialogDescription>
              <T>
                Actions are project-scoped commands you can run from the top bar or keybindings.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <form id={addScriptFormId} className="space-y-4" onSubmit={submitAddScript}>
              <div className="space-y-1.5">
                <Label htmlFor="script-name">
                  <T>Name</T>
                </Label>
                <div className="flex items-center gap-2">
                  <Popover onOpenChange={setIconPickerOpen} open={iconPickerOpen}>
                    <PopoverTrigger
                      render={
                        <Button
                          type="button"
                          variant="outline"
                          className="size-9 shrink-0 hover:bg-popover active:bg-popover data-pressed:bg-popover"
                          aria-label={gt("Choose icon")}
                        />
                      }
                    >
                      <ScriptIcon icon={icon} className="size-4" />
                    </PopoverTrigger>
                    <PopoverPopup align="start">
                      <div className="grid grid-cols-3 gap-2">
                        {SCRIPT_ICONS.map((entry) => {
                          const isSelected = entry.id === icon;
                          return (
                            <button
                              key={entry.id}
                              type="button"
                              className={`relative flex flex-col items-center gap-2 rounded-md border px-2 py-2 text-ui leading-snug ${
                                isSelected
                                  ? "border-[color:var(--color-border)] bg-[var(--sidebar-accent)]"
                                  : "border-[color:var(--color-border-light)] hover:bg-[var(--sidebar-accent)]"
                              }`}
                              onClick={() => {
                                setIcon(entry.id);
                                setIconPickerOpen(false);
                              }}
                            >
                              <ScriptIcon icon={entry.id} className="size-4" />
                              <span>{entry.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </PopoverPopup>
                  </Popover>
                  <Input
                    id="script-name"
                    autoFocus
                    placeholder={gt("Test")}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="script-keybinding">
                  <T>Keybinding</T>
                </Label>
                <Input
                  id="script-keybinding"
                  placeholder={gt("Press shortcut")}
                  value={keybinding}
                  readOnly
                  onKeyDown={captureKeybinding}
                />
                <p className="text-ui leading-snug text-muted-foreground">
                  <T>Press a shortcut. Use</T> <code>Backspace</code> <T>to clear.</T>
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="script-command">
                  <T>Command</T>
                </Label>
                <Textarea
                  id="script-command"
                  placeholder={gt("bun test")}
                  value={command}
                  onChange={(event) => setCommand(event.target.value)}
                />
              </div>
              <label className="flex items-center justify-between gap-3 rounded-control border border-border/70 px-3 py-2 text-ui leading-snug">
                <span>
                  <T>Run automatically on worktree creation</T>
                </span>
                <Switch
                  checked={runOnWorktreeCreate}
                  onCheckedChange={(checked) => setRunOnWorktreeCreate(Boolean(checked))}
                />
              </label>
              {validationError && (
                <p className="text-ui leading-snug text-destructive">{validationError}</p>
              )}
            </form>
          </DialogPanel>
          <DialogFooter>
            {isEditing && (
              <Button
                type="button"
                variant="destructive-outline"
                className="mr-auto"
                onClick={() => setDeleteConfirmOpen(true)}
              >
                Delete
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setDialogOpen(false);
              }}
            >
              <T>Cancel</T>
            </Button>
            <Button form={addScriptFormId} type="submit" size="sm">
              {isEditing ? gt("Save changes") : gt("Save action")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Delete action "<Var>{name}</Var>"?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>This action cannot be undone.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button variant="destructive" size="sm" onClick={confirmDeleteScript}>
              <T>Delete action</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
