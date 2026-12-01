// FILE: providerRuntimeMessages.ts
// Purpose: Localize known provider task/runtime copy without rewriting diagnostics or identifiers.
// Layer: Web presentation helper
// Exports: narrow provider runtime-message normalization and localization

import {
  MOSS_ACCOUNT_SERVICE_UNAVAILABLE_MESSAGE,
  MOSS_MANAGED_SESSION_RENEWED_MESSAGE,
} from "@moss/shared/mossManagedSession";
import { msg } from "gt-react";

import type { MossLocaleCode } from "../appSettings";
import { m } from "~/i18n/catalog";

export const PERSONAL_CODEX_USAGE_LIMIT_MESSAGE = msg(
  "Your personal Codex usage limit has been reached. Open ChatGPT Codex usage to buy credits, wait for the reset, or switch providers.",
);

const RAW_PERSONAL_CODEX_USAGE_LIMIT_PATTERN =
  /(?:\byou(?:'|’)?ve\s+hit\s+your\s+usage\s+limit\b|chatgpt\.com\/codex\/settings\/usage[\s\S]*\bpurchase\s+more\s+credits\b)/iu;

// Codex drops the config's speed tier for a model that does not offer it and
// says so in protocol terms; the row says what that means for this chat.
const RAW_CODEX_UNSUPPORTED_SERVICE_TIER_PATTERN =
  /^Configured service tier `([^`\r\n]+)` is not advertised as supported for model `([^`\r\n]+)` and will be omitted from requests\.$/u;
const CODEX_UNSUPPORTED_SERVICE_TIER_PATTERN =
  /^(\S+) doesn't offer the "([^"\r\n]+)" speed set in your Codex config, so it runs at standard speed\.$/u;

function codexUnsupportedServiceTierMessage(tier: string, model: string): string {
  // oxlint-disable-next-line moss/no-untranslated-copy -- the recorded English the template below shows in the UI language
  return `${model} doesn't offer the "${tier}" speed set in your Codex config, so it runs at standard speed.`;
}

// What the server says when a provider session comes back without its own
// history (ProviderCommandReactor's context-lifecycle notices).
const CONTEXT_LIFECYCLE_MESSAGES: readonly string[] = [
  msg("The session restarted without its previous history."),
  msg("The session's history was unavailable for this turn."),
  msg("The session was restarted, so your message included a summary."),
  msg("The session's history was lost, so the model continues from a summary."),
  msg("Your message included a summary while the session recovered its context."),
  msg("The turn could not be stopped cleanly, so the session was restarted."),
  msg(
    "The turn could not be stopped cleanly, so the session was restarted and your message included a summary.",
  ),
  msg(
    "This fork starts from an earlier turn, so the model continues from the transcript up to that turn.",
  ),
  msg("This fork starts from an earlier turn without the source session's history."),
];

const RATE_LIMITED = msg("The model service rate limit was reached. Wait briefly, then retry.");
const INVALID_REQUEST = msg("The model service rejected the request as invalid.");
const MODEL_UNAVAILABLE = msg("The selected model is unavailable for this account.");
const MAX_OUTPUT = msg("The model reached the maximum output length before completing the turn.");
const TURN_INCOMPLETE = msg("The model service failed to complete the turn.");
const CLOUD_CREDENTIALS = msg(
  "The model service could not load its cloud credentials. Check or refresh them, then retry.",
);
const SERVER_ERROR = msg("The model service returned a server error. Retry in a moment.");
const OVERLOADED = msg("The model service is temporarily overloaded. Retry in a moment.");
const TURN_INTERRUPTED = msg("The turn was interrupted.");
const TURN_FAILED = msg("The turn failed.");
const AGENT_STOPPED = msg("The agent stopped and will resume on your next message.");

// Why a turn ended (ClaudeAdapter's reasons and its fallbacks), keyed by what a turn recorded.
// The model service, not a provider, is named; the "Claude …" wordings older builds recorded
// read the same way.
export const TURN_FAILURE_MESSAGES: Readonly<Record<string, string>> = {
  [RATE_LIMITED]: RATE_LIMITED,
  "Claude rate limit reached. Wait briefly, then retry.": RATE_LIMITED,
  [INVALID_REQUEST]: INVALID_REQUEST,
  "Claude rejected the request as invalid.": INVALID_REQUEST,
  [MODEL_UNAVAILABLE]: MODEL_UNAVAILABLE,
  "The selected Claude model is unavailable for this account.": MODEL_UNAVAILABLE,
  [MAX_OUTPUT]: MAX_OUTPUT,
  "Claude reached the maximum output length before completing the turn.": MAX_OUTPUT,
  [TURN_INCOMPLETE]: TURN_INCOMPLETE,
  "Claude failed to complete the turn.": TURN_INCOMPLETE,
  [CLOUD_CREDENTIALS]: CLOUD_CREDENTIALS,
  "Claude could not load its cloud credentials. Check or refresh them, then retry.":
    CLOUD_CREDENTIALS,
  "Claude returned a server error. Retry in a moment.": SERVER_ERROR,
  "Claude is temporarily overloaded. Retry in a moment.": OVERLOADED,
  [TURN_INTERRUPTED]: TURN_INTERRUPTED,
  "Claude runtime interrupted.": TURN_INTERRUPTED,
  [TURN_FAILED]: TURN_FAILED,
  "Claude turn failed.": TURN_FAILED,
  [AGENT_STOPPED]: AGENT_STOPPED,
  "Claude runtime stopped and will resume on your next message.": AGENT_STOPPED,
  "Claude runtime stream failed.": TURN_FAILED,
  "Claude runtime stream ended.": TURN_INTERRUPTED,
};

const KNOWN_MESSAGES: readonly string[] = [
  ...CONTEXT_LIFECYCLE_MESSAGES,
  // Send failures around a backend restart. The first is wsTransportEvents'
  // WS_MESSAGE_NOT_SENT_DETAIL; the second is the server's settlement verdict.
  msg(
    "Moss could not reach its backend, so this message was not sent. It is still in the composer.",
  ),
  msg("The connection was interrupted before this message was accepted. Please send it again."),
  // Why a Claude turn failed (ClaudeAdapter), and the rows shown while a provider retries.
  SERVER_ERROR,
  OVERLOADED,
  msg("The connection to the model service dropped. Try again."),
  // A Moss Codex chat whose sign-in runtime is missing or revoked (threadErrorPresentation).
  msg(
    "Moss's models aren't ready for this chat. Sign in to Moss again, or switch to another provider, then retry.",
  ),
  msg("OpenCode retrying"),
  msg("Connection reset by server"),
  // The Moss gateway's own failure sentences (see threadErrorPresentation).
  msg("The model service is temporarily unavailable."),
  msg("The model service timed out."),
  msg(
    "The model provider's balance for this model is used up. Choose another model or try again later.",
  ),
  msg("The model service returned an empty response; the request was not replayed."),
  msg("The model service credential is temporarily unavailable."),
  msg("The upstream model service rejected the request."),
  msg("The upstream provider rejected this request under its access policy."),
  msg("The upstream provider rejected this request."),
  msg("The selected model is not available from this region or provider account."),
  msg("This model is not available for this Moss sign-in method."),
  msg("The model cannot represent these tool definitions or tool choices."),
  msg("The model response could not be safely accounted for."),
  msg("Account quota verification is temporarily unavailable."),
  msg("Account verification is temporarily unavailable."),
  msg("The Moss account session is invalid or expired."),
  msg("A valid Moss account session is required."),
  msg("This request id is already in use."),
  msg("An identical request is still running. Retry when it finishes."),
  // What a turn says when an agent's own login is missing.
  msg(
    "Kimi Code is not signed in. Run `kimi login` in a terminal (with the same KIMI_CODE_HOME, if set) and retry.",
  ),
  msg(
    "MiniMax Code is not signed in. Run `mcode login` in a terminal (add --region cn or --region global if needed) and retry.",
  ),
  msg(
    "No ZCode credentials found. Sign in to the ZCode desktop app, or run `zcode-acp setup --provider bigmodel` (or `--provider zai`) to save a GLM Coding Plan key, then retry.",
  ),
  // What a turn says when an agent's own CLI could not start.
  msg(
    "The ZCode CLI could not be started. Install the ZCode desktop app (it bundles the CLI) or set ZCODE_BIN to the zcode CLI path, then retry.",
  ),
  msg(
    "Kimi Code needs Git Bash on Windows, and Moss could not find it. Install Git for Windows, or set KIMI_SHELL_PATH to a bash.exe, then retry.",
  ),
  // Context-compaction rows are provider runtime records rendered by
  // TimelineWorkEntryRow, so they must be localized at this seam rather than
  // only in the UI-copy helper used by command and toast builders.
  msg("Compacting context"),
  msg("Context compacted"),
  msg("Context automatically compacting"),
  msg("Context automatically compacted"),
  msg("Optimizing the conversation"),
  msg("Optimized the conversation"),
  msg("Manual context compaction failed"),
  msg("Automatic context compaction failed"),
  msg("Context compaction cancelled"),
  msg("Runtime warning"),
  msg("Provider retrying"),
  msg("Provider task stop failed"),
  msg("Provider task background failed"),
  msg("No active provider session is bound to this thread."),
  msg("No active provider session with workspace cwd is bound to this thread."),
  msg("The Moss model gateway is rate limiting requests right now. Try again in a moment."),
  msg("Moss model service is temporarily unavailable. Try again shortly."),
  msg("The provider could not complete this request. Try again shortly."),
  msg("Please run grok login"),
  msg("(empty response)"),
  msg("The model finished without returning visible text."),
  msg("Your Moss package usage allowance is exhausted."),
  msg(
    "Moss account quota is exhausted for this period. Top up your plan or wait for the quota to reset.",
  ),
  msg(
    "The current Moss account does not have model access. Sign in again; if this continues, contact support.",
  ),
  PERSONAL_CODEX_USAGE_LIMIT_MESSAGE,
];

const EXACT_MESSAGES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(KNOWN_MESSAGES.map((message) => [message, message])),
  ...TURN_FAILURE_MESSAGES,
  [MOSS_MANAGED_SESSION_RENEWED_MESSAGE]: msg(
    "Moss renewed its sign-in while this task was running. Send the message again to continue.",
  ),
  [MOSS_ACCOUNT_SERVICE_UNAVAILABLE_MESSAGE]: msg(
    "The Moss account service is temporarily unavailable. Moss continues automatically once it is back.",
  ),
};

const CONTEXT_LIFECYCLE_SET: ReadonlySet<string> = new Set(CONTEXT_LIFECYCLE_MESSAGES);

function localizeSummary(disclosure: string, notice: string, locale: MossLocaleCode): string {
  const omitted = /(?:^|; )(\d+) messages? omitted(?:;|$)/u.exec(disclosure)?.[1];
  const shortened = /(?:^|; )(\d+) messages? shortened(?:;|$)/u.exec(disclosure)?.[1];
  const shownNotice = CONTEXT_LIFECYCLE_SET.has(notice) ? m(notice, { $locale: locale }) : notice;
  if (omitted !== undefined && shortened !== undefined) {
    return m(
      msg(
        "Summary: {omitted, plural, one {# message omitted} other {# messages omitted}}; {shortened, plural, one {# message shortened} other {# messages shortened}}. {notice}",
        {
          $locale: locale,
          omitted: Number(omitted),
          shortened: Number(shortened),
          notice: shownNotice,
        },
      ),
    );
  }
  if (omitted !== undefined) {
    return m(
      msg(
        "Summary: {count, plural, one {# message omitted} other {# messages omitted}}. {notice}",
        { $locale: locale, count: Number(omitted), notice: shownNotice },
      ),
    );
  }
  return m(
    msg(
      "Summary: {count, plural, one {# message shortened} other {# messages shortened}}. {notice}",
      { $locale: locale, count: Number(shortened ?? 0), notice: shownNotice },
    ),
  );
}

interface ProviderRuntimeTemplate {
  readonly pattern: RegExp;
  readonly localize: (match: RegExpExecArray, locale: MossLocaleCode) => string;
}

const TEMPLATE_MESSAGES: readonly ProviderRuntimeTemplate[] = [
  // A Codex MCP server that failed to start: the server name and the vendor's own
  // refusal stay verbatim.
  {
    pattern: /^MCP server "([^"\n]+)" is not signed in\. Its tools are unavailable for now\.$/u,
    localize: (match, locale) =>
      m(
        msg('MCP server "{name}" is not signed in. Its tools are unavailable for now.', {
          $locale: locale,
          name: match[1],
        }),
      ),
  },
  {
    pattern: /^MCP server "([^"\n]+)" could not start\. Its tools are unavailable for now\.$/u,
    localize: (match, locale) => mcpCouldNotStart(match[1] ?? "", locale),
  },
  {
    pattern:
      /^MCP server "([^"\n]+)" refused access \(([\s\S]+)\)\. Its tools are unavailable for now\.$/u,
    localize: (match, locale) =>
      m(
        msg('MCP server "{name}" refused access ({reason}). Its tools are unavailable for now.', {
          $locale: locale,
          name: match[1],
          reason: match[2],
        }),
      ),
  },
  // Rows stored by 1.0.7 candidates, before the sentence above.
  {
    pattern: /^MCP server "([^"\n]+)" failed to start(?: \(HTTP 403\))?: [\s\S]+$/u,
    localize: (match, locale) => mcpCouldNotStart(match[1] ?? "", locale),
  },
  {
    pattern:
      /^This Pi account has no sign-in for (.+)\. Switch to Moss or another model to continue\.$/u,
    localize: (match, locale) =>
      m(
        msg(
          "This Pi account has no sign-in for {model}. Switch to Moss or another model to continue.",
          { $locale: locale, model: match[1] },
        ),
      ),
  },
  {
    pattern: /^Request retry (\d+)\/(\d+) in (\d+)s \(connection error\)\.$/u,
    localize: (match, locale) =>
      m(
        msg("Request retry {attempt}/{total} in {seconds}s (connection error).", {
          $locale: locale,
          attempt: match[1],
          total: match[2],
          seconds: match[3],
        }),
      ),
  },
  {
    pattern: /^Request retry (\d+)\/(\d+) in (\d+)s \(HTTP (\d+)\)\.$/u,
    localize: (match, locale) =>
      m(
        msg("Request retry {attempt}/{total} in {seconds}s (HTTP {status}).", {
          $locale: locale,
          attempt: match[1],
          total: match[2],
          seconds: match[3],
          status: match[4],
        }),
      ),
  },
  {
    // The provider's own error text follows; it's transport detail, so it stays out.
    pattern: /^Pi retrying after provider error \(attempt (\d+)\/(\d+), retrying in ([\d.]+)s\)/u,
    localize: (match, locale) =>
      m(
        msg(
          "Pi retrying after provider error (attempt {attempt}/{total}, retrying in {seconds}s)",
          { $locale: locale, attempt: match[1], total: match[2], seconds: match[3] },
        ),
      ),
  },
  {
    pattern:
      /^([A-Za-z][A-Za-z0-9 .-]{0,30}) stopped responding \(no activity for (\d+)s\); the turn was (aborted|timed out)\.$/u,
    localize: (match, locale) =>
      match[3] === "aborted"
        ? m(
            msg(
              "{provider} stopped responding (no activity for {seconds}s); the turn was aborted.",
              { $locale: locale, provider: match[1], seconds: match[2] },
            ),
          )
        : m(
            msg(
              "{provider} stopped responding (no activity for {seconds}s); the turn was timed out.",
              { $locale: locale, provider: match[1], seconds: match[2] },
            ),
          ),
  },
  {
    // "Summary: 2 messages omitted; 1 message shortened. <notice>"
    pattern: /^Summary: ((?:\d+ messages? (?:omitted|shortened)(?:; )?)+)\. (.+)$/u,
    localize: (match, locale) => localizeSummary(match[1] ?? "", match[2] ?? "", locale),
  },
  {
    pattern: /^Subagent '([^'\r\n]+)' already finished; the message was not delivered\.$/u,
    localize: (match, locale) =>
      m(
        msg("Subagent ''{name}'' already finished; the message was not delivered.", {
          $locale: locale,
          name: match[1],
        }),
      ),
  },
  {
    pattern: /^Failed to stop subagent task '([^'\r\n]+)'\.$/u,
    localize: (match, locale) =>
      m(msg("Failed to stop subagent task ''{name}''.", { $locale: locale, name: match[1] })),
  },
  {
    pattern:
      /^Cannot stop provider task '([^'\r\n]+)' because the provider runtime is not active\.$/u,
    localize: (match, locale) =>
      m(
        msg("Cannot stop provider task ''{task}'' because the provider runtime is not active.", {
          $locale: locale,
          task: match[1],
        }),
      ),
  },
  {
    pattern: /^Provider '([^'\r\n]+)' does not support stopping a provider task\.$/u,
    localize: (match, locale) =>
      m(
        msg("Provider ''{provider}'' does not support stopping a provider task.", {
          $locale: locale,
          provider: match[1],
        }),
      ),
  },
  {
    pattern:
      /^Cannot background provider task '([^'\r\n]+)' because the provider runtime is not active\.$/u,
    localize: (match, locale) =>
      m(
        msg(
          "Cannot background provider task ''{task}'' because the provider runtime is not active.",
          { $locale: locale, task: match[1] },
        ),
      ),
  },
  {
    pattern: /^Provider '([^'\r\n]+)' does not support backgrounding a provider task\.$/u,
    localize: (match, locale) =>
      m(
        msg("Provider ''{provider}'' does not support backgrounding a provider task.", {
          $locale: locale,
          provider: match[1],
        }),
      ),
  },
  {
    pattern:
      /^Cannot message subagent '([^'\r\n]+)' because the provider runtime is not active\.$/u,
    localize: (match, locale) =>
      m(
        msg("Cannot message subagent ''{name}'' because the provider runtime is not active.", {
          $locale: locale,
          name: match[1],
        }),
      ),
  },
  {
    pattern: /^Provider '([^'\r\n]+)' does not support messaging a running subagent\.$/u,
    localize: (match, locale) =>
      m(
        msg("Provider ''{provider}'' does not support messaging a running subagent.", {
          $locale: locale,
          provider: match[1],
        }),
      ),
  },
  {
    pattern:
      /^The Moss model gateway is rate limiting requests right now\. Try again in about ([^\r\n]+)\.$/u,
    localize: (match, locale) =>
      m(
        msg(
          "The Moss model gateway is rate limiting requests right now. Try again in about {duration}.",
          { $locale: locale, duration: match[1] },
        ),
      ),
  },
  {
    pattern:
      /^Moss account quota is exhausted for this period\. Top up your plan, or try again in about ([^\r\n]+)\.$/u,
    localize: (match, locale) =>
      m(
        msg(
          "Moss account quota is exhausted for this period. Top up your plan, or try again in about {duration}.",
          { $locale: locale, duration: match[1] },
        ),
      ),
  },
  {
    pattern:
      /^exceeded retry limit, last status:\s*429 Too Many Requests(?:,\s*request id:\s*[^\r\n]+)?$/iu,
    localize: (_match, locale) =>
      m(msg("The Moss model gateway is rate limiting requests right now. Try again in a moment."), {
        $locale: locale,
      }),
  },
  {
    pattern:
      /^([^\r\n]+) ended the turn without a reply\. The Moss model service may have refused the request\. Check your plan or try again\.$/u,
    localize: (match, locale) =>
      m(
        msg(
          "{provider} ended the turn without a reply. The Moss model service may have refused the request. Check your plan or try again.",
          { $locale: locale, provider: match[1] },
        ),
      ),
  },
  {
    pattern: /^(\d+) tasks: ([^\r\n]+)$/u,
    localize: (match, locale) =>
      m(
        msg("{count, plural, one {# task} other {# tasks}}: {tasks}", {
          $locale: locale,
          count: Number(match[1]),
          tasks: match[2],
        }),
      ),
  },
  {
    pattern: CODEX_UNSUPPORTED_SERVICE_TIER_PATTERN,
    localize: (match, locale) =>
      m(
        msg(
          '{model} doesn\'t offer the "{tier}" speed set in your Codex config, so it runs at standard speed.',
          { $locale: locale, model: match[1], tier: match[2] },
        ),
      ),
  },
];

function mcpCouldNotStart(name: string, locale: MossLocaleCode): string {
  return m(
    msg('MCP server "{name}" could not start. Its tools are unavailable for now.', {
      $locale: locale,
      name,
    }),
  );
}

export function normalizeProviderRuntimeMessage(message: string): string {
  const trimmed = message.trim();
  if (RAW_PERSONAL_CODEX_USAGE_LIMIT_PATTERN.test(trimmed)) {
    return PERSONAL_CODEX_USAGE_LIMIT_MESSAGE;
  }
  const unsupportedTier = RAW_CODEX_UNSUPPORTED_SERVICE_TIER_PATTERN.exec(trimmed);
  return unsupportedTier
    ? codexUnsupportedServiceTierMessage(unsupportedTier[1] ?? "", unsupportedTier[2] ?? "")
    : message;
}

function localizeKnown(normalized: string, locale: MossLocaleCode): string | null {
  const exact = EXACT_MESSAGES[normalized];
  if (exact !== undefined) {
    return m(exact, { $locale: locale });
  }

  for (const template of TEMPLATE_MESSAGES) {
    const match = template.pattern.exec(normalized);
    if (match) {
      return template.localize(match, locale);
    }
  }

  return null;
}

export function isKnownProviderRuntimeMessage(message: string): boolean {
  return localizeKnown(normalizeProviderRuntimeMessage(message), "en") !== null;
}

export function localizeProviderRuntimeMessage(message: string, locale: MossLocaleCode): string {
  const normalized = normalizeProviderRuntimeMessage(message);
  return localizeKnown(normalized, locale) ?? normalized;
}
