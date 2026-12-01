// FILE: ProvidersStep.tsx
// Purpose: Provider grid for the welcome tour: one card per agent with an enable/disable
//          checkbox bound to the server-backed `disabledProviders` setting, and the agent's
//          state word and one button from the same source as 设置 › 模型与智能体
//          (`resolveCliAgentState` + `CliAgentAction`), so both say the same thing: an agent a
//          working Moss lane serves reads 已连接. The last step lists the same lines for agents
//          that still need something. Nothing here opens a terminal or shows a command.
// Layer: Web UI component

import type { ProviderKind, ServerProviderStatus } from "@moss/contracts";
import { VISIBLE_PROVIDER_DESCRIPTORS } from "../../betaFeatures";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { getCustomBinaryPathForProvider, useAppSettings } from "~/appSettings";
import { ProviderIcon } from "~/components/ProviderIcon";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { StatusDot } from "~/components/ui/status-chip";
import { toastManager } from "~/components/ui/toast";
import { CliAgentAction } from "~/components/settings/providers/CliAgentAction";
import { useCliAgentStates } from "~/components/settings/providers/useCliAgentStates";
import {
  CLI_AGENT_TONE_DOT_CLASS,
  type CliAgentState,
} from "~/components/settings/providers/cliAgentState";
import { RefreshCwIcon } from "~/lib/icons";
import { normalizeProviderStatusForLocalConfig } from "~/lib/providerAvailability";
import { serverConfigQueryOptions } from "~/lib/serverReactQuery";
import { cn } from "~/lib/utils";
import { useTranslation } from "~/localization";
import {
  isProviderKind,
  isLocalProviderInstalled,
  prioritizeInstalledProviders,
} from "~/providerOrdering";
import { ONBOARDING_TILE_CLASS_NAME } from "../layout";
import type { ProviderSetupState } from "../logic";
import { ensureNativeApi } from "~/nativeApi";
import type { ProviderDetection } from "../useProviderDetection";

const EMPTY_STATUSES: readonly ServerProviderStatus[] = [];

/**
 * Raw detection statuses with custom-binary overrides applied but *without* folding the
 * disabled flag in: this step must keep showing "installed" for a provider the user just
 * unchecked, otherwise the card appears to lose its CLI.
 */
function useDetectedProviderStatuses(): readonly ServerProviderStatus[] {
  const { settings } = useAppSettings();
  const serverConfigQuery = useQuery(serverConfigQueryOptions());
  const providers = serverConfigQuery.data?.providers ?? EMPTY_STATUSES;
  return useMemo(
    () =>
      providers.flatMap((status) => {
        const provider = status.driver ?? status.provider;
        if (!isProviderKind(provider) || (status.instanceId ?? status.provider) !== provider) {
          return [];
        }
        const normalized = normalizeProviderStatusForLocalConfig({
          provider,
          status,
          customBinaryPath: getCustomBinaryPathForProvider(settings, provider),
        });
        return normalized ? [normalized] : [];
      }),
    [providers, settings],
  );
}

/**
 * Optimistic disabled-provider selection. `disabledProviders` is server-owned and is not
 * applied to local settings until the round-trip completes, so deriving each write from
 * `settings.disabledProviders` would let a second toggle rebuild the list without the
 * first change. Every write instead comes from this draft, and the draft only resyncs
 * from the server once no write is in flight (e.g. after a failed request is rolled back).
 */
function useDisabledProvidersDraft(): {
  readonly disabled: ReadonlySet<ProviderKind>;
  readonly setProviderDisabled: (provider: ProviderKind, disabled: boolean) => void;
} {
  const { settings, updateSettingsAndWait } = useAppSettings();
  const [draft, setDraft] = useState<ReadonlySet<ProviderKind>>(
    () => new Set(settings.disabledProviders),
  );
  const draftRef = useRef(draft);
  // State, not a ref: a rejected write refetches settings *before* the count drops, so the
  // resync must run again once the final write settles or the draft would stay rolled
  // forward on the rejected value.
  const [pendingWrites, setPendingWrites] = useState(0);
  const serverDisabledProviders = settings.disabledProviders;

  useEffect(() => {
    if (pendingWrites > 0) return;
    const next = new Set(serverDisabledProviders);
    draftRef.current = next;
    setDraft(next);
  }, [pendingWrites, serverDisabledProviders]);

  const setProviderDisabled = (provider: ProviderKind, disabled: boolean) => {
    const next = new Set(draftRef.current);
    if (disabled) {
      next.add(provider);
    } else {
      next.delete(provider);
    }
    draftRef.current = next;
    setDraft(next);
    setPendingWrites((count) => count + 1);
    void updateSettingsAndWait({ disabledProviders: [...next] }).finally(() => {
      setPendingWrites((count) => count - 1);
    });
  };

  return { disabled: draft, setProviderDisabled };
}

export interface OnboardingAgentRow {
  readonly descriptor: (typeof VISIBLE_PROVIDER_DESCRIPTORS)[number];
  readonly provider: ProviderKind;
  readonly status: ServerProviderStatus | null;
  /** The same answer the settings page gives for this agent. */
  readonly agent: CliAgentState;
  /** The agent's answer as the tour counts it (ready, owed, off). */
  readonly state: ProviderSetupState;
}

function setupStateOf(agent: CliAgentState): ProviderSetupState {
  if (agent.tone === "off") return "disabled";
  if (agent.tone === "ready") return "connected";
  if (agent.tone === "pending") return "detecting";
  if (agent.readiness?.state === "notInstalled") return "not-installed";
  if (agent.readiness?.state === "needsLogin") return "needs-sign-in";
  return "unavailable";
}

/**
 * An agent's icon, name, state word and the one button the state needs, drawn by the same
 * parts as its row in Settings. `labelFor` ties the name and the state to the card's checkbox.
 */
export function OnboardingAgentLine(props: {
  readonly row: OnboardingAgentRow;
  readonly labelFor?: string;
}) {
  const { t } = useTranslation();
  const { descriptor, provider, status, agent } = props.row;
  const text = (
    <>
      <span className="truncate text-ui-lg font-medium text-foreground">
        {descriptor.displayName}
      </span>
      <span className="flex h-lh min-w-0 items-center gap-1.5 whitespace-nowrap text-ui-sm text-muted-foreground">
        <StatusDot aria-hidden className={CLI_AGENT_TONE_DOT_CLASS[agent.tone]} />
        <span className="truncate">
          {t(agent.labelKey ?? "settings.providers.activity.disabled")}
        </span>
      </span>
    </>
  );
  return (
    <>
      <ProviderIcon provider={provider} className="size-ui-icon shrink-0" />
      {props.labelFor ? (
        <label
          htmlFor={props.labelFor}
          className="flex min-w-0 flex-1 cursor-interaction flex-col gap-0.5"
        >
          {text}
        </label>
      ) : (
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">{text}</span>
      )}
      {agent.action ? (
        <span className="shrink-0">
          <CliAgentAction
            provider={provider}
            title={descriptor.displayName}
            setupDocsHref={descriptor.setupDocsHref}
            state={agent}
            providerStatus={status ?? undefined}
            onOpenGuide={() =>
              void ensureNativeApi()
                .shell.openExternal(descriptor.setupDocsHref)
                .catch(() =>
                  toastManager.add({
                    type: "error",
                    title: t("settings.providers.setupGuideFailed"),
                  }),
                )
            }
          />
        </span>
      ) : null}
    </>
  );
}

/**
 * Every listed agent with the settings page's answer for it, in the listed order. `disabled`
 * holds the agents switched off (the agents step passes its optimistic draft). Which agents
 * Moss serves comes from the same hook as Settings.
 */
export function useOnboardingAgentRows(input: {
  readonly disabled: ReadonlySet<ProviderKind>;
}): readonly OnboardingAgentRow[] {
  const { statusByProvider, stateOf } = useCliAgentStates();
  return VISIBLE_PROVIDER_DESCRIPTORS.flatMap((descriptor) => {
    if (!isProviderKind(descriptor.kind)) return [];
    const status = statusByProvider.get(descriptor.kind) ?? null;
    const agent = stateOf(descriptor.kind, !input.disabled.has(descriptor.kind));
    return [{ descriptor, provider: descriptor.kind, status, agent, state: setupStateOf(agent) }];
  });
}

export function ProvidersStep(props: { readonly detection: ProviderDetection }) {
  const { t, format } = useTranslation();
  const { detection } = props;
  const statuses = useDetectedProviderStatuses();
  const { disabled: disabledSet, setProviderDisabled } = useDisabledProvidersDraft();
  const allRows = useOnboardingAgentRows({ disabled: disabledSet });
  // Retain installation knowledge when disabling stops that agent's health checks.
  const installedRef = useRef(new Set<ProviderKind>());
  for (const status of statuses) {
    const provider = status.driver ?? status.provider;
    if (isLocalProviderInstalled(status) && isProviderKind(provider)) {
      installedRef.current.add(provider);
    }
  }

  // Probe once on entry so a CLI installed while the intro was open shows up.
  const refreshedOnEntryRef = useRef(false);
  useEffect(() => {
    if (refreshedOnEntryRef.current) return;
    refreshedOnEntryRef.current = true;
    void detection.detect({ silent: true });
  }, [detection]);

  const rowByKind = new Map(allRows.map((row) => [row.provider, row]));
  const rows = prioritizeInstalledProviders(
    allRows.map((row) => row.provider),
    installedRef.current,
  ).flatMap((provider) => {
    const row = rowByKind.get(provider);
    return row ? [row] : [];
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="onboarding-scroll-fade grid min-h-0 grid-cols-1 content-start gap-2 overflow-y-auto pr-1 pb-1 min-[480px]:grid-cols-2 sm:grid-cols-3">
        {rows.map((row) => {
          const { descriptor, state } = row;
          const enabled = state !== "disabled";
          const checkboxId = `onboarding-provider-${descriptor.kind}`;
          return (
            <div
              key={descriptor.kind}
              data-onboarding-agent={descriptor.kind}
              data-onboarding-agent-state={state}
              className={cn(
                "flex min-h-[calc(3.5rem*var(--app-ui-scale,1))] items-center gap-ui-gap-sm px-ui-pad-md py-1",
                ONBOARDING_TILE_CLASS_NAME,
                enabled && "border-primary/60 bg-primary/5",
              )}
            >
              <OnboardingAgentLine row={row} labelFor={checkboxId} />
              <Checkbox
                id={checkboxId}
                render={<button type="button" />}
                nativeButton
                checked={enabled}
                className="cursor-interaction border-foreground/50 dark:not-data-checked:bg-background"
                aria-label={format(
                  enabled
                    ? "settings.providers.activity.disableAria"
                    : "settings.providers.activity.enableAria",
                  { provider: descriptor.displayName },
                )}
                onCheckedChange={(checked) =>
                  setProviderDisabled(descriptor.kind, checked !== true)
                }
              />
            </div>
          );
        })}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-ui-gap-sm text-ui text-muted-foreground">
        {/* No count line: each row shows its own state (walk D-7, WALK-7). A check still running
            or failed is said, because it changes what the rows mean. */}
        <span aria-live="polite">
          {detection.detecting
            ? t("onboarding.providers.detecting")
            : detection.failed
              ? t("onboarding.providers.failed")
              : null}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={detection.detecting}
          onClick={() => void detection.detect()}
        >
          <RefreshCwIcon className={cn(detection.detecting && "animate-spin")} aria-hidden />
          {t("onboarding.providers.redetect")}
        </Button>
      </div>
    </div>
  );
}
