// Promote the selected conversation before Canvas opens, without dispatching a turn.
import type { NativeApi, ProjectId, ThreadId } from "@moss/contracts";
import type { TerminalThreadCreationState } from "./threadBootstrap";
import { promoteThreadCreate } from "./threadCreatePromotion";
import { newCommandId } from "./utils";
import { useStore } from "../store";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export async function promoteCanvasDraftThread(
  input: {
    threadId: ThreadId;
    projectId: ProjectId;
    creation: TerminalThreadCreationState;
    /**
     * Only the right dock's 画布 in a new chat sets it: that chat is listed once something is
     * sent in it or its 画布 holds something (WALK-7 N7-1). 图像 and 资料空间 leave it unset.
     */
    listedAfterFirstSend?: true;
  },
  api: NativeApi,
): Promise<ThreadId> {
  if (input.creation.envMode === "worktree" && !input.creation.worktreePath)
    throw new Error(m(msg("The working folder isn't ready yet. Try again shortly.")));
  const result = await promoteThreadCreate(
    {
      type: "thread.create",
      commandId: newCommandId(),
      threadId: input.threadId,
      projectId: input.projectId,
      title: m(msg("New thread")),
      ...input.creation,
      createdAt: new Date().toISOString(),
      ...(input.listedAfterFirstSend ? { listedAfterFirstSend: true } : {}),
    },
    api,
  );
  if (result === "unavailable")
    throw new Error(m(msg("Canvas can't connect right now. Try again shortly.")));
  useStore.getState().syncServerShellSnapshot(await api.orchestration.getShellSnapshot());
  return input.threadId;
}
