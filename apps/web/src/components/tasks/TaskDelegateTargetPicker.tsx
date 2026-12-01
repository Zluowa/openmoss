// FILE: TaskDelegateTargetPicker.tsx
// Purpose: The delegate form's "Run in" control: a project menu plus a native folder
//          picker, for chats that start in a project or in a bare folder.
// Layer: Tasks UI component
// Exports: TaskDelegateTargetPicker

import { ProjectMenuPicker } from "~/components/ProjectMenuPicker";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { ChevronDownIcon, FolderIcon } from "~/lib/icons";
import { useTranslation } from "~/localization";
import { readNativeApi } from "../../nativeApi";
import { folderLabel } from "./tasks.logic";
import type { TaskDelegateTargetState } from "./useTaskDelegateTarget";
import { useGT, T } from "gt-react";

export function TaskDelegateTargetPicker({ runIn }: { runIn: TaskDelegateTargetState }) {
  const gt = useGT();

  const { t } = useTranslation();
  const { target, setTarget, projectOptions, targetProject } = runIn;

  const handleChooseFolder = async () => {
    let path: string | null | undefined;
    try {
      path = await readNativeApi()?.dialogs.pickFolder();
    } catch {
      toastManager.add({ type: "error", title: t("folderPicker.openFailed") });
      return;
    }
    if (path) {
      setTarget({ kind: "folder", path });
    }
  };

  return (
    <div className="flex min-w-0 items-center gap-1">
      <ProjectMenuPicker
        projectOptions={projectOptions}
        selectedProjectId={target?.kind === "project" ? target.projectId : null}
        onProjectIdChange={(projectId) => setTarget({ kind: "project", projectId })}
        closeOnSelect
        trigger={
          <Button
            size="xs"
            variant="chrome"
            className="min-w-0 max-w-44 justify-start gap-1.5 text-ui-sm"
          />
        }
      >
        <FolderIcon aria-hidden className="size-4 shrink-0 opacity-70" />
        <span className="min-w-0 truncate">
          {target?.kind === "folder"
            ? folderLabel(target.path)
            : (targetProject?.name ?? gt("Choose a project"))}
        </span>
        <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-60" />
      </ProjectMenuPicker>
      <Button
        size="xs"
        variant="ghost"
        className="shrink-0 text-ui-sm text-muted-foreground"
        onClick={() => void handleChooseFolder()}
        title={target?.kind === "folder" ? target.path : undefined}
      >
        <T>Folder…</T>
      </Button>
    </div>
  );
}
