// FILE: serverText.ts
// Purpose: Sentences the server and the shared catalogs send in English (provider health, update
//          results, plugin and connector descriptions), shown in the language on screen.
// Layer: Web presentation. Names, commands, versions, paths and CLI output are passed through.

import { msg } from "gt-react";
import { knownText, m } from "~/i18n/catalog";
import type { MossLocaleCode } from "~/uiLocale";
import "./serverTextCatalog";

const TIMEOUT_DETAIL = "Timed out while running command.";

function detailText(detail: string): string {
  if (detail === TIMEOUT_DETAIL) return m(msg("Timed out while running command."));
  return localizeServerText(detail);
}

function installHint(hint: string): string {
  const command = /^Install it with (`[^`]+`)\.$/.exec(hint);
  return command
    ? m(msg("Install it with {command}.", { command: command[1]! }))
    : detailText(hint);
}

type Pattern = readonly [RegExp, (...slots: string[]) => string];

const PATTERNS: ReadonlyArray<Pattern> = [
  [
    /^(.+) CLI is installed but failed to run\.$/,
    (name) => m(msg("{name} CLI is installed but failed to run.", { name })),
  ],
  [
    /^(.+) CLI is installed but failed to run\. (.+)$/s,
    (name, detail = "") =>
      m(
        msg("{name} CLI is installed but failed to run. {detail}", {
          name,
          detail: detailText(detail),
        }),
      ),
  ],
  [
    /^Failed to execute (?:the )?(.+) CLI health check: (.+?)\.?$/s,
    (name, detail = "") =>
      m(
        msg("Failed to execute the {name} CLI health check: {detail}", {
          name,
          detail: detailText(detail),
        }),
      ),
  ],
  [
    /^Could not verify (.+) authentication status from JSON output \(missing auth marker\)\.$/,
    (name) =>
      m(
        msg(
          "Could not verify {name} authentication status from JSON output (missing auth marker).",
          { name },
        ),
      ),
  ],
  [
    /^Could not verify (.+) authentication status\.$/,
    (name) => m(msg("Could not verify {name} authentication status.", { name })),
  ],
  [
    /^Could not verify (.+) authentication status[.:] (.+?)$/s,
    (name, detail = "") =>
      m(
        msg("Could not verify {name} authentication status. {detail}", {
          name,
          detail: detailText(detail),
        }),
      ),
  ],
  [
    /^(.+) CLI \((`[^`]+`)\) is not installed or not on PATH\. (.+)$/s,
    (name, command, hint = "") =>
      m(
        msg("{name} CLI ({command}) is not installed or not on PATH. {hint}", {
          name,
          command,
          hint: installHint(hint),
        }),
      ),
  ],
  [
    /^(.+) CLI is installed\. (.+)$/s,
    (name, hint = "") =>
      m(msg("{name} CLI is installed. {hint}", { name, hint: detailText(hint) })),
  ],
  [
    /^Provider '(.+)' is no longer supported by Moss\.$/,
    (name) => m(msg("Provider ''{name}'' is no longer supported by Moss.", { name })),
  ],
  [
    /^Provider driver '(.+)' is not supported by this Moss build\.$/,
    (name) => m(msg("Provider driver ''{name}'' is not supported by this Moss build.", { name })),
  ],
  [
    /^Failed to prepare the private provider account home\. (.+)$/s,
    (detail) => m(msg("Failed to prepare the private provider account home. {detail}", { detail })),
  ],
  [
    /^(ChatGPT|Claude)(?: (.+))? Subscription$/,
    (brand, tier) => m(msg("{plan} Subscription", { plan: tier ? `${brand} ${tier}` : brand })),
  ],
  [
    /^OpenCode will use the configured server at (.+) with experimental WebSockets enabled\.$/,
    (url) =>
      m(
        msg(
          "OpenCode will use the configured server at {url} with experimental WebSockets enabled.",
          { url },
        ),
      ),
  ],
  [
    /^OpenCode will use the configured server at (.+)\.$/,
    (url) => m(msg("OpenCode will use the configured server at {url}.", { url })),
  ],
  [
    /^Pi CLI health check failed[.:] (.+?)$/s,
    (detail) => m(msg("Pi CLI health check failed: {detail}", { detail })),
  ],
  [
    /^Pi CLI (.+) is too old for Moss\. Upgrade to (.+) or newer\.$/,
    (version, minimum) =>
      m(
        msg("Pi CLI {version} is too old for Moss. Upgrade to {minimum} or newer.", {
          version,
          minimum,
        }),
      ),
  ],
  [
    /^Pi CLI is installed\. Moss will use Pi agent dir (.+)\.$/,
    (dir) => m(msg("Pi CLI is installed. Moss will use Pi agent dir {dir}.", { dir })),
  ],
  [
    /^OMP CLI health check failed[.:] (.+?)$/s,
    (detail) => m(msg("OMP CLI health check failed: {detail}", { detail })),
  ],
  [
    /^OMP CLI is installed\. Moss will use the OMP agent dir (.+)\.$/,
    (dir) => m(msg("OMP CLI is installed. Moss will use the OMP agent dir {dir}.", { dir })),
  ],
  [
    /^Antigravity CLI health check failed: (.+)$/s,
    (detail) => m(msg("Antigravity CLI health check failed: {detail}", { detail })),
  ],
  [
    /^Antigravity CLI (.+) is too old for Moss\. Upgrade to (.+) or newer\.$/,
    (version, minimum) =>
      m(
        msg("Antigravity CLI {version} is too old for Moss. Upgrade to {minimum} or newer.", {
          version,
          minimum,
        }),
      ),
  ],
  [
    /^Cursor Agent is authenticated, but model discovery failed[.:] (.+?)$/s,
    (detail) =>
      m(msg("Cursor Agent is authenticated, but model discovery failed: {detail}", { detail })),
  ],
  [
    /^Gemini CLI is installed, but Moss could not verify authentication or discover models\. (.+)$/s,
    (detail) =>
      m(
        msg(
          "Gemini CLI is installed, but Moss could not verify authentication or discover models. {detail}",
          { detail },
        ),
      ),
  ],
  [
    /^Gemini is not authenticated because Google Code Assist OAuth for individual accounts appears to require Antigravity\. For Moss, use (.+) or Vertex AI auth \((.+)\); use Antigravity for individual Code Assist OAuth until Gemini CLI exposes a compatible path\.$/s,
    (apiKey, vertex) =>
      m(
        msg(
          "Gemini is not authenticated because Google Code Assist OAuth for individual accounts appears to require Antigravity. For Moss, use {apiKey} or Vertex AI auth ({vertex}); use Antigravity for individual Code Assist OAuth until Gemini CLI exposes a compatible path.",
          { apiKey, vertex },
        ),
      ),
  ],
  [
    /^Gemini is not authenticated\. (.*) Use Gemini API key or Vertex AI auth for Moss: set (.+) in (`[^`]+`), or set Vertex AI env \((.+)\), then refresh provider status\.$/s,
    (detail, apiKey, envFile, vertex) =>
      m(
        msg(
          "Gemini is not authenticated. {detail} Use Gemini API key or Vertex AI auth for Moss: set {apiKey} in {envFile}, or set Vertex AI env ({vertex}), then refresh provider status.",
          { detail, apiKey, envFile, vertex },
        ),
      ),
  ],
  [
    /^Timed out while starting Gemini ACP session\. Last output: (.+)$/s,
    (detail) =>
      m(msg("Timed out while starting Gemini ACP session. Last output: {detail}", { detail })),
  ],
  [
    /^Gemini ACP exited before responding \((.+)\)\.$/,
    (detail) => m(msg("Gemini ACP exited before responding ({detail}).", { detail })),
  ],
  [
    /^Update command completed, but Moss still detects an outdated provider version(?: \(installed ([^,]+), latest ([^)]+)\))?\.(?: Suggested command: (.+))?$/s,
    (installed, latest, hint) => {
      const base =
        installed && latest
          ? m(
              msg(
                "Update command completed, but Moss still detects an outdated provider version (installed {installed}, latest {latest}).",
                { installed, latest },
              ),
            )
          : m(
              msg("Update command completed, but Moss still detects an outdated provider version."),
            );
      return hint ? `${base} ${m(msg("Suggested command: {hint}", { hint }))}` : base;
    },
  ],
];

/**
 * A sentence from the server or a shared catalog in the language on screen. Sentences Moss does
 * not know arrive as they came.
 */
export function localizeServerText(text: string, locale?: MossLocaleCode): string {
  const known = knownText(text, locale);
  if (known !== text) return known;
  for (const [pattern, translate] of PATTERNS) {
    const match = pattern.exec(text);
    if (match) return translate(...match.slice(1).map((slot) => slot ?? ""));
  }
  return text;
}
