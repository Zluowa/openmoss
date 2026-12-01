// FILE: RelocateProjectDialog.tsx
// Purpose: Reconnects an imported project to a restored/moved folder without recreating chats.
// Layer: Sidebar UI

import { useState } from "react";
import type { ProjectId } from "@moss/contracts";
import { useQueryClient } from "@tanstack/react-query";

import { ensureNativeApi } from "../nativeApi";
import { relocateProjectFromClient } from "../lib/projectRelocation";
import { hasUnsavedWorkspaceEditors } from "../lib/workspaceEditorSession";
import { RenameDialog } from "./RenameDialog";
import { toastManager } from "./ui/toast";
import { useGT } from "gt-react";

export function RelocateProjectDialog(props: {
  projectId: ProjectId;
  workspaceRoot: string;
  onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();

  const queryClient = useQueryClient();
  const [originalWorkspaceRoot] = useState(props.workspaceRoot);
  return (
    <RenameDialog
      open
      title={gt("Change project path")}
      description={gt(
        "Enter the restored folder's path on the Moss server. Your existing project and conversations stay in place. This does not recover lost files or move/repair linked Git worktrees. Finish active turns first.",
      )}
      initialValue={originalWorkspaceRoot}
      saveLabel={gt("Change path")}
      onOpenChange={props.onOpenChange}
      onSave={async (workspaceRoot) => {
        try {
          if (hasUnsavedWorkspaceEditors(queryClient)) {
            throw new Error("Save or discard unsaved file edits before changing a project path.");
          }
          await relocateProjectFromClient(ensureNativeApi().orchestration, {
            projectId: props.projectId,
            previousWorkspaceRoot: originalWorkspaceRoot,
            workspaceRoot,
          });
          toastManager.add({
            type: "success",
            title: gt("Project path updated"),
            description: gt(
              "Continue in your existing threads. A blocked thread may still require its explicit Unblock action.",
            ),
          });
        } catch (error) {
          toastManager.add({
            type: "error",
            title: gt("Could not change project path"),
            description: error instanceof Error ? error.message : gt("An unknown error occurred."),
          });
          throw error;
        }
      }}
    />
  );
}
