// FILE: pageGuestCopy.ts
// Purpose: The words of the shared-page guest view, in the guest window's language.
// Layer: Guest page (page links and sites)
// Why: Guests may not read the owner's language; the page follows the browser's language like
//      the thread guest page does.

import type { PageGuestErrorReason, PageShareRole } from "@moss/contracts";

import type { MossLocaleCode } from "~/uiLocale";
import { msg } from "gt-react";
import { m, translateMessage } from "~/i18n/catalog";

function buildCopy(locale: MossLocaleCode) {
  const t = (message: string) => m(message, { $locale: locale });
  return {
    loading: t(msg("Opening…")),
    notLink: t(msg("This is not a valid share link")),
    notLinkDetail: t(msg("Ask the person who shared it for a new link.")),
    offline: t(msg("The person sharing this page is offline")),
    network: t(msg("Connection problem")),
    networkDetail: t(msg("Check your network and try again.")),
    retry: t(msg("Try again")),
    untitled: t(msg("Untitled page")),
    role: {
      view: t(msg("View only")),
      comment: t(msg("Can comment")),
      edit: t(msg("Can comment")),
    } satisfies Record<PageShareRole, string>,
    site: t(msg("Site")),
    pages: t(msg("Pages")),
    comments: t(msg("Comments")),
    closeComments: t(msg("Hide comments")),
    noComments: t(msg("No comments yet.")),
    textComments: t(msg("Comments on text")),
    wholePageComments: t(msg("On the whole page")),
    commentOnWords: t(msg("Comment")),
    replyPlaceholder: t(msg("Reply")),
    resolvedCount: (count: number) => m(msg("{count} more resolved", { $locale: locale, count })),
    tabs: t(msg("Tabs")),
    untitledTab: t(msg("Untitled tab")),
    moss: "Moss",
    cancel: t(msg("Cancel")),
    yourName: t(msg("Your name")),
    commentPlaceholder: t(msg("Write a comment")),
    send: t(msg("Send")),
    sending: t(msg("Sending…")),
    commentFailed: t(msg("The comment was not sent. Try again.")),
    owner: t(msg("Owner")),
    updated: t(msg("Updated")),
    editNote: t(
      msg("You can edit, but on the web you can only comment for now. Edit the text in Moss."),
    ),
    editor: {
      title: t(msg("Edit page")),
      open: t(msg("Edit page")),
      role: t(msg("Can edit")),
      text: t(msg("Page text")),
      opening: t(msg("Opening the latest published text…")),
      editing: t(msg("Edit the paragraphs, then save your changes.")),
      saving: t(msg("Saving…")),
      saved: t(msg("Page changes saved.")),
      conflict: t(
        msg(
          "The page changed. Your draft is still here. Copy any text you want to keep before reopening.",
        ),
      ),
      unavailable: t(msg("Editing access could not be confirmed. Your local draft has been kept.")),
      unsupported: t(msg("This page does not support guest editing yet.")),
      uncertain: t(
        msg(
          "The save could not be confirmed. Your draft is still here. Check the receipt or reopen the page to review it.",
        ),
      ),
      limit: t(msg("This edit is too large. Save it in smaller pieces.")),
      save: t(msg("Save changes")),
      retryReceipt: t(msg("Check save receipt")),
      close: t(msg("Close editor")),
      discard: t(msg("Discard local draft")),
      keep: t(msg("Keep draft")),
      leave: t(msg("Leaving will discard your unsaved draft. Leave this page?")),
    },
    appPlaceholder: t(msg("This is an app page")),
    appPlaceholderDetail: t(msg("This share does not currently offer an app preview.")),
    openPreview: t(msg("Open read-only preview")),
    reopenPreview: t(msg("Reopen preview")),
    closePreview: t(msg("Close preview")),
    previewLimit: t(msg("The preview saves no data and expires after 5 minutes.")),
    image: t(msg("Image")),
    present: t(msg("Present")),
    /** A template: the deck view puts the number in place of `{count}`. */
    slideCount: translateMessage(locale, msg("{count} slides")),
    imageNotShared: t(msg("A preview is not available for this media")),
    errors: {
      "invite-only": t(msg("Only invited people can open this page")),
      unavailable: t(msg("This link no longer works")),
      unpublished: t(msg("This site is not published")),
      forbidden: t(msg("This link cannot open that")),
      invalid: t(msg("The request was not valid")),
      "rate-limited": t(msg("Too many requests")),
    } satisfies Record<PageGuestErrorReason, string>,
    errorDetails: {
      forbidden: t(msg("The link may be incomplete. Copy the whole link again.")),
      invalid: t(msg("Reload the page and try again.")),
      "rate-limited": t(msg("Wait a few minutes.")),
    } satisfies Partial<Record<PageGuestErrorReason, string>>,
    request: {
      title: t(msg("Ask for access")),
      name: t(msg("Your name")),
      contact: t(msg("How to reach you (optional)")),
      note: t(msg("A note to the owner (optional)")),
      role: t(msg("Access you need")),
      submit: t(msg("Send request")),
      sending: t(msg("Sending…")),
      pending: t(msg("Request sent")),
      pendingDetail: t(
        msg("The page opens once approved; you can also come back with the same link."),
      ),
      rejected: t(msg("The owner did not approve this request")),
      failed: t(msg("The request was not sent. Try again.")),
    },
    roleOptions: {
      view: m(msg("View", { $context: "access level", $locale: locale })),
      comment: t(msg("Comment")),
    },
    brand: t(msg("Shared with Moss")),
  };
}

export type PageGuestCopy = ReturnType<typeof buildCopy>;

let built: { locale: MossLocaleCode; copy: PageGuestCopy } | null = null;

export const pageGuestCopy = (locale: MossLocaleCode): PageGuestCopy => {
  if (built?.locale !== locale) built = { locale, copy: buildCopy(locale) };
  return built.copy;
};
