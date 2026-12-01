// FILE: pageAiText.ts
// Purpose: Moss's words for the page AI host pieces (composer, quick actions, notices) in the
//          window's language, matching the page editor's own copy.
// Layer: Page AI (web)

import { isMossManagedSessionRejected } from "~/components/chat/threadErrorPresentation";
import { msg } from "gt-react";
import { activeMossLocale, m } from "~/i18n/catalog";

export type PageAiLocale = "zh-CN" | "en";

/** Follows the UI language the localization provider publishes on <html data-moss-locale>. */
export function pageAiLocale(): PageAiLocale {
  const declared =
    typeof document === "undefined" ? undefined : document.documentElement.dataset.mossLocale;
  return declared && !declared.toLowerCase().startsWith("zh") ? "en" : "zh-CN";
}

/** One row of the page insert menu; `value` is the editor's id for the same item. */
export interface PageInsertMenuItem {
  readonly value: string;
  readonly icon: string;
  readonly label: string;
  readonly description?: string;
  readonly shortcut?: string;
}
export interface PageInsertMenuSection {
  readonly title: string;
  readonly items: readonly PageInsertMenuItem[];
}

function buildText() {
  return {
    insertMenu: [
      {
        title: m(msg("Generate")),
        items: [
          {
            value: "page_ai_generate",
            icon: "sparkles-two",
            label: m(msg("Generate")),
            description: m(msg("Write something new")),
          },
          {
            value: "page_ai_visualize",
            icon: "layout-grid-2",
            label: m(msg("Create visualization")),
            description: m(msg("A chart or a small tool")),
          },
        ],
      },
      {
        title: m(msg("New")),
        items: [
          {
            value: "page_subpage",
            icon: "page-text-add",
            label: m(msg("Subpage")),
            description: m(msg("A new page under this one")),
          },
        ],
      },
      {
        title: m(msg("Media")),
        items: [
          {
            value: "page_ai_image",
            icon: "images-1",
            label: m(msg("Image")),
            description: m(msg("Generate with the image card, or upload one")),
          },
          {
            value: "page_ai_video",
            icon: "video-2",
            label: m(msg("Video")),
            description: m(msg("Generate a clip with the video card")),
          },
          {
            value: "page_file",
            icon: "paperclip-1",
            label: m(msg("File")),
            description: m(msg("Attach a file")),
          },
        ],
      },
      {
        title: m(msg("Basics")),
        items: [
          { value: "moss_instructions", icon: "robot", label: m(msg("Assistant instructions")) },
          { value: "h1", icon: "headline", label: m(msg("Heading 1")), shortcut: "#" },
          { value: "h2", icon: "headline", label: m(msg("Heading 2")), shortcut: "##" },
          { value: "h3", icon: "headline", label: m(msg("Heading 3")), shortcut: "###" },
          { value: "disc", icon: "list-bullets", label: m(msg("Bulleted list")), shortcut: "-" },
          {
            value: "decimal",
            icon: "numbered-list",
            label: m(msg("Numbered list")),
            shortcut: "1.",
          },
          { value: "todo", icon: "checklist", label: m(msg("To-do list")), shortcut: "[]" },
          { value: "blockquote", icon: "bubble-quotes", label: m(msg("Quote")), shortcut: ">" },
          {
            value: "code_block",
            icon: "code-brackets",
            label: m(msg("Code block")),
            shortcut: "```",
          },
          { value: "equation", icon: "math-scientific", label: m(msg("Math")) },
          { value: "table", icon: "table", label: m(msg("Table")) },
          { value: "hr", icon: "divider", label: m(msg("Divider")), shortcut: "---" },
          { value: "page_link", icon: "page-link", label: m(msg("Page link")) },
          { value: "moss_prompt", icon: "prompt", label: m(msg("Prompt")) },
          { value: "callout", icon: "light-bulb", label: m(msg("Callout")) },
        ],
      },
      {
        title: m(msg("Mention")),
        items: [
          { value: "mention_page", icon: "page-text", label: m(msg("Page")) },
          { value: "mention_file", icon: "file-text", label: m(msg("File")) },
          { value: "mention_chat", icon: "bubble-text", label: m(msg("Chat")) },
        ],
      },
    ] as PageInsertMenuSection[],
    composerPlaceholder: m(msg("Ask an agent about this page…")),
    composerLabel: m(msg("Ask an agent to work on this page")),
    send: m(msg("Send")),
    generate: m(msg("Generate")),
    image: m(msg("Image")),
    visualize: m(msg("Visualize")),
    subpage: m(msg("Subpage")),
    insert: m(msg("Insert")),
    workingFor: (seconds: number) => m(msg("Working · {seconds}s", { seconds })),
    doneIn: (seconds: number) => m(msg("Done in {seconds}s", { seconds })),
    untitledChat: m(msg("New chat")),
    /** The page's assistant chat is named after the page. */
    pageChatTitle: (title: string) => title || m(msg("Untitled page")),
    noAgent: m(msg("No agent is available yet. Connect one in Moss, then come back.")),
    saveFirst: m(msg("The page has not finished saving. Try again in a moment.")),
    runFailed: m(msg("The agent could not start")),
    resolveFailed: m(msg("Could not record this review")),
    uploadFailed: m(msg("Upload failed")),
    uploadNoPreview: m(msg("The file is in your library but cannot be shown in the page.")),
    starting: m(msg("Handing it to the agent…")),
    running: m(msg("The agent is working…")),
    drafted: m(msg("Written; ready for your review")),
    done: m(msg("Done. Suggested changes are waiting in the page")),
    failed: m(msg("Did not finish")),
    failedAgentOff: m(
      msg(
        "This agent is turned off in Settings. Turn it on, or pick another agent, and try again.",
      ),
    ),
    failedSignIn: m(msg("The agent needs you to sign in first. Sign in, then try again.")),
    failedMossSession: m(msg("Moss just renewed its sign-in. Try again.")),
    failedSlow: m(
      msg("The agent took too long to start. Try again in a moment, or see the chat for details."),
    ),
    failedOther: m(msg("The agent couldn't finish. See the chat for details, or try again.")),
    failedStalled: (minutes: number) =>
      m(
        msg(
          "The agent showed no activity for {minutes, plural, one {# minute} other {# minutes}}, so Moss stopped it. You can retry.",
          { minutes },
        ),
      ),
    retry: m(msg("Retry")),
    openChat: m(msg("Open chat")),
  };
}
type Text = ReturnType<typeof buildText>;

let built: { locale: string; text: Text } | null = null;

/** Moss's words for the page AI pieces, in the window's language. */
export const pageAiText = (_locale?: PageAiLocale): Text => {
  const locale = activeMossLocale();
  if (built?.locale !== locale) built = { locale, text: buildText() };
  return built.text;
};

/**
 * What a page shows when a run fails. Moss's own messages are already written for people and
 * pass through; an agent's or provider's technical error becomes a plain sentence that says
 * what to do (its full text stays in the chat).
 */
export function pageAiErrorText(
  raw: string | undefined,
  text: Text,
  /** Only a Moss account that really is signed out is told to sign in. */
  moss: { readonly signedOut?: boolean } = {},
): string {
  const message = raw?.trim() ?? "";
  if (isMossManagedSessionRejected(message)) {
    return moss.signedOut ? text.failedSignIn : text.failedMossSession;
  }
  const technical =
    !message ||
    /^\w*Error\b|\bat <anonymous>|Provider|adapter|validation|thread\.|RPC|ECONN|\{/u.test(
      message,
    ) ||
    (activeMossLocale() === "zh-CN" && !/[\u4e00-\u9fff]/u.test(message));
  if (!technical) return message;
  if (/disabled in Settings|is disabled/iu.test(message)) return text.failedAgentOff;
  if (/sign.?in|log.?in|unauthenticated|needsLogin|401/iu.test(message)) return text.failedSignIn;
  if (/timed? ?out|timeout|deadline|did not respond/iu.test(message)) return text.failedSlow;
  return text.failedOther;
}
