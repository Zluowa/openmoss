import { useCallback } from "react";

import { ensureHomeChatProject } from "../lib/chatProjects";
import { startContainerChat, type StartContainerChatResult } from "../lib/startContainerChat";
import { useWorkspacePathsStore } from "../workspacePathsStore";
import { useHandleNewThread, type NewThreadNavigationOptions } from "./useHandleNewThread";
import { useGT } from "gt-react";

export interface NewChatOptions {
  fresh?: boolean;
  navigation?: NewThreadNavigationOptions;
}

export function useHandleNewChat() {
  const gt = useGT();

  const homeDir = useWorkspacePathsStore((state) => state.homeDir);
  const chatWorkspaceRoot = useWorkspacePathsStore((state) => state.chatWorkspaceRoot);
  const { handleNewThread } = useHandleNewThread();

  const handleNewChat = useCallback(
    async (options?: NewChatOptions): Promise<StartContainerChatResult> => {
      if (!homeDir) {
        return {
          ok: false,
          error: gt("Home folder is not available yet."),
        };
      }

      return startContainerChat({
        ensureProjectId: () => ensureHomeChatProject({ homeDir, chatWorkspaceRoot }),
        handleNewThread,
        fresh: options?.fresh,
        navigation: options?.navigation,
        errorLabel: gt("Unable to prepare a new chat."),
      });
    },
    [chatWorkspaceRoot, handleNewThread, homeDir, gt],
  );

  return { handleNewChat };
}
