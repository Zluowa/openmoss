// FILE: permissionModes.ts
// Purpose: Moss's three permission levels as the desktop's permission menu names them, in
//          its order, with their words. One source for the desktop and the phone.
// Layer: Shared (desktop and phone)
// Exports: PERMISSION_MODES, PermissionMode, DEFAULT_PERMISSION_MODE, newChatPermissionMode,
//          PERMISSION_MESSAGES, permissionModeWords

/** The thread's runtime modes (contracts RuntimeMode), in the desktop menu's order. */
export const PERMISSION_MODES = ["approval-required", "auto", "full-access"] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/**
 * A new chat's level on both apps: the person's last choice, and without one, ask first
 * (the owner's rule of 2026-11-19: open defaults follow Claude desktop).
 */
export const DEFAULT_PERMISSION_MODE: PermissionMode = "approval-required";

export function newChatPermissionMode(
  lastChoice: PermissionMode | null | undefined,
): PermissionMode {
  return lastChoice ?? DEFAULT_PERMISSION_MODE;
}

const PERMISSION_MESSAGES_EN = {
  "chat.permissions.approvalRequired": "Ask for approval",
  "chat.permissions.approvalRequiredDescription":
    "Always ask to edit external files and use the internet",
  "chat.permissions.auto": "Approve for me",
  "chat.permissions.autoDescription": "Only ask for actions detected as potentially unsafe",
  "chat.permissions.fullAccess": "Full access",
  "chat.permissions.fullAccessDescription":
    "Unrestricted access to the internet and any file on your computer",
};

export type PermissionMessageKey = keyof typeof PERMISSION_MESSAGES_EN;

export const PERMISSION_MESSAGES = {
  en: PERMISSION_MESSAGES_EN,
  zh: {
    "chat.permissions.approvalRequired": "需要批准",
    "chat.permissions.approvalRequiredDescription": "编辑外部文件和使用互联网时始终请求批准",
    "chat.permissions.auto": "自动批准",
    "chat.permissions.autoDescription": "仅在检测到操作可能不安全时询问",
    "chat.permissions.fullAccess": "完全访问",
    "chat.permissions.fullAccessDescription": "不受限制地访问互联网和你电脑上的所有文件",
  } satisfies Record<PermissionMessageKey, string>,
} as const;

const KEYS: Record<
  PermissionMode,
  { label: PermissionMessageKey; description: PermissionMessageKey }
> = {
  "approval-required": {
    label: "chat.permissions.approvalRequired",
    description: "chat.permissions.approvalRequiredDescription",
  },
  auto: { label: "chat.permissions.auto", description: "chat.permissions.autoDescription" },
  "full-access": {
    label: "chat.permissions.fullAccess",
    description: "chat.permissions.fullAccessDescription",
  },
};

/** A level's name and line, as the desktop's permission menu shows them. */
export function permissionModeWords(
  mode: PermissionMode,
  locale: keyof typeof PERMISSION_MESSAGES,
): { label: string; description: string } {
  const keys = KEYS[mode];
  return {
    label: PERMISSION_MESSAGES[locale][keys.label],
    description: PERMISSION_MESSAGES[locale][keys.description],
  };
}
