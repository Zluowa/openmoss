// FILE: approvalWords.ts
// Purpose: The words of an approval request, as the desktop's approval card says them: which
//          label it wears, its question, its three answers, and the turn's waiting word. One
//          table and one choice for the desktop and the phone; each lays the card out itself.
// Layer: Shared (desktop and phone)
// Exports: APPROVAL_MESSAGES, ApprovalMessageKey, approvalMessage, ApprovalCardInput,
//          ApprovalCardWords, approvalCardVariant, resolveApprovalCardWords

const APPROVAL_MESSAGES_EN = {
  "approvalRequestCard.allowOnce": "Allow once",
  "approvalRequestCard.detailTruncated": "Only the start is shown.",
  "approvalRequestCard.deny": "Deny",
  "approvalRequestCard.alwaysAllow": "Always allow",
  "approvalRequestCard.allowConversation": "Allow this conversation",
  "approvalRequestCard.approvalOptions": "Approval options",
  "execApprovalRequest.shellLabel": "Terminal",
  "execApprovalRequest.prompt": "Allow Moss to run this command?",
  "execApprovalRequest.allowSimilarCommands": "Allow similar commands",
  "patchApprovalRequest.fileEditsLabel": "Edit files",
  "patchApprovalRequest.prompt.one": "Allow Moss to edit the following file?",
  "patchApprovalRequest.prompt.many": "Allow Moss to edit the following files?",
  "patchApprovalRequest.allowAllEdits": "Allow all edits",
  "permissionRequest.view": "Allow Moss to view the contents of {paths}?",
  "permissionRequest.permissionsLabel": "Permissions",
  "composer.mcpToolCallApproval.title": "Allow {connectorName} to run {toolName} tool?",
  "composer.mcpToolCallApproval.toolTitle": "Allow {toolName} to run?",
  "composer.mcpToolCallApproval.genericTitle": "Allow this tool to run?",
  "composer.mcpToolCallApproval.mossAppsName": "Moss Apps",
  "composer.mcpToolCallApproval.mossAppsTitle": "Allow Moss Apps to {action}?",
  "composer.mcpToolCallApproval.mossToolTitle": "Allow {action}?",
  "composer.mcpToolCallApproval.showDetails": "Show details",
  "composer.mcpToolCallApproval.hideDetails": "Hide details",
  // The turn while it waits, and the composer until the request is answered.
  "chat.timeline.awaitingApproval": "Awaiting approval",
  "chat.composer.placeholder.resolveApproval": "Resolve this approval request to continue",
};

export type ApprovalMessageKey = keyof typeof APPROVAL_MESSAGES_EN;

const APPROVAL_MESSAGES_ZH: Record<ApprovalMessageKey, string> = {
  "approvalRequestCard.allowOnce": "允许一次",
  "approvalRequestCard.detailTruncated": "只显示了开头。",
  "approvalRequestCard.deny": "拒绝",
  "approvalRequestCard.alwaysAllow": "始终允许",
  "approvalRequestCard.allowConversation": "允许此对话",
  "approvalRequestCard.approvalOptions": "审批选项",
  "execApprovalRequest.shellLabel": "终端",
  "execApprovalRequest.prompt": "允许 Moss 运行此命令？",
  "execApprovalRequest.allowSimilarCommands": "允许类似命令",
  "patchApprovalRequest.fileEditsLabel": "编辑文件",
  "patchApprovalRequest.prompt.one": "允许 Moss 编辑以下文件？",
  "patchApprovalRequest.prompt.many": "允许 Moss 编辑以下文件？",
  "patchApprovalRequest.allowAllEdits": "允许所有编辑",
  "permissionRequest.view": "允许 Moss 查看 {paths} 的内容？",
  "permissionRequest.permissionsLabel": "权限",
  "composer.mcpToolCallApproval.title": "允许 {connectorName} 运行 {toolName} 工具？",
  "composer.mcpToolCallApproval.toolTitle": "允许运行 {toolName}？",
  "composer.mcpToolCallApproval.genericTitle": "允许运行这个工具？",
  "composer.mcpToolCallApproval.mossAppsName": "Moss 应用",
  "composer.mcpToolCallApproval.mossAppsTitle": "允许 Moss 应用{action}？",
  "composer.mcpToolCallApproval.mossToolTitle": "允许{action}？",
  "composer.mcpToolCallApproval.showDetails": "显示详情",
  "composer.mcpToolCallApproval.hideDetails": "隐藏详情",
  "chat.timeline.awaitingApproval": "等待批准",
  // What the desktop composer shows (its zhCN phrase for the English line).
  "chat.composer.placeholder.resolveApproval": "请先处理此批准请求再继续",
};

export const APPROVAL_MESSAGES = {
  en: APPROVAL_MESSAGES_EN,
  zh: APPROVAL_MESSAGES_ZH,
} as const;

export function approvalMessage(
  locale: keyof typeof APPROVAL_MESSAGES,
  key: ApprovalMessageKey,
  values: Record<string, string | number> = {},
): string {
  return APPROVAL_MESSAGES[locale][key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

export type ApprovalFormat = (
  key: ApprovalMessageKey,
  values?: Record<string, string | number>,
) => string;

export type ApprovalCardVariant =
  | "terminal"
  | "edit"
  | "mcp"
  | "permissions"
  | "file-read"
  | "other";

export interface ApprovalCardInput {
  /** The request's kind: command, file-change, file-read, permissions, tool. */
  readonly requestKind: string | undefined;
  /** The request carries tool parameters to show (an MCP-style call). */
  readonly hasToolParams?: boolean;
  /** The shell's name, for the terminal label ("Terminal · pwsh"). */
  readonly shellName?: string | null | undefined;
  /** Why the agent asks; for a command or an edit it is the card's question. */
  readonly reason?: string | null | undefined;
  /** How many files an edit will touch. */
  readonly editedFileCount?: number;
  /** The file a read asks for. */
  readonly filePath?: string | null | undefined;
  /** The provider offers "similar commands" (an exec-policy amendment). */
  readonly similarCommands?: boolean;
  /** An MCP call, named as the caller resolved it. */
  readonly mcp?: {
    readonly connectorName?: string | null | undefined;
    readonly server?: string | null | undefined;
    readonly tool?: string | null | undefined;
    /** Moss Apps' own words for the action, lower-cased first letter applied here. */
    readonly mossAppsAction?: string | null | undefined;
    readonly mossOwnTool?: boolean | undefined;
    readonly mossOwnAction?: string | null | undefined;
  };
}

export interface ApprovalCardWords {
  readonly variant: ApprovalCardVariant;
  /** The small label over the question ("Terminal", "Edit files", a connector), if any. */
  readonly identity: string | null;
  readonly title: string;
  readonly allowLabel: string;
  readonly denyLabel: string;
  /** The answer that covers more than this once. */
  readonly scopedLabel: string;
  readonly scopedDecision: "acceptForSession" | "acceptWithExecpolicyAmendment";
}

export function approvalCardVariant(
  requestKind: string | undefined,
  hasToolParams = false,
): ApprovalCardVariant {
  if (requestKind === "command") return "terminal";
  if (requestKind === "file-change") return "edit";
  if (requestKind === "tool" || hasToolParams) return "mcp";
  if (requestKind === "permissions" || requestKind === "file-read") return requestKind;
  return "other";
}

/** The card's words, as the desktop's approval card chooses them. */
export function resolveApprovalCardWords(
  input: ApprovalCardInput,
  format: ApprovalFormat,
): ApprovalCardWords {
  const variant = approvalCardVariant(input.requestKind, input.hasToolParams);
  const mcp = input.mcp ?? {};
  const similar = input.requestKind === "command" && input.similarCommands === true;
  const scopedLabel = similar
    ? format("execApprovalRequest.allowSimilarCommands")
    : input.requestKind === "file-change"
      ? format("patchApprovalRequest.allowAllEdits")
      : format("approvalRequestCard.allowConversation");

  const identity =
    variant === "terminal"
      ? input.shellName
        ? `${format("execApprovalRequest.shellLabel")} · ${input.shellName}`
        : format("execApprovalRequest.shellLabel")
      : variant === "edit"
        ? format("patchApprovalRequest.fileEditsLabel")
        : variant === "mcp"
          ? (mcp.connectorName ?? null)
          : variant === "permissions" || variant === "file-read"
            ? format("permissionRequest.permissionsLabel")
            : null;

  // Moss Apps says what the action does; another server names itself and its tool the
  // way Codex does. Never a placeholder when the provider named neither.
  const mcpTitle = () => {
    if (mcp.mossAppsAction) {
      return format("composer.mcpToolCallApproval.mossAppsTitle", {
        action: `${mcp.mossAppsAction.charAt(0).toLowerCase()}${mcp.mossAppsAction.slice(1)}`,
      });
    }
    if (mcp.mossOwnTool && mcp.mossOwnAction) {
      return format("composer.mcpToolCallApproval.mossToolTitle", { action: mcp.mossOwnAction });
    }
    if (mcp.mossOwnTool && mcp.tool) {
      return format("composer.mcpToolCallApproval.toolTitle", { toolName: mcp.tool });
    }
    if (mcp.server && mcp.tool) {
      return format("composer.mcpToolCallApproval.title", {
        connectorName: mcp.server,
        toolName: mcp.tool,
      });
    }
    return mcp.tool
      ? format("composer.mcpToolCallApproval.toolTitle", { toolName: mcp.tool })
      : format("composer.mcpToolCallApproval.genericTitle");
  };

  const reason = input.reason?.trim() || null;
  const reasonIsTitle = reason !== null && (variant === "terminal" || variant === "edit");
  const title = reasonIsTitle
    ? reason
    : variant === "terminal"
      ? format("execApprovalRequest.prompt")
      : variant === "edit"
        ? // Without the request's file list the card never claims more than one.
          (input.editedFileCount ?? 0) > 1
          ? format("patchApprovalRequest.prompt.many")
          : format("patchApprovalRequest.prompt.one")
        : variant === "mcp"
          ? mcpTitle()
          : input.requestKind === "file-read" && input.filePath
            ? format("permissionRequest.view", { paths: input.filePath })
            : format("execApprovalRequest.prompt");

  return {
    variant,
    identity,
    title,
    allowLabel: format("approvalRequestCard.allowOnce"),
    denyLabel: format("approvalRequestCard.deny"),
    scopedLabel,
    scopedDecision: similar ? "acceptWithExecpolicyAmendment" : "acceptForSession",
  };
}
