import {
  MOSSBOT_ROOM_ERROR_CODE_PREFIX,
  MOSSBOT_ROOM_ERROR_CODES,
  type MossbotRoomErrorCode,
} from "@moss/contracts";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";
import { useTranslation } from "~/localization";

const ASSISTANT_COPY: ReadonlySet<string> = new Set([
  msg("Access settings"),
  msg("Archive assistant"),
  msg("Assistant"),
  msg("Assistant actions"),
  msg("Assistant avatar"),
  msg("Assistant deleted"),
  msg("Assistant settings"),
  msg("Assistants"),
  msg("Back"),
  msg("Back to assistants"),
  msg("Cancel"),
  msg("Choose a familiar face"),
  msg("Choose assistants"),
  msg("Code and projects"),
  msg("Computer"),
  msg("Context (optional)"),
  msg("Conversation filters"),
  msg("Conversations"),
  msg("Copied"),
  msg("Copy template"),
  msg("Could not copy. Download the template instead."),
  msg("Could not delete assistant"),
  msg("Could not load assistants."),
  msg("Could not load group chats."),
  msg("Could not update assistant"),
  msg("Create an assistant first."),
  msg("Create group"),
  msg("Default responder"),
  msg("Delete"),
  msg("Delete assistant"),
  msg("Delete assistant…"),
  msg("Delete group chat"),
  msg("Delete group chat…"),
  msg(
    "Deleting removes this assistant, its conversation, context and automations. Linked repositories stay unchanged.",
  ),
  msg(
    "Deleting removes this group chat and its conversation history. The assistants and their own chats stay.",
  ),
  msg("Dismiss suggestions"),
  msg("Download template"),
  msg("Edit"),
  msg("Email and calendar"),
  msg("Everyone"),
  msg("Files and tools"),
  msg("Find in conversation"),
  msg("Group chat"),
  msg("Group chat actions"),
  msg("Group context"),
  msg("Group name"),
  msg("Group settings"),
  msg("Hide assistant"),
  msg("Hide group chat"),
  msg("Jump to latest"),
  msg("Just chat"),
  msg("Knowledge library"),
  msg("Lead assistant"),
  msg("Load earlier messages"),
  msg("Loading conversations…"),
  msg("Loading…"),
  msg("Main assistant"),
  msg("Manage members"),
  msg("Mark as unread"),
  msg("Mention an assistant"),
  msg("Message group"),
  msg("More"),
  msg("Moss is reconnecting. Try again once connected."),
  msg("Move conversations here from their menu."),
  msg("Name this conversation"),
  msg("New group chat"),
  msg("No matching conversations."),
  msg("Notification settings"),
  msg("Notifications"),
  msg("Only when mentioned"),
  msg("Open group chat"),
  msg("Overview"),
  msg("Pause"),
  msg("Pause assistant"),
  msg("Pin"),
  msg("Pinned"),
  msg("Queue message"),
  msg("Queued"),
  msg("Reply behavior"),
  msg("Research and writing"),
  msg("Restore"),
  msg("Resume"),
  msg("Resume assistant"),
  msg("Retry"),
  msg(
    "Review the name and instructions before sharing. Memory, conversations and account access stay private.",
  ),
  msg("Save changes"),
  msg("Scheduled tasks"),
  msg("Search"),
  msg("Search assistants and groups"),
  msg("Send message"),
  msg("Set as main assistant"),
  msg("Share as template…"),
  msg("Share conversation…"),
  msg("Shopping and reservations"),
  msg("Show archived"),
  msg("Show assistant"),
  msg("Show group chat"),
  msg("Show hidden assistants"),
  msg("Skills & apps"),
  msg("Stop group"),
  msg("Type the assistant name to confirm deletion"),
  msg("Unpin"),
  msg("Unread"),
  msg("View profile"),
  msg("What would you like help with?"),
  msg("Working"),
  msg("Your assistant’s personality, memory, models, and access."),
  msg("Your conversations will live here."),
  msg("enabled"),
  msg("members"),
  msg("Personal assistant"),
  msg("Research partner"),
  msg("Project partner"),
  msg(
    "Help me with research, writing, planning, and everyday work. Be concise, practical, and clear about what you have verified. Remember useful preferences with their sources. Use the skills I enable and ask when you need a decision.",
  ),
  msg(
    "Be my research partner. Find primary sources, compare evidence, distinguish facts from assumptions, and give me useful conclusions with sources. Keep research notes and suggest follow-ups only when they help.",
  ),
  msg(
    "Help me move my projects forward. Understand the goal, inspect current work, use scoped worker threads when useful, track decisions and blockers, and report verified results. Preserve existing work and respect approvals.",
  ),
]);

// Stable failures the assistant and group services return. Anything else
// (transport, provider or stack text) is replaced by the generic retry line.
const ERROR_COPY: readonly string[] = [
  msg("Choose an available Mossbot assistant."),
  msg("Give the group a name."),
  msg("Group members changed. Reopen the member list."),
  msg("Group settings are still being saved. Retry shortly."),
  msg("Room not found."),
  msg("Select each assistant once."),
  msg("Stop the group before changing its members or responder."),
  msg("The group project was deleted."),
  msg("This group exchange reached its message limit."),
  msg("This group exchange reached its turn limit."),
  msg("This member conversation was deleted."),
  msg("You are not a member of this room."),
  msg("Choose at least one assistant."),
  msg("Choose a responder who is in the group."),
  msg("Something went wrong. Please retry."),
  msg("This message was already sent with different content."),
  msg("This message request was already used with different content."),
  msg("This room request was already used with different settings."),
  msg("Only an assistant that is replying can post to the group."),
  msg("Several assistants share this name. Choose one from the member list."),
  msg("Several assistants share this name. Select the intended assistant from the member list."),
  msg("The group is unavailable right now. Please retry."),
  msg("This assistant could not reply. Please retry."),
  msg("An attachment could not be used. Attach it again and retry."),
  msg("Could not create this assistant."),
  msg("Failed"),
];

// The server's stable codes (`mossbot.<code>` on the wire, the bare code in a delivery's
// error) name the failure; each maps to one plain sentence. English wording stays for old data.
const CODE_COPY: Readonly<Record<MossbotRoomErrorCode, string>> = {
  room_not_found: "Room not found.",
  request_conflict: "This room request was already used with different settings.",
  duplicate_member: "Select each assistant once.",
  name_required: "Give the group a name.",
  saving: "Group settings are still being saved. Retry shortly.",
  not_member: "You are not a member of this room.",
  message_conflict: "This message was already sent with different content.",
  no_active_turn: "Only an assistant that is replying can post to the group.",
  message_limit: "This group exchange reached its message limit.",
  turn_limit: "This group exchange reached its turn limit.",
  members_changed: "Group members changed. Reopen the member list.",
  stop_first: "Stop the group before changing its members or responder.",
  project_deleted: "The group project was deleted.",
  member_thread_deleted: "This member conversation was deleted.",
  assistant_unavailable: "Choose an available Mossbot assistant.",
  ambiguous_name: "Several assistants share this name. Choose one from the member list.",
  unavailable: "The group is unavailable right now. Please retry.",
  member_turn_failed: "This assistant could not reply. Please retry.",
  attachment_unavailable: "An attachment could not be used. Attach it again and retry.",
};

function errorCodeOf(cause: unknown): MossbotRoomErrorCode | null {
  const raw =
    typeof cause === "string"
      ? cause
      : typeof cause === "object" && cause !== null && "code" in cause
        ? String((cause as { code: unknown }).code)
        : "";
  const code = raw.startsWith(MOSSBOT_ROOM_ERROR_CODE_PREFIX)
    ? raw.slice(MOSSBOT_ROOM_ERROR_CODE_PREFIX.length)
    : raw;
  return (MOSSBOT_ROOM_ERROR_CODES as readonly string[]).includes(code)
    ? (code as MossbotRoomErrorCode)
    : null;
}

function errorMessageOf(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === "object" && cause !== null && "message" in cause) {
    return typeof cause.message === "string" ? cause.message : "";
  }
  return typeof cause === "string" ? cause : "";
}

function translated(english: string, locale: string): string {
  return ASSISTANT_COPY.has(english) || ERROR_COPY.includes(english)
    ? m(english, { $locale: locale })
    : english;
}

/** One plain sentence for a failed assistant or group action, never raw diagnostic text. */
export function mossbotErrorText(
  cause: unknown,
  locale: string,
  fallback = "Something went wrong. Please retry.",
): string {
  const code = errorCodeOf(cause);
  const message = code ? CODE_COPY[code] : errorMessageOf(cause);
  const known = ERROR_COPY.find(
    (english) => message.includes(english) || message === translated(english, locale),
  );
  return translated(known ?? fallback, locale);
}

export function useMossbotCopy() {
  const { locale } = useTranslation();
  return {
    locale,
    t: (english: string) => translated(english, locale),
    errorText: (cause: unknown, fallback?: string) => mossbotErrorText(cause, locale, fallback),
  };
}
