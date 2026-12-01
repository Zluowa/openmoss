// FILE: inboxStories.ts
// Purpose: Words for the Inbox recap: a short digest paragraph that tells the day, and
//          compact tiles (a lead, one value, a short detail) for a glance at each part of it.
//          A sentence or tile exists only when its data does.
// Layer: Web inbox logic
// Exports: buildInboxDigest, buildTaskDigest, buildInboxTiles, digest and tile types

import {
  PROVIDER_DISPLAY_NAMES,
  type ProviderKind,
  type StatsGetRecapResult,
} from "@moss/contracts";
import { formatModelDisplayName } from "@moss/shared/model";

import type { ProviderUsageProgressTrackProps } from "~/lib/providerUsageDisplay";
import { formatClockDuration } from "../../session-logic";
import { formatCompact, formatNumber } from "../profile/profileFormatting";
import {
  compareWithYesterday,
  modelIconProvider,
  recapTokens,
  type InboxSlotSummary,
  type RecapTotals,
} from "./inbox.logic";
import { msg } from "gt-react";
import { activeMossLocale, m } from "~/i18n/catalog";
import { isMossLocaleCode, type MossLocaleCode } from "~/uiLocale";

export type InboxIcon =
  | { readonly kind: "provider"; readonly provider: ProviderKind }
  | { readonly kind: "project"; readonly projectId: string };

export type InboxTone = "good" | "bad";

/** A run of digest text; `strong` runs carry the facts and may lead with an icon. */
export type DigestPart =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "strong";
      readonly text: string;
      readonly icon?: InboxIcon;
      readonly tone?: InboxTone;
    };

export interface DigestSentence {
  readonly id: "sent" | "work" | "agents" | "yesterday" | "tasks";
  readonly parts: readonly DigestPart[];
}

export type InboxTileId = "model" | "project" | "tokens" | "agents" | "yesterday" | "quota";

export interface InboxTile {
  readonly id: InboxTileId;
  readonly lead: string;
  readonly value: string;
  readonly detail: string;
  readonly detailTone?: InboxTone;
  readonly icon?: InboxIcon;
  /** Quota left, drawn with the shared usage track. */
  readonly track?: ProviderUsageProgressTrackProps;
}

export interface InboxQuotaSummary {
  readonly provider: ProviderKind;
  readonly name: string;
  readonly window: string;
  readonly remainingPercent: number;
  /** "Resets in 3d" style countdown, when the provider reports one. */
  readonly resetText?: string | null;
  readonly track: ProviderUsageProgressTrackProps;
}

export interface InboxRecapInput {
  readonly locale?: string;
  readonly recap: StatsGetRecapResult;
  readonly previousRecap: StatsGetRecapResult | undefined;
  /** Yesterday's totals up to this same time of day. */
  readonly yesterdaySoFar: RecapTotals | null;
  readonly slots: readonly InboxSlotSummary[];
  /** Today's to-dos (see selectInboxTasks); left out where Tasks is not offered. */
  readonly tasks?: InboxTaskCounts | undefined;
}

export interface InboxTaskCounts {
  readonly open: number;
  readonly done: number;
  readonly overdue: number;
}

type Locale = MossLocaleCode;

function uiLocale(locale: string | undefined): Locale {
  return locale && isMossLocaleCode(locale) ? locale : activeMossLocale();
}

function prompts(count: number, locale: Locale): string {
  return m(msg("{count, plural, one {# prompt} other {# prompts}}", { $locale: locale, count }));
}

function chats(count: number, locale: Locale): string {
  return m(msg("{count, plural, one {# chat} other {# chats}}", { $locale: locale, count }));
}

function turns(count: number, locale: Locale): string {
  return m(msg("{count, plural, one {# turn} other {# turns}}", { $locale: locale, count }));
}

function taskCount(count: number, locale: Locale): string {
  return m(msg("{count, plural, one {# task} other {# tasks}}", { $locale: locale, count }));
}

function tokenAmount(tokens: number, locale: Locale): string {
  return m(msg("{amount} tokens", { $locale: locale, amount: formatCompact(tokens, locale) }));
}

function modelName(model: string): string {
  return formatModelDisplayName(model) ?? model;
}

function modelIcon(model: {
  readonly provider: ProviderKind | "unknown";
  readonly model: string;
}): InboxIcon | undefined {
  const provider = modelIconProvider(model.provider, model.model);
  return provider ? { kind: "provider", provider } : undefined;
}

interface StrongRun {
  readonly text: string;
  readonly icon?: InboxIcon | undefined;
  readonly tone?: InboxTone;
}

const RUN_START = "";
const RUN_END = "";
const RUN_PATTERN = /(\w+)/u;

/** Placeholder values that mark where each fact lands in a translated sentence. */
function marks<const Key extends string>(...keys: Key[]): Record<Key, string> {
  return Object.fromEntries(keys.map((key) => [key, `${RUN_START}${key}${RUN_END}`])) as Record<
    Key,
    string
  >;
}

/** Splits a translated sentence at its marks into plain text and the facts it carries. */
function sentenceParts(sentence: string, runs: Record<string, StrongRun>): DigestPart[] {
  const parts: DigestPart[] = [];
  sentence.split(RUN_PATTERN).forEach((piece, index) => {
    if (index % 2 === 0) {
      if (piece) parts.push({ kind: "text", text: piece });
      return;
    }
    const run = runs[piece];
    if (!run) return;
    parts.push({
      kind: "strong",
      text: run.text,
      ...(run.icon ? { icon: run.icon } : {}),
      ...(run.tone ? { tone: run.tone } : {}),
    });
  });
  return parts;
}

/** "17% more" / "20% fewer" against yesterday; null when there is nothing to compare. */
function changeAmount(
  today: number,
  yesterday: number | null | undefined,
): { readonly amount: string; readonly tone: InboxTone } | null {
  const change = compareWithYesterday(today, yesterday);
  if (!change || change.trend === "flat") return null;
  return {
    amount: change.label.replace(/^[+-]/, ""),
    tone: change.trend === "up" ? "good" : "bad",
  };
}

/** A model's share of every token in the window; null when there are no tokens to share. */
function tokenShare(
  recap: StatsGetRecapResult,
  model: StatsGetRecapResult["models"][number],
): number | null {
  const tokens = recapTokens(recap.totals);
  return model.tokens > 0 && tokens > 0 ? Math.round((model.tokens / tokens) * 100) : null;
}

function busiestSlot(slots: readonly InboxSlotSummary[]): InboxSlotSummary | null {
  if (slots.length < 2) return null;
  return slots.reduce((best, slot) => (slot.agentWorkMs > best.agentWorkMs ? slot : best));
}

/** Today's to-dos as a digest sentence of their own, for when there is no recap to tell. */
export function buildTaskDigest(
  tasks: InboxTaskCounts | undefined,
  locale?: string,
): DigestSentence | null {
  const parts = tasks ? taskParts(tasks, uiLocale(locale)) : null;
  return parts ? { id: "tasks", parts } : null;
}

/** Today's to-dos in one sentence; nothing when there are none to tell about. */
function taskParts(tasks: InboxTaskCounts, locale: Locale): DigestPart[] | null {
  const { open, done, overdue } = tasks;
  if (open === 0 && done === 0) return null;
  const vars = { $locale: locale, ...marks("done", "open", "left", "overdue") };
  const runs: Record<string, StrongRun> = {
    done: { text: taskCount(done, locale) },
    open: { text: taskCount(open, locale) },
    left: { text: m(msg("{count} to go", { $locale: locale, count: formatNumber(open) })) },
    overdue: {
      text: m(msg("{count} overdue", { $locale: locale, count: formatNumber(overdue) })),
      tone: "bad",
    },
  };
  if (open === 0) {
    return sentenceParts(
      done === 1
        ? m(msg("You finished your {done} for today.", vars))
        : m(msg("You finished all {done} for today.", vars)),
      runs,
    );
  }
  const sentence =
    done > 0
      ? overdue > 0
        ? m(msg("You finished {done} today, {left}, {overdue}.", vars))
        : m(msg("You finished {done} today, {left}.", vars))
      : overdue > 0
        ? m(msg("You have {open} to do today, {overdue}.", vars))
        : m(msg("You have {open} to do today.", vars));
  return sentenceParts(sentence, runs);
}

/** Where most of the day's work went and which model carried it, as one sentence. */
function workSentence(recap: StatsGetRecapResult, locale: Locale): DigestPart[] | null {
  const [topProject] = recap.projects;
  const [bestModel, nextModel] = recap.models;
  if (!topProject && !bestModel) return null;
  const runs: Record<string, StrongRun> = {};
  if (topProject) {
    runs.project = {
      text: topProject.title,
      icon: { kind: "project", projectId: topProject.projectId },
    };
  }
  if (bestModel) runs.model = { text: modelName(bestModel.model), icon: modelIcon(bestModel) };
  if (nextModel) runs.next = { text: modelName(nextModel.model), icon: modelIcon(nextModel) };
  const vars = { $locale: locale, ...marks("project", "model", "share", "next") };
  if (!bestModel) return sentenceParts(m(msg("Most of it went into {project}.", vars)), runs);
  const share = tokenShare(recap, bestModel);
  // "The rest" is only true when a second model is all that is left.
  const onlyTwo = recap.models.length === 2;
  let sentence: string;
  if (share !== null && share < 100) {
    runs.share = { text: `${share}%` };
    if (topProject) {
      sentence = !nextModel
        ? m(
            msg(
              "Most of it went into {project}, with {model} carrying {share} of the tokens.",
              vars,
            ),
          )
        : onlyTwo
          ? m(
              msg(
                "Most of it went into {project}, with {model} carrying {share} of the tokens and {next} the rest.",
                vars,
              ),
            )
          : m(
              msg(
                "Most of it went into {project}, with {model} carrying {share} of the tokens, ahead of {next}.",
                vars,
              ),
            );
    } else {
      sentence = !nextModel
        ? m(msg("{model} carrying {share} of the tokens.", vars))
        : onlyTwo
          ? m(msg("{model} carrying {share} of the tokens and {next} the rest.", vars))
          : m(msg("{model} carrying {share} of the tokens, ahead of {next}.", vars));
    }
  } else if (topProject) {
    sentence = nextModel
      ? m(msg("Most of it went into {project}, with {model} doing most of the work.", vars))
      : m(msg("Most of it went into {project}, with {model} doing the work.", vars));
  } else {
    sentence = nextModel
      ? m(msg("{model} did most of the work.", vars))
      : m(msg("{model} did all the work.", vars));
  }
  return sentenceParts(sentence, runs);
}

/**
 * The day in two or three sentences: what the user sent, where the work went and which
 * model carried it, how long the agents ran. On a day with nothing yet, yesterday instead.
 * Today's to-dos close it. Empty when there is nothing to tell.
 */
export function buildInboxDigest(input: InboxRecapInput): DigestSentence[] {
  const { recap, previousRecap, yesterdaySoFar, slots, tasks } = input;
  const locale = uiLocale(input.locale);
  const totals = recap.totals;
  const sentences: DigestSentence[] = [];
  const push = (id: DigestSentence["id"], parts: readonly DigestPart[]) => {
    sentences.push({ id, parts });
  };

  if (totals.prompts > 0) {
    const change = changeAmount(totals.prompts, yesterdaySoFar?.prompts);
    const vars = { $locale: locale, ...marks("prompts", "chats", "change") };
    push(
      "sent",
      sentenceParts(
        change
          ? m(msg("You sent {prompts} across {chats}, {change} than this time yesterday.", vars))
          : m(msg("You sent {prompts} across {chats}.", vars)),
        {
          prompts: { text: prompts(totals.prompts, locale) },
          chats: { text: chats(totals.chats, locale) },
          ...(change
            ? {
                change: {
                  text:
                    change.tone === "good"
                      ? m(msg("{amount} more", { $locale: locale, amount: change.amount }))
                      : m(msg("{amount} fewer", { $locale: locale, amount: change.amount })),
                  tone: change.tone,
                },
              }
            : {}),
        },
      ),
    );
  } else if (totals.turns > 0) {
    push(
      "sent",
      sentenceParts(
        m(
          msg("Your automations and agents ran {turns} so far today.", {
            $locale: locale,
            ...marks("turns"),
          }),
        ),
        { turns: { text: turns(totals.turns, locale) } },
      ),
    );
  }

  const work = workSentence(recap, locale);
  if (work) push("work", work);

  if (totals.agentWorkMs >= 1_000) {
    const busiest = busiestSlot(slots);
    const vars = {
      $locale: locale,
      ...marks("duration", "failed"),
      slot: busiest?.id ?? "",
    };
    const failed = totals.failedTurns > 0;
    const sentence = busiest
      ? failed
        ? m(
            msg(
              "Your agents ran for {duration}, mostly in the {slot, select, morning {morning} afternoon {afternoon} other {evening}}, and {failed}.",
              vars,
            ),
          )
        : m(
            msg(
              "Your agents ran for {duration}, mostly in the {slot, select, morning {morning} afternoon {afternoon} other {evening}}.",
              vars,
            ),
          )
      : failed
        ? m(msg("Your agents ran for {duration}, and {failed}.", vars))
        : m(msg("Your agents ran for {duration}.", vars));
    push(
      "agents",
      sentenceParts(sentence, {
        duration: { text: formatClockDuration(totals.agentWorkMs, locale) },
        failed: {
          text: m(
            msg("{count, plural, one {# turn failed} other {# turns failed}}", {
              $locale: locale,
              count: totals.failedTurns,
            }),
          ),
          tone: "bad",
        },
      }),
    );
  }

  if (sentences.length === 0 && previousRecap) {
    const previous = previousRecap.totals;
    const previousTokens = recapTokens(previous);
    if (previous.prompts > 0 || previousTokens > 0) {
      const [previousBest] = previousRecap.models;
      const vars = { $locale: locale, ...marks("prompts", "tokens", "model") };
      const sentence =
        previous.prompts > 0
          ? previousBest
            ? m(
                msg(
                  "Nothing ran yet today. Yesterday you sent {prompts} and used {tokens}, mostly with {model}.",
                  vars,
                ),
              )
            : m(msg("Nothing ran yet today. Yesterday you sent {prompts} and used {tokens}.", vars))
          : previousBest
            ? m(
                msg(
                  "Nothing ran yet today. Yesterday your agents used {tokens}, mostly with {model}.",
                  vars,
                ),
              )
            : m(msg("Nothing ran yet today. Yesterday your agents used {tokens}.", vars));
      push(
        "yesterday",
        sentenceParts(sentence, {
          prompts: { text: prompts(previous.prompts, locale) },
          tokens: { text: tokenAmount(previousTokens, locale) },
          ...(previousBest
            ? { model: { text: modelName(previousBest.model), icon: modelIcon(previousBest) } }
            : {}),
        }),
      );
    }
  }

  const tasksToday = buildTaskDigest(tasks, locale);
  if (tasksToday) sentences.push(tasksToday);

  return sentences;
}

/** The compact tiles under the digest, in reading order. Details stay one short line. */
export function buildInboxTiles(
  input: InboxRecapInput & { readonly quota: readonly InboxQuotaSummary[] },
): InboxTile[] {
  const { recap, previousRecap, yesterdaySoFar, slots } = input;
  const locale = uiLocale(input.locale);
  const totals = recap.totals;
  const tokens = recapTokens(totals);
  const tiles: InboxTile[] = [];

  const [bestModel] = recap.models;
  if (bestModel) {
    const share = tokenShare(recap, bestModel);
    const icon = modelIcon(bestModel);
    const count = bestModel.turns;
    tiles.push({
      id: "model",
      lead: m(msg("Your best model was", { $locale: locale })),
      value: modelName(bestModel.model),
      detail:
        share !== null
          ? m(
              msg("{share}% of tokens, {count, plural, one {# turn} other {# turns}}", {
                $locale: locale,
                share,
                count,
              }),
            )
          : bestModel.provider === "unknown"
            ? turns(count, locale)
            : m(
                msg("{count, plural, one {# turn} other {# turns}} through {provider}", {
                  $locale: locale,
                  count,
                  provider: PROVIDER_DISPLAY_NAMES[bestModel.provider],
                }),
              ),
      ...(icon ? { icon } : {}),
    });
  }

  const [topProject, nextProject] = recap.projects;
  if (topProject) {
    tiles.push({
      id: "project",
      lead: m(msg("You worked most on", { $locale: locale })),
      value: topProject.title,
      detail: nextProject
        ? m(
            msg("{count, plural, one {# prompt} other {# prompts}}, then {project}", {
              $locale: locale,
              count: topProject.prompts,
              project: nextProject.title,
            }),
          )
        : m(
            msg("{count, plural, one {# prompt} other {# prompts}}, {amount} tokens", {
              $locale: locale,
              count: topProject.prompts,
              amount: formatCompact(topProject.tokens, locale),
            }),
          ),
      icon: { kind: "project", projectId: topProject.projectId },
    });
  }

  if (tokens > 0) {
    const change = changeAmount(tokens, yesterdaySoFar?.tokens);
    tiles.push({
      id: "tokens",
      lead: m(msg("You used", { $locale: locale })),
      value: tokenAmount(tokens, locale),
      detail: !change
        ? m(msg("Cache reads included", { $locale: locale }))
        : change.tone === "good"
          ? m(
              msg("{amount} more than this time yesterday", {
                $locale: locale,
                amount: change.amount,
              }),
            )
          : m(
              msg("{amount} less than this time yesterday", {
                $locale: locale,
                amount: change.amount,
              }),
            ),
      ...(change?.tone === "good" ? { detailTone: "good" as const } : {}),
    });
  }

  if (totals.agentWorkMs >= 1_000) {
    const busiest = busiestSlot(slots);
    const failed = totals.failedTurns > 0;
    const vars = {
      $locale: locale,
      slot: busiest?.id ?? "",
      count: formatNumber(totals.failedTurns),
    };
    tiles.push({
      id: "agents",
      lead: m(msg("Your agents worked for", { $locale: locale })),
      value: formatClockDuration(totals.agentWorkMs, locale),
      detail: busiest
        ? failed
          ? m(
              msg(
                "Mostly {slot, select, morning {morning} afternoon {afternoon} other {evening}}, {count} failed",
                vars,
              ),
            )
          : m(
              msg(
                "Mostly {slot, select, morning {morning} afternoon {afternoon} other {evening}}",
                vars,
              ),
            )
        : failed
          ? m(msg("{count} failed", vars))
          : m(msg("Nothing failed", { $locale: locale })),
      ...(failed ? { detailTone: "bad" as const } : {}),
    });
  }

  if (previousRecap) {
    const previous = previousRecap.totals;
    const previousTokens = recapTokens(previous);
    const [previousBest] = previousRecap.models;
    if (previousTokens > 0 || previous.prompts > 0) {
      const icon = previousBest ? modelIcon(previousBest) : undefined;
      const mostly = previousBest ? modelName(previousBest.model) : null;
      const vars = { $locale: locale, mostly: mostly ?? "" };
      const detail =
        previous.prompts > 0
          ? mostly
            ? m(
                msg("{count, plural, one {# prompt} other {# prompts}}, mostly {mostly}", {
                  ...vars,
                  count: previous.prompts,
                }),
              )
            : prompts(previous.prompts, locale)
          : previous.turns > 0
            ? mostly
              ? m(
                  msg("{count, plural, one {# turn} other {# turns}}, mostly {mostly}", {
                    ...vars,
                    count: previous.turns,
                  }),
                )
              : turns(previous.turns, locale)
            : mostly
              ? m(msg("Mostly {mostly}", vars))
              : m(msg("Cache reads included", vars));
      tiles.push({
        id: "yesterday",
        lead: m(msg("Yesterday you used", { $locale: locale })),
        value: tokenAmount(previousTokens, locale),
        detail,
        ...(icon ? { icon } : {}),
      });
    }
  }

  const [tightest] = input.quota.toSorted(
    (left, right) => left.remainingPercent - right.remainingPercent,
  );
  if (tightest) {
    tiles.push({
      id: "quota",
      lead: m(
        msg("Left on {name}, {window}", {
          $locale: locale,
          name: tightest.name,
          window: tightest.window.toLowerCase(),
        }),
      ),
      value: `${Math.round(tightest.remainingPercent)}%`,
      detail: tightest.resetText ?? m(msg("Your tightest limit", { $locale: locale })),
      icon: { kind: "provider", provider: tightest.provider },
      track: tightest.track,
    });
  }

  return tiles;
}
