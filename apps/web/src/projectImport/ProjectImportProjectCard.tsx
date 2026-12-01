import type { ProjectImportProject } from "@moss/contracts";
import { useState } from "react";

import { ProviderIcon } from "~/components/ProviderIcon";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Input } from "~/components/ui/input";
import { isElectron } from "~/env";
import { disclosureChevronClassName } from "~/lib/disclosureMotion";
import { ChevronRightIcon } from "~/lib/icons";
import { cn } from "~/lib/utils";
import { ensureNativeApi } from "~/nativeApi";
import { useWorkspacePathsStore } from "~/workspacePathsStore";
import {
  IMPORT_PROVIDER_LABELS,
  projectImportItemKey,
  selectableProjectImportKeys,
  shortenImportPath,
} from "./logic";
import { useGT, T } from "gt-react";

export function ProjectImportProjectCard(props: {
  readonly project: ProjectImportProject;
  readonly selected: ReadonlySet<string>;
  readonly includeArchived: boolean;
  readonly disabled: boolean;
  readonly completedKeys: ReadonlySet<string>;
  /** Imported or skipped (it couldn't be imported and retrying won't help): not offered again. */
  readonly skippedKeys?: ReadonlySet<string>;
  /** Offer to link a moved folder; when off, a missing folder just imports as history. */
  readonly relinkMissingFolders?: boolean;
  readonly workspaceRoot: string;
  readonly onWorkspaceRootChange: (path: string) => void;
  readonly onSelectionChange: (keys: readonly string[], checked: boolean) => void;
  readonly onPickerBusyChange: (busy: boolean) => void;
}) {
  const gt = useGT();

  const { project } = props;
  const homeDir = useWorkspacePathsStore((store) => store.homeDir);
  const [expanded, setExpanded] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const availableKeys = selectableProjectImportKeys(project, props.includeArchived).filter(
    (key) => !props.completedKeys.has(key) && !props.skippedKeys?.has(key),
  );
  const relink = props.relinkMissingFolders ?? true;
  const selectedCount = availableKeys.filter((key) => props.selected.has(key)).length;
  const visibleThreads = project.threads.filter(
    (thread) => props.includeArchived || !thread.archived,
  );
  const browse = async () => {
    props.onPickerBusyChange(true);
    setPickerError(null);
    try {
      const path = await ensureNativeApi().dialogs.pickFolder();
      if (path) props.onWorkspaceRootChange(path);
    } catch (error) {
      setPickerError(
        error instanceof Error ? error.message : gt("Could not open the folder picker."),
      );
    } finally {
      props.onPickerBusyChange(false);
    }
  };

  const conversationLabel = gt("{count, plural, one {# conversation} other {# conversations}}", {
    count: project.threads.length,
  });

  return (
    <Collapsible open={expanded} onOpenChange={setExpanded} className="text-ui sm:text-ui">
      <div className="flex items-center gap-2.5 px-3 py-2">
        <Checkbox
          aria-label={gt("Select {title}", { title: project.title })}
          checked={availableKeys.length > 0 && selectedCount === availableKeys.length}
          indeterminate={selectedCount > 0 && selectedCount < availableKeys.length}
          disabled={props.disabled || availableKeys.length === 0}
          onCheckedChange={(checked) => props.onSelectionChange(availableKeys, checked)}
        />
        <CollapsibleTrigger
          className="flex min-w-0 flex-1 cursor-interaction items-center gap-2.5 text-left"
          aria-label={gt("Conversations in {title}", { title: project.title })}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{project.title}</span>
            <span
              className={cn("block truncate text-muted-foreground", "text-ui-sm")}
              title={project.workspaceRoot}
            >
              {shortenImportPath(project.workspaceRoot, homeDir)}
            </span>
          </span>
          <span className={cn("shrink-0 text-right text-muted-foreground", "text-ui-sm")}>
            <span className="block">{conversationLabel}</span>
            {!project.directoryExists && relink ? (
              <span className="block text-warning">
                <T>Folder unavailable</T>
              </span>
            ) : !project.directoryExists ? (
              <span className="block text-muted-foreground/70">
                <T>History only</T>
              </span>
            ) : (
              <span className="block text-muted-foreground/70">
                {project.existingProjectId ? gt("Adds to existing") : gt("New project")}
              </span>
            )}
          </span>
          <span className="flex shrink-0 gap-1">
            {project.providers.map((provider) => (
              <span key={provider} title={IMPORT_PROVIDER_LABELS[provider]}>
                <ProviderIcon provider={provider} className="size-4" />
              </span>
            ))}
          </span>
          <ChevronRightIcon className={disclosureChevronClassName(expanded)} aria-hidden />
        </CollapsibleTrigger>
      </div>
      {!project.directoryExists && relink ? (
        <div className="space-y-2 px-3 pb-2.5 ps-[2.375rem]">
          <p className={cn("text-muted-foreground", "text-ui-sm")}>
            <T>
              The folder moved or is missing. Link its new location to continue these conversations,
              or import the history alone.
            </T>
          </p>
          <div className="flex gap-2">
            <Input
              aria-label={gt("New folder for {title}", { title: project.title })}
              placeholder={gt("Optional: existing folder path")}
              value={props.workspaceRoot}
              onChange={(event) => props.onWorkspaceRootChange(event.target.value)}
              disabled={props.disabled}
              className="h-8 rounded-control text-ui sm:text-ui"
            />
            {isElectron ? (
              <Button
                variant="outline"
                size="sm"
                className="h-8 rounded-control font-normal text-ui sm:text-ui"
                disabled={props.disabled}
                onClick={() => void browse()}
              >
                <T>Browse</T>
              </Button>
            ) : null}
          </div>
          {pickerError ? (
            <p role="alert" className={cn("text-destructive", "text-ui-sm")}>
              {pickerError}
            </p>
          ) : null}
        </div>
      ) : null}
      <CollapsiblePanel>
        <div className="bg-foreground/[0.025] px-3 py-1 ps-[2.375rem]">
          {visibleThreads.length === 0 ? (
            <p className={cn("py-1.5 text-muted-foreground", "text-ui-sm")}>
              {project.threads.length
                ? gt(
                    "All conversations are archived. Enable archived conversations to select them.",
                  )
                : gt("Links the existing folder without adding conversations.")}
            </p>
          ) : null}
          {visibleThreads.map((thread) => {
            const key = projectImportItemKey(project.key, thread.key);
            const imported = thread.alreadyImported || props.completedKeys.has(key);
            const skipped = !imported && props.skippedKeys?.has(key) === true;
            return (
              <label
                key={thread.key}
                className="flex cursor-interaction items-center gap-2.5 py-1.5"
              >
                <Checkbox
                  checked={imported || (!skipped && props.selected.has(key))}
                  disabled={props.disabled || imported || skipped}
                  onCheckedChange={(checked) => props.onSelectionChange([key], checked)}
                  aria-label={
                    thread.title
                      ? gt("Import {value}", { value: thread.title })
                      : gt("Import untitled conversation")
                  }
                />
                <ProviderIcon provider={thread.provider} className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate" title={thread.title}>
                  {thread.title || gt("Untitled conversation")}
                </span>
                {thread.accountLabel ? (
                  <Badge variant="secondary" className="max-w-32 truncate px-1.5 py-0 text-ui-xs">
                    {thread.accountLabel}
                  </Badge>
                ) : null}
                <span className={cn("shrink-0 text-muted-foreground", "text-ui-sm")}>
                  {imported
                    ? gt("Already present")
                    : skipped
                      ? gt("Not imported")
                      : thread.archived
                        ? gt("Archived")
                        : new Date(thread.updatedAt).toLocaleDateString()}
                </span>
              </label>
            );
          })}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
