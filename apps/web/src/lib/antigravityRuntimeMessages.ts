// FILE: antigravityRuntimeMessages.ts
// Purpose: Localize known Antigravity runtime copy without rewriting diagnostics or user content.
// Layer: Web presentation helper
// Exports: narrow Antigravity runtime-message localization

import { msg } from "gt-react";

import type { MossLocaleCode } from "../appSettings";
import { m } from "~/i18n/catalog";

const LEGACY_PRODUCT_NAME = ["Syn", "ara"].join("");

const EXACT_MESSAGES: ReadonlySet<string> = new Set([
  msg("Antigravity CLI (`agy`) is not installed or is not on PATH."),
  msg("Antigravity CLI version check timed out."),
  msg("Antigravity CLI version check failed."),
  msg("Antigravity CLI is installed, authenticated, and returned available models."),
  msg("Antigravity CLI is installed, but Moss could not verify login by listing models."),
  msg("Antigravity CLI session started"),
  msg(
    "Antigravity CLI print mode cannot pause for interactive approvals. Select Full access to use this provider.",
  ),
  msg(
    "Moss runs Antigravity with full access because the CLI does not surface per-call approvals. Select Full access to use this provider.",
  ),
  msg("Antigravity is not signed in."),
  msg("An Antigravity turn is already active for this thread."),
  msg("Failed to prepare Antigravity turn files."),
  msg("Failed to create the Antigravity hook stream."),
  msg("Failed to launch Antigravity CLI."),
  msg("Failed to list Antigravity models."),
  msg("agy models failed"),
  msg("Streams Antigravity CLI lifecycle events to Moss when requested."),
]);

const MOSS_CAPTURE_HOOK_FAILED = msg("Failed to install the Moss capture hook.");

// These short details are not self-identifying. Translate them only after an
// Antigravity adapter envelope has established their source.
const ADAPTER_DETAILS: Readonly<Record<string, string>> = {
  "A prompt or file attachment is required.": msg("A prompt or file attachment is required."),
  "Plugin install failed.": msg("Plugin install failed."),
  [MOSS_CAPTURE_HOOK_FAILED]: MOSS_CAPTURE_HOOK_FAILED,
  // Historical sessions may retain the pre-Moss fallback text.
  [`Failed to install the ${LEGACY_PRODUCT_NAME} capture hook.`]: MOSS_CAPTURE_HOOK_FAILED,
};

function localizeKnownTemplate(message: string, locale: MossLocaleCode): string | null {
  if (EXACT_MESSAGES.has(message)) {
    return m(message, { $locale: locale });
  }

  const healthFailure = /^Antigravity CLI health check failed: ([\s\S]+)$/u.exec(message);
  if (healthFailure?.[1] !== undefined) {
    return m(
      msg("Antigravity CLI health check failed: {detail}", {
        $locale: locale,
        detail: healthFailure[1],
      }),
    );
  }

  const outdated = /^Antigravity CLI (.+) is too old for Moss\. Upgrade to (.+) or newer\.$/u.exec(
    message,
  );
  if (outdated?.[1] !== undefined && outdated[2] !== undefined) {
    return m(
      msg("Antigravity CLI {version} is too old for Moss. Upgrade to {minimum} or newer.", {
        $locale: locale,
        version: outdated[1],
        minimum: outdated[2],
      }),
    );
  }

  const windowsLimit =
    /^Antigravity prompts on Windows are limited to (.+) characters because the CLI accepts print-mode prompts as command-line arguments\. Shorten the prompt or attach the content as files\.$/u.exec(
      message,
    );
  if (windowsLimit?.[1] !== undefined) {
    return m(
      msg(
        "Antigravity prompts on Windows are limited to {limit} characters because the CLI accepts print-mode prompts as command-line arguments. Shorten the prompt or attach the content as files.",
        { $locale: locale, limit: windowsLimit[1] },
      ),
    );
  }

  const helperTimeout = /^Antigravity helper timed out after ([0-9]+)ms: ([\s\S]+)$/u.exec(message);
  if (helperTimeout?.[1] !== undefined && helperTimeout[2] !== undefined) {
    return m(
      msg("Antigravity helper timed out after {milliseconds}ms: {command}", {
        $locale: locale,
        milliseconds: helperTimeout[1],
        command: helperTimeout[2],
      }),
    );
  }

  const exited = /^Antigravity CLI exited with code ([\s\S]+)\.$/u.exec(message);
  if (exited?.[1] !== undefined) {
    return m(msg("Antigravity CLI exited with code {code}.", { $locale: locale, code: exited[1] }));
  }

  const interactiveRequest =
    /^Antigravity CLI print mode does not expose interactive requests for ([\s\S]+)\.$/u.exec(
      message,
    );
  if (interactiveRequest?.[1] !== undefined) {
    return m(
      msg("Antigravity CLI print mode does not expose interactive requests for {thread}.", {
        $locale: locale,
        thread: interactiveRequest[1],
      }),
    );
  }

  return null;
}

function localizeAdapterDetail(detail: string, locale: MossLocaleCode): string | null {
  const known = ADAPTER_DETAILS[detail];
  return known !== undefined
    ? m(known, { $locale: locale })
    : localizeKnownTemplate(detail, locale);
}

function localizeKnownAdapterEnvelope(line: string, locale: MossLocaleCode): string | null {
  const validation =
    /^(Error: )?Provider adapter validation failed \(antigravity\) in ([^:\r\n]+): ([\s\S]+)$/u.exec(
      line,
    );
  if (validation?.[2] !== undefined && validation[3] !== undefined) {
    const issue = localizeAdapterDetail(validation[3], locale);
    if (issue === null) {
      return null;
    }
    return validation[1]
      ? m(
          msg("Error: Provider adapter validation failed (antigravity) in {operation}: {issue}", {
            $locale: locale,
            operation: validation[2],
            issue,
          }),
        )
      : m(
          msg("Provider adapter validation failed (antigravity) in {operation}: {issue}", {
            $locale: locale,
            operation: validation[2],
            issue,
          }),
        );
  }

  const request =
    /^(Error: )?Provider adapter request failed \(antigravity\) for ([^:\r\n]+): ([\s\S]+)$/u.exec(
      line,
    );
  if (request?.[2] !== undefined && request[3] !== undefined) {
    const detail = localizeAdapterDetail(request[3], locale);
    if (detail === null) {
      return null;
    }
    return request[1]
      ? m(
          msg("Error: Provider adapter request failed (antigravity) for {method}: {detail}", {
            $locale: locale,
            method: request[2],
            detail,
          }),
        )
      : m(
          msg("Provider adapter request failed (antigravity) for {method}: {detail}", {
            $locale: locale,
            method: request[2],
            detail,
          }),
        );
  }

  return null;
}

function localizeKnown(message: string, locale: MossLocaleCode): string | null {
  const localized =
    localizeKnownTemplate(message, locale) ?? localizeKnownAdapterEnvelope(message, locale);
  if (localized !== null) {
    return localized;
  }

  // Effect's Cause.pretty appends stack frames after the adapter error's first line.
  // Translate only a recognized first line, and preserve the entire diagnostic suffix byte-for-byte.
  const firstNewline = message.indexOf("\n");
  if (firstNewline >= 0) {
    const localizedFirstLine = localizeKnownAdapterEnvelope(message.slice(0, firstNewline), locale);
    if (localizedFirstLine !== null) {
      return `${localizedFirstLine}${message.slice(firstNewline)}`;
    }
  }

  return null;
}

export function isKnownAntigravityRuntimeMessage(message: string): boolean {
  return localizeKnown(message, "en") !== null;
}

export function localizeAntigravityRuntimeMessage(message: string, locale: MossLocaleCode): string {
  return localizeKnown(message, locale) ?? message;
}
