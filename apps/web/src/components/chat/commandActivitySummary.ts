// Observed: CHIP Sx/Cx + skill-exploration-labels. Running generic commands
// never repeat raw argv; settled commands show argv only while collapsed.
// Auto-review-declined and background-terminal branches follow CHIP Sx precedence.
import type { MossLocaleCode } from "../../appSettings";
import type { WorkLogLiveActivity } from "../../workLog";
import { isLiveActivityInProgress } from "../../lib/liveActivityPresentation";
import { literalCommandWords, skillScriptCommand } from "../../lib/commandPresentation";
import { normalizeShellCommand } from "./CommandShellDetails.logic";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export type CommandActivitySummaryOptions = {
  /** CHIP wasDeclinedByAutoReview — only when provider declined + denied review. */
  wasDeclinedByAutoReview?: boolean;
  /**
   * CHIP isBackgroundTerminalRunning / Finished. Only pass when derived from
   * typed processId + turn settlement; never invent from elapsed alone.
   */
  isBackgroundTerminalRunning?: boolean;
  isBackgroundTerminalFinished?: boolean;
  /**
   * When the command has no semantic classification (not declined, no
   * visualization/date/skill/background match), return null instead of the
   * generic "Running command/Ran command" fallback so callers can degrade to
   * the upstream heading+preview display.
   */
  suppressGenericFallback?: boolean;
};

function readsCurrentDateTime(command: string): boolean {
  const tokens = literalCommandWords(command);
  if (!tokens) return false;
  return (
    tokens[0]?.split("/").at(-1) === "date" &&
    tokens
      .slice(1)
      .every(
        (arg) =>
          arg.startsWith("+") ||
          ["-u", "--utc", "--universal", "-R", "--rfc-email", "-I"].includes(arg) ||
          arg.startsWith("-I=") ||
          arg.startsWith("--iso-8601") ||
          arg.startsWith("--rfc-3339"),
      )
  );
}

function visualizationKind(command: string): "create" | "update" | null {
  if (
    !/(?:^|[\\/])visualizations(?:[\\/"'\s;]|$)/i.test(command) ||
    !/(?:^|\s)(?:apply_patch|mkdir|tee|touch|cp|mv|install)(?:\s|$)|(?:^|[^<])>>?/.test(command)
  )
    return null;
  if (/\*\*\* Add File:[^\r\n]*[\\/]visualizations(?:[\\/"'\s;]|$)/i.test(command)) return "create";
  if (/\*\*\* Update File:[^\r\n]*[\\/]visualizations(?:[\\/"'\s;]|$)/i.test(command))
    return "update";
  return /\*\*\* Delete File:[^\r\n]*[\\/]visualizations(?:[\\/"'\s;]|$)/i.test(command)
    ? null
    : "create";
}

type CommandRunState = "running" | "stopped" | "done";

function dateCheckSummary(
  state: CommandRunState,
  elapsed: string | null,
  locale: MossLocaleCode,
): string {
  if (elapsed) {
    if (state === "running")
      return m(
        msg("Checking the current date and time for {elapsed}", { $locale: locale, elapsed }),
      );
    if (state === "stopped")
      return m(
        msg("Stopped checking the current date and time after {elapsed}", {
          $locale: locale,
          elapsed,
        }),
      );
    return m(msg("Checked the current date and time in {elapsed}", { $locale: locale, elapsed }));
  }
  if (state === "running") return m(msg("Checking the current date and time"), { $locale: locale });
  if (state === "stopped")
    return m(msg("Stopped checking the current date and time"), { $locale: locale });
  return m(msg("Checked the current date and time"), { $locale: locale });
}

function genericCommandSummary(
  state: CommandRunState,
  elapsed: string | null,
  locale: MossLocaleCode,
): string {
  if (elapsed) {
    if (state === "running")
      return m(msg("Running command for {elapsed}", { $locale: locale, elapsed }));
    if (state === "stopped")
      return m(msg("Stopped command after {elapsed}", { $locale: locale, elapsed }));
    return m(msg("Ran command in {elapsed}", { $locale: locale, elapsed }));
  }
  if (state === "running") return m(msg("Running command"), { $locale: locale });
  if (state === "stopped") return m(msg("Stopped command"), { $locale: locale });
  return m(msg("Ran command"), { $locale: locale });
}

function targetCommandSummary(
  target: string,
  state: CommandRunState,
  elapsed: string | null,
  locale: MossLocaleCode,
): string {
  if (elapsed) {
    if (state === "running")
      return m(msg("Running {target} for {elapsed}", { $locale: locale, target, elapsed }));
    if (state === "stopped")
      return m(msg("Stopped {target} after {elapsed}", { $locale: locale, target, elapsed }));
    return m(msg("Ran {target} in {elapsed}", { $locale: locale, target, elapsed }));
  }
  if (state === "running") return m(msg("Running {target}", { $locale: locale, target }));
  if (state === "stopped") return m(msg("Stopped {target}", { $locale: locale, target }));
  return m(msg("Ran {target}", { $locale: locale, target }));
}

function skillScriptSummary(
  skill: { readonly fileName: string; readonly skillName: string },
  state: CommandRunState,
  elapsed: string | null,
  locale: MossLocaleCode,
): string {
  const vars = { $locale: locale, fileName: skill.fileName, skillName: skill.skillName };
  if (elapsed) {
    if (state === "running")
      return m(
        msg("Running script {fileName} from {skillName} skill for {elapsed}", { ...vars, elapsed }),
      );
    if (state === "stopped")
      return m(
        msg("Stopped script {fileName} from {skillName} skill after {elapsed}", {
          ...vars,
          elapsed,
        }),
      );
    return m(
      msg("Ran script {fileName} from {skillName} skill in {elapsed}", { ...vars, elapsed }),
    );
  }
  if (state === "running") return m(msg("Running script {fileName} from {skillName} skill", vars));
  if (state === "stopped") return m(msg("Stopped script {fileName} from {skillName} skill", vars));
  return m(msg("Ran script {fileName} from {skillName} skill", vars));
}

function visualizationSummary(
  kind: "create" | "update",
  running: boolean,
  locale: MossLocaleCode,
): string {
  if (kind === "create") {
    return running
      ? m(msg("Creating visualization"), { $locale: locale })
      : m(msg("Created visualization"), { $locale: locale });
  }
  return running
    ? m(msg("Updating visualization"), { $locale: locale })
    : m(msg("Updated visualization"), { $locale: locale });
}

export function commandActivitySummary(
  command: string,
  activity: WorkLogLiveActivity | undefined,
  elapsed: string | null,
  locale: MossLocaleCode,
  expanded: boolean,
  options: CommandActivitySummaryOptions = {},
): string | null {
  const normalized = normalizeShellCommand(command);
  // CHIP Sx: wasDeclinedByAutoReview wins before date/visualization/generic.
  if (options.wasDeclinedByAutoReview) {
    const raw = !expanded && normalized ? normalized : "";
    if (raw) {
      return m(msg("Command declined by auto-review: {raw}", { $locale: locale, raw }));
    }
    return m(msg("Command declined by auto-review", { $locale: locale }));
  }

  const running = activity ? isLiveActivityInProgress(activity) : false;
  const stopped = activity?.state === "cancelled";

  const kind = !stopped && activity?.state !== "failed" ? visualizationKind(normalized) : null;
  if (kind) {
    return visualizationSummary(kind, running, locale);
  }
  const date = readsCurrentDateTime(normalized);
  const skill =
    !expanded || options.isBackgroundTerminalRunning || options.isBackgroundTerminalFinished
      ? skillScriptCommand(normalized)
      : null;
  // Sx gives visualization and date classifications priority over background.
  if (!date) {
    // Only when caller proved turn settlement + process flags.
    if (running && options.isBackgroundTerminalRunning) {
      if (skill) {
        return m(
          msg("Started background terminal running {fileName} from {skillName} skill", {
            $locale: locale,
            fileName: skill.fileName,
            skillName: skill.skillName,
          }),
        );
      }
      if (normalized) {
        return m(
          msg("Started background terminal with {normalized}", { $locale: locale, normalized }),
        );
      }
      return m(msg("Started background terminal", { $locale: locale }));
    }
    if (options.isBackgroundTerminalFinished) {
      if (stopped && skill) {
        return m(
          msg("Background terminal stopped with script {fileName} from {skillName} skill", {
            $locale: locale,
            fileName: skill.fileName,
            skillName: skill.skillName,
          }),
        );
      }
      if (skill) {
        return m(
          msg("Background terminal finished running {fileName} from {skillName} skill", {
            $locale: locale,
            fileName: skill.fileName,
            skillName: skill.skillName,
          }),
        );
      }
      if (stopped && normalized) {
        return m(
          msg("Background terminal stopped with {normalized}", { $locale: locale, normalized }),
        );
      }
      if (stopped) return m(msg("Background terminal stopped", { $locale: locale }));
      if (normalized) return m(msg("Ran {normalized}", { $locale: locale, normalized }));
      return m(msg("Background terminal finished", { $locale: locale }));
    }
  }
  // Only suppress when the target falls back to the generic "command" wording (running,
  // expanded or no command text), so the caller shows the upstream heading and preview; a
  // settled summary ("Ran pwd") stays.
  if (!date && options.suppressGenericFallback && (running || expanded || !normalized)) {
    return null;
  }
  const state: CommandRunState = running ? "running" : stopped ? "stopped" : "done";
  const shownElapsed = elapsed && elapsed !== "0s" ? elapsed : null;
  if (date) return dateCheckSummary(state, shownElapsed, locale);
  if (running || expanded || !normalized) return genericCommandSummary(state, shownElapsed, locale);
  if (skill) return skillScriptSummary(skill, state, shownElapsed, locale);
  return targetCommandSummary(normalized, state, shownElapsed, locale);
}
