import {
  ProjectId,
  type ExternalMcpCapability,
  type ExternalMcpCreateIntegrationResult,
} from "@moss/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { Button } from "~/components/ui/button";
import { DisclosureChevron } from "~/components/ui/DisclosureChevron";
import { DisclosureRegion } from "~/components/ui/DisclosureRegion";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { toastManager } from "~/components/ui/toast";
import { copyTextToClipboard } from "~/hooks/useCopyToClipboard";
import { cn, getNavigatorPlatform } from "~/lib/utils";
import { ensureNativeApi } from "~/nativeApi";
import {
  buildExternalMcpClientConfiguration,
  buildExternalMcpExamplePrompt,
  buildExternalMcpSetupPrompt,
  defaultExternalMcpConnectionName,
  describeExternalMcpPermissions,
  describeExternalMcpProjects,
  externalMcpSetupAction,
} from "./externalMcpSetup";
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsListRow,
  SettingsRow,
  SettingsSection,
  SettingsSectionShell,
} from "./SettingsPanelPrimitives";
import { useTranslation } from "~/localization";
import { useGT, T, Var, msg } from "gt-react";
import { m } from "~/i18n/catalog";

const INTEGRATIONS_QUERY_KEY = ["server", "externalMcpIntegrations"] as const;
const PROJECTS_QUERY_KEY = ["orchestration", "externalMcpProjects"] as const;
const CORE_CAPABILITIES: ReadonlyArray<ExternalMcpCapability> = [
  "projects:read",
  "tasks:create",
  "tasks:wait",
  "tasks:read",
];

function dateMillis(value: string): number {
  return Date.parse(value);
}

function formatDate(value: string | null): string {
  if (!value) return m(msg("Never"));
  const milliseconds = dateMillis(value);
  return Number.isNaN(milliseconds) ? String(value) : new Date(milliseconds).toLocaleString();
}

function copyWithToast(value: string, title: string): void {
  void copyTextToClipboard(value).then(
    () => toastManager.add({ type: "success", title }),
    () => toastManager.add({ type: "error", title: m(msg("Could not copy")) }),
  );
}

export function ExternalMcpSettingsPanel(props: { active: boolean }) {
  const gt = useGT();

  const queryClient = useQueryClient();
  const { locale } = useTranslation();
  const defaultName = defaultExternalMcpConnectionName(locale);
  const [name, setName] = useState<string>(() => defaultName);
  const [allProjects, setAllProjects] = useState(true);
  const [selectedProjects, setSelectedProjects] = useState<ReadonlySet<string>>(new Set());
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [allowProjectRead, setAllowProjectRead] = useState(false);
  const [allowLocal, setAllowLocal] = useState(false);
  const [allowFullAccess, setAllowFullAccess] = useState(false);
  const [allowComputerControl, setAllowComputerControl] = useState(false);
  const [setup, setSetup] = useState<ExternalMcpCreateIntegrationResult | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!props.active) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [props.active]);

  const integrationsQuery = useQuery({
    queryKey: INTEGRATIONS_QUERY_KEY,
    queryFn: () => ensureNativeApi().server.listExternalMcpIntegrations(),
    enabled: props.active,
    staleTime: 5_000,
    refetchInterval: setup ? 2_000 : false,
  });
  const projectsQuery = useQuery({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: () => ensureNativeApi().orchestration.getShellSnapshot(),
    enabled: props.active,
    staleTime: 5_000,
  });
  const capabilities = useMemo(() => {
    const next = [...CORE_CAPABILITIES];
    if (allowProjectRead) next.push("tasks:read-project");
    if (allowLocal) next.push("runtime:local");
    if (allowFullAccess) next.push("runtime:full-access");
    if (allowComputerControl) next.push("computer:control");
    return next;
  }, [allowComputerControl, allowFullAccess, allowLocal, allowProjectRead]);

  const createMutation = useMutation({
    mutationFn: () =>
      ensureNativeApi().server.createExternalMcpIntegration({
        name: name.trim(),
        projectScope: allProjects ? "all" : "selected",
        ...(allProjects
          ? {}
          : {
              projectIds: [...selectedProjects].map((projectId) => ProjectId.makeUnsafe(projectId)),
            }),
        capabilities,
        expiresInDays: 30,
      }),
    onSuccess: (result) => {
      setManualOpen(false);
      setSetup(result);
      void queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEY });
      toastManager.add({
        type: "success",
        title: gt("Connection ready"),
        description: gt("Give your agent the setup prompt before the one-time code expires."),
      });
    },
    onError: () => toastManager.add({ type: "error", title: gt("Could not create connection") }),
  });

  const revokeMutation = useMutation({
    mutationFn: (integrationId: string) =>
      ensureNativeApi().server.revokeExternalMcpIntegration({ integrationId }),
    onSuccess: (_result, integrationId) => {
      setManualOpen(false);
      setSetup((current) =>
        current?.integration.integrationId === integrationId ? null : current,
      );
      void queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEY });
      toastManager.add({
        type: "success",
        title: gt("Connection revoked"),
        description: gt("Its credential stops working immediately."),
      });
    },
    onError: () => toastManager.add({ type: "error", title: gt("Could not revoke connection") }),
  });

  const refreshPairingMutation = useMutation({
    mutationFn: (integrationId: string) =>
      ensureNativeApi().server.refreshExternalMcpPairing({ integrationId }),
    onSuccess: (result) => {
      setSetup(result);
      void queryClient.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEY });
      toastManager.add({
        type: "success",
        title: gt("New pairing code ready"),
        description: gt("Copy the refreshed setup prompt. The new one-time code lasts 10 minutes."),
      });
    },
    onError: () => toastManager.add({ type: "error", title: gt("Could not resume pairing") }),
  });

  const continuePairedSetup = (integration: NonNullable<typeof integrationsQuery.data>[number]) => {
    setManualOpen(false);
    setSetup({
      integration,
      pairingCode: "already-paired",
      pairingExpiresAt: integration.createdAt,
      setupCommand: "Pairing already completed",
      stdio: integration.stdio,
    });
  };

  const closeSetup = () => {
    setManualOpen(false);
    setSetup(null);
  };

  const setupIntegration = setup
    ? (integrationsQuery.data?.find(
        (integration) => integration.integrationId === setup.integration.integrationId,
      ) ?? setup.integration)
    : null;

  if (!props.active) return null;

  // Only real projects: the snapshot also holds chat containers (Home, standalone chats),
  // studios and groups, whose titles are chat names rather than projects.
  const projects = (projectsQuery.data?.projects ?? []).filter(
    (project) => project.kind === "project",
  );
  const canCreate =
    name.trim().length > 0 &&
    (allProjects || selectedProjects.size > 0) &&
    !createMutation.isPending;
  const paired = setupIntegration?.pairedAt != null;
  const connected = paired && setupIntegration?.lastUsedAt != null;
  const revoked = setupIntegration?.revokedAt != null;
  const integrationExpired = setupIntegration
    ? dateMillis(setupIntegration.expiresAt) <= nowMs
    : false;
  const pairingExpired = setup ? dateMillis(setup.pairingExpiresAt) <= nowMs : false;
  const setupUnavailable = revoked || integrationExpired || (!paired && pairingExpired);
  const setupAction = externalMcpSetupAction({
    revoked,
    integrationExpired,
    paired,
    pairingExpired,
  });
  const setupStatus = revoked
    ? m(msg("Revoked"))
    : integrationExpired
      ? m(msg("Expired"))
      : connected
        ? m(msg("Connected"))
        : paired
          ? m(msg("Paired — waiting for first use"))
          : pairingExpired
            ? m(msg("Pairing code expired"))
            : m(msg("Waiting for pairing"));
  const platform = getNavigatorPlatform();
  const setupPrompt = setup
    ? buildExternalMcpSetupPrompt({
        setupCommand: paired ? null : setup.setupCommand,
        stdio: setup.stdio,
        platform,
      })
    : null;
  const manualConfiguration = setup
    ? buildExternalMcpClientConfiguration("other", setup.stdio, platform)
    : null;
  const examplePrompt = setup
    ? buildExternalMcpExamplePrompt(
        setup.integration.projectScope === "all"
          ? null
          : (setup.integration.allowedProjects[0]?.title ?? null),
      )
    : null;

  return (
    <div className="space-y-6">
      {!setup ? (
        <SettingsSection title={gt("Let another agent use Moss")}>
          <SettingsRow
            title={gt("Name")}
            control={
              <Input
                className="w-full sm:w-64"
                value={name}
                maxLength={120}
                placeholder={defaultName}
                onChange={(event) => setName(event.target.value)}
              />
            }
          />
          <SettingsRow
            title={gt("Access all of Moss")}
            control={<Switch checked={allProjects} onCheckedChange={setAllProjects} />}
          >
            <DisclosureRegion open={!allProjects} contentClassName="mt-3">
              <div className="grid gap-2 sm:grid-cols-2">
                {projects.map((project) => {
                  const checked = selectedProjects.has(project.id);
                  return (
                    <label
                      key={project.id}
                      className={cn(
                        "flex cursor-interaction items-center justify-between gap-3 rounded-control border px-3 py-2 text-ui leading-snug transition-colors",
                        checked ? "border-foreground/30 bg-muted/70" : "border-border/70",
                      )}
                    >
                      <span className="min-w-0 truncate">{project.title}</span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedProjects((current) => {
                            const next = new Set(current);
                            if (checked) next.delete(project.id);
                            else next.add(project.id);
                            return next;
                          })
                        }
                      />
                    </label>
                  );
                })}
                {projects.length === 0 ? (
                  <span className="text-ui leading-snug text-muted-foreground">
                    <T>No projects are available.</T>
                  </span>
                ) : null}
              </div>
            </DisclosureRegion>
          </SettingsRow>
          <SettingsRow
            title={gt("Advanced permissions")}
            control={
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((current) => !current)}
              >
                <T>Review</T>
                <DisclosureChevron open={advancedOpen} className="ml-1 size-4" />
              </Button>
            }
          >
            <DisclosureRegion
              open={advancedOpen}
              contentClassName="mt-3 space-y-4 border-t border-border/70 pt-3"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-ui leading-snug font-medium">
                    <T>Read other project tasks</T>
                  </div>
                  <div className="mt-0.5 text-ui-sm leading-relaxed text-muted-foreground">
                    <T>Without this permission, the agent can read only tasks it creates.</T>
                  </div>
                </div>
                <Switch checked={allowProjectRead} onCheckedChange={setAllowProjectRead} />
              </div>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-ui leading-snug font-medium">
                    <T>Use the shared local checkout</T>
                  </div>
                  <div className="mt-0.5 text-ui-sm leading-relaxed text-muted-foreground">
                    <T>
                      High impact. Tasks may modify the checkout you are actively using instead of
                      an isolated worktree.
                    </T>
                  </div>
                </div>
                <Switch checked={allowLocal} onCheckedChange={setAllowLocal} />
              </div>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-ui leading-snug font-medium">
                    <T>Run without approval prompts</T>
                  </div>
                  <div className="mt-0.5 text-ui-sm leading-relaxed text-muted-foreground">
                    <T>
                      High impact. The external agent may start full-access execution without asking
                      you to approve tool actions.
                    </T>
                  </div>
                </div>
                <Switch checked={allowFullAccess} onCheckedChange={setAllowFullAccess} />
              </div>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-ui-sm font-medium">
                    <T>Computer control</T>
                  </div>
                  <div className="mt-0.5 text-ui-xs leading-relaxed text-muted-foreground">
                    <T>
                      High impact. Tasks may drive this computer&apos;s screen — observe, click,
                      type, menus, clipboard. Every computer action still asks for your approval.
                    </T>
                  </div>
                </div>
                <Switch checked={allowComputerControl} onCheckedChange={setAllowComputerControl} />
              </div>
            </DisclosureRegion>
          </SettingsRow>
          <SettingsRow
            title={gt("Create connection")}
            description={gt("Lasts 30 days. You can revoke it any time.")}
            control={
              <Button size="sm" disabled={!canCreate} onClick={() => createMutation.mutate()}>
                {createMutation.isPending ? gt("Creating...") : gt("Create connection")}
              </Button>
            }
          />
        </SettingsSection>
      ) : null}

      {setup && setupIntegration && setupPrompt && manualConfiguration && examplePrompt ? (
        <SettingsSection title={gt("Connect {name}", { name: setupIntegration.name })}>
          <SettingsRow
            title={
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 rounded-full",
                    setupUnavailable
                      ? "bg-destructive"
                      : connected
                        ? "bg-green-500"
                        : "bg-amber-500",
                  )}
                />
                {setupStatus}
              </span>
            }
            description={
              revoked
                ? gt("This connection has been revoked and can no longer access Moss.")
                : integrationExpired
                  ? gt("This connection has expired and can no longer access Moss.")
                  : connected
                    ? gt("Moss received a request from this agent. Setup is complete.")
                    : paired
                      ? gt(
                          "The private credential is stored locally. If the agent has not registered Moss yet, give it the setup prompt below.",
                        )
                      : pairingExpired
                        ? gt(
                            "The one-time pairing code was not used in time. Resume pairing to issue a fresh code without replacing this connection.",
                          )
                        : gt(
                            "Paste the setup prompt into your agent. This page updates automatically when pairing succeeds.",
                          )
            }
            status={
              connected
                ? `Last connected ${formatDate(setupIntegration.lastUsedAt)}.`
                : `Connection expires ${formatDate(setupIntegration.expiresAt)}.`
            }
            control={
              setupAction === "revoke" ? (
                <Button
                  size="xs"
                  variant="destructive-outline"
                  disabled={revokeMutation.isPending}
                  onClick={() => revokeMutation.mutate(setupIntegration.integrationId)}
                >
                  <T>Revoke and start over</T>
                </Button>
              ) : setupAction === "resume-pairing" ? (
                <div className="flex items-center gap-2">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={refreshPairingMutation.isPending}
                    onClick={() => refreshPairingMutation.mutate(setupIntegration.integrationId)}
                  >
                    {refreshPairingMutation.isPending ? gt("Resuming...") : gt("Resume pairing")}
                  </Button>
                  <Button size="xs" variant="ghost" onClick={closeSetup}>
                    <T>Back</T>
                  </Button>
                </div>
              ) : setupAction === "done" ? (
                <Button size="xs" variant="ghost" onClick={closeSetup}>
                  <T>Done</T>
                </Button>
              ) : null
            }
          />
          <SettingsRow
            title={gt("1. Give your agent this prompt")}
            description={gt("Paste it into the agent you want to connect.")}
            status={
              paired
                ? "Paired. The prompt now covers only registration and verification."
                : `Pairing code expires ${formatDate(setup.pairingExpiresAt)}.`
            }
            control={
              <Button
                size="xs"
                variant="outline"
                disabled={setupUnavailable}
                onClick={() => copyWithToast(setupPrompt, "Setup prompt copied")}
              >
                <T>Copy setup prompt</T>
              </Button>
            }
          >
            <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-card border border-border/70 bg-muted/30 p-3 text-ui-sm leading-relaxed">
              {setupPrompt}
            </pre>
          </SettingsRow>
          <SettingsRow
            title={gt("Set up by hand instead")}
            description={gt("For apps like Claude Desktop.")}
            control={
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={manualOpen}
                onClick={() => setManualOpen((current) => !current)}
              >
                <T>Show</T>
                <DisclosureChevron open={manualOpen} className="ml-1 size-4" />
              </Button>
            }
          >
            <DisclosureRegion
              open={manualOpen}
              contentClassName="mt-3 space-y-3 border-t border-border/70 pt-3"
            >
              {!paired ? (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <span className="text-ui leading-snug font-medium">
                      <T>Pairing command (run in Terminal)</T>
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={setupUnavailable}
                      onClick={() => copyWithToast(setup.setupCommand, "Pairing command copied")}
                    >
                      <T>Copy</T>
                    </Button>
                  </div>
                  <pre className="overflow-x-auto rounded-card border border-border/70 bg-muted/30 p-3 text-ui-sm leading-relaxed">
                    {setup.setupCommand}
                  </pre>
                </div>
              ) : null}
              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <span className="text-ui leading-snug font-medium">
                    <T>MCP configuration (JSON)</T>
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={revoked || integrationExpired}
                    onClick={() => copyWithToast(manualConfiguration.value, "Configuration copied")}
                  >
                    <T>Copy</T>
                  </Button>
                </div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-card border border-border/70 bg-muted/30 p-3 text-ui-sm leading-relaxed">
                  {manualConfiguration.value}
                </pre>
              </div>
            </DisclosureRegion>
          </SettingsRow>
          <SettingsRow
            title={gt("2. Try it")}
            description={gt("Send this in a new chat in that agent.")}
            status={
              connected
                ? "Connection verified by Moss."
                : "Moss will show Connected after the agent makes its first request."
            }
            control={
              <Button
                size="xs"
                variant="outline"
                disabled={!paired || revoked || integrationExpired}
                onClick={() => copyWithToast(examplePrompt, "Example prompt copied")}
              >
                <T>Copy example prompt</T>
              </Button>
            }
          >
            {paired ? (
              <div className="mt-3 rounded-card border border-border/70 bg-muted/30 p-3 text-ui leading-relaxed text-muted-foreground">
                {examplePrompt}
              </div>
            ) : null}
          </SettingsRow>
        </SettingsSection>
      ) : null}

      <SettingsSectionShell title={gt("Connected agents")}>
        {integrationsQuery.isLoading ? (
          <SettingsEmptyState>
            <T>Loading connections...</T>
          </SettingsEmptyState>
        ) : integrationsQuery.data?.length ? (
          <SettingsCard>
            {integrationsQuery.data.map((integration) => {
              const active =
                integration.revokedAt === null && dateMillis(integration.expiresAt) > nowMs;
              const status = active
                ? integration.lastUsedAt
                  ? m(msg("Connected"))
                  : integration.pairedAt
                    ? m(msg("Paired — not used yet"))
                    : m(msg("Waiting for pairing"))
                : integration.revokedAt
                  ? m(msg("Revoked"))
                  : m(msg("Expired"));
              return (
                <SettingsListRow
                  key={integration.integrationId}
                  align="start"
                  title={integration.name}
                  description={
                    <div className="space-y-1">
                      <div>{status}</div>
                      <div>
                        <T>Projects:</T> {describeExternalMcpProjects(integration)}
                      </div>
                      <div>
                        <T>Permissions:</T>{" "}
                        {describeExternalMcpPermissions(integration.capabilities)}
                      </div>
                      <div>
                        <T>
                          Created <Var>{formatDate(integration.createdAt)}</Var> · Last used
                        </T>{" "}
                        {formatDate(integration.lastUsedAt)} <T>· Expires</T>{" "}
                        {formatDate(integration.expiresAt)}
                      </div>
                    </div>
                  }
                  actions={
                    active ? (
                      <div className="flex items-center gap-2">
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={refreshPairingMutation.isPending}
                          onClick={() => {
                            if (integration.pairedAt) continuePairedSetup(integration);
                            else refreshPairingMutation.mutate(integration.integrationId);
                          }}
                        >
                          {integration.pairedAt ? gt("Continue setup") : gt("Resume pairing")}
                        </Button>
                        <Button
                          size="xs"
                          variant="destructive-outline"
                          disabled={revokeMutation.isPending}
                          onClick={() => revokeMutation.mutate(integration.integrationId)}
                        >
                          <T>Revoke</T>
                        </Button>
                      </div>
                    ) : null
                  }
                />
              );
            })}
          </SettingsCard>
        ) : (
          <SettingsEmptyState>
            <T>No connected agents</T>
          </SettingsEmptyState>
        )}
      </SettingsSectionShell>
    </div>
  );
}
