// FILE: pageSharing.logic.ts
// Purpose: Query keys, labels and error wording for 资料空间 sharing and 站点.
// Layer: Space sharing (owned by sharing)

import type {
  PageGuestComment,
  PageShareEventAction,
  PageShareLinkAccess,
  PageShareRelayStatus,
  PageShareRole,
  PageShareTarget,
  PageSiteVisibility,
  SpaceId,
} from "@moss/contracts";
import type { useTranslation } from "~/localization";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

/** One identity label for comments shown in the share dialog and the page's combined feed. */
export function guestCommentAuthorLabel(
  comment: Pick<PageGuestComment, "authorKind" | "authorName">,
  translation: ReturnType<typeof useTranslation>,
) {
  if (comment.authorKind === "owner") return translation.t("page.comments.you");
  return translation.format(
    comment.authorKind === "member" ? "page.comments.member" : "page.comments.guest",
    { name: comment.authorName },
  );
}

export const pageSharingQueryKeys = {
  all: (account: string, scopeSpaceId: SpaceId | null) =>
    ["pageSharing", account, scopeSpaceId] as const,
  state: (account: string, scopeSpaceId: SpaceId | null, target: PageShareTarget) =>
    [...pageSharingQueryKeys.all(account, scopeSpaceId), "state", target.kind, target.id] as const,
  activity: (account: string, scopeSpaceId: SpaceId | null, pageId: string) =>
    [...pageSharingQueryKeys.all(account, scopeSpaceId), "activity", pageId] as const,
  sites: (account: string, scopeSpaceId: SpaceId | null) =>
    [...pageSharingQueryKeys.all(account, scopeSpaceId), "sites"] as const,
  siteForPage: (account: string, scopeSpaceId: SpaceId | null, pageId: string) =>
    [...pageSharingQueryKeys.all(account, scopeSpaceId), "site", pageId] as const,
};

export const LINK_ACCESS_OPTIONS: ReadonlyArray<{
  readonly value: PageShareLinkAccess;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: "invited",
    label: m(msg("Invitees only")),
    hint: m(msg("Only people you invite can open it")),
  },
  {
    value: "link",
    label: m(msg("Anyone with the link")),
    hint: m(msg("Anyone who has the link can open it")),
  },
  {
    value: "anyone",
    label: m(msg("Everyone")),
    hint: m(msg("No key in the link needed; anyone who knows the address can open it")),
  },
];

export const ROLE_OPTIONS: ReadonlyArray<{
  readonly value: PageShareRole;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: "view",
    label: m(msg("View", { $context: "access level" })),
    hint: m(msg("Read only")),
  },
  { value: "comment", label: m(msg("Comments")), hint: m(msg("Can read and comment")) },
  {
    value: "edit",
    label: m(msg("Edit")),
    hint: m(msg("Can comment; body can’t be edited directly on the web yet")),
  },
];

export const SITE_VISIBILITY_OPTIONS: ReadonlyArray<{
  readonly value: PageSiteVisibility;
  readonly label: string;
  readonly hint: string;
}> = [
  { value: "private", label: m(msg("Only you")), hint: m(msg("Opens only in your Moss")) },
  { value: "link", label: m(msg("Has link")), hint: m(msg("Anyone with the link can access")) },
  {
    value: "anyone",
    label: m(msg("Everyone")),
    hint: m(msg("Anyone who knows the address can access")),
  },
];

export const linkAccessLabel = (value: PageShareLinkAccess) =>
  LINK_ACCESS_OPTIONS.find((option) => option.value === value)?.label ?? value;
export const roleLabel = (value: PageShareRole) =>
  ROLE_OPTIONS.find((option) => option.value === value)?.label ?? value;
export const siteVisibilityLabel = (value: PageSiteVisibility) =>
  SITE_VISIBILITY_OPTIONS.find((option) => option.value === value)?.label ?? value;

export const RELAY_STATUS_LABELS: Record<PageShareRelayStatus, string> = {
  online: m(msg("Sharing service connected")),
  connecting: m(msg("Connecting to the sharing service…")),
  offline: m(msg("Sharing service disconnected. Moss will reconnect automatically")),
  unavailable: m(msg("Sign in to a Moss account to create links")),
};

const EVENT_LABELS: Record<PageShareEventAction, string> = {
  opened: m(msg("opened the page")),
  commented: m(msg("commented")),
  requested: m(msg("requested access")),
  approved: m(msg("approved an access request")),
  rejected: m(msg("declined an access request")),
  invited: m(msg("invited a member")),
  "member-changed": m(msg("changed a member’s permission")),
  "member-removed": m(msg("removed a member")),
  "link-changed": m(msg("changed link access")),
  "link-rotated": m(msg("replaced the share link")),
  published: m(msg("published the site")),
  unpublished: m(msg("unpublished the site")),
  "visibility-changed": m(msg("changed the site’s visibility")),
};
export const eventLabel = (action: PageShareEventAction) => EVENT_LABELS[action];

export function actorLabel(event: {
  readonly actorKind: "owner" | "member" | "guest" | "visitor";
  readonly actorName: string | null;
}): string {
  if (event.actorKind === "owner") return m(msg("You"));
  if (event.actorName) return event.actorName;
  return m(msg("Guest"));
}

const ERROR_FALLBACK = m(msg("The action didn’t finish. Try again."));

/** The server words every refusal; anything else gets a generic line. */
export function describePageSharingError(error: unknown): {
  readonly code: string | null;
  readonly message: string;
} {
  if (typeof error === "object" && error !== null && "code" in error && "message" in error) {
    const { code, message } = error as { code: unknown; message: unknown };
    if (typeof code === "string" && typeof message === "string" && message.length > 0) {
      return { code, message };
    }
  }
  return { code: null, message: ERROR_FALLBACK };
}

/** "3m ago", "Yesterday", or a date, for list rows. */
export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const minutes = Math.max(0, Math.round((nowMs - then) / 60_000));
  if (minutes < 1) return m(msg("Just now"));
  if (minutes < 60) return m(msg("{minutes}m ago", { minutes }));
  const hours = Math.round(minutes / 60);
  if (hours < 24) return m(msg("{hours}h ago", { hours }));
  if (hours < 48) return m(msg("Yesterday"));
  const date = new Date(then);
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}
