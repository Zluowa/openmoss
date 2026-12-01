// FILE: McpConnectorConnectDialog.tsx
// Purpose: Consent dialog shown before Moss signs in to a connector: what the user
//   controls, the risk, and what data flows where, then a capsule to continue.
// Layer: Settings UI components
// Exports: McpConnectorConnectDialog, McpConnectorTarget

import { TextLink } from "~/components/ui/text-link";
import { MCP_CONNECTOR_CLIENT_REQUIRED_ERROR_CODE, type McpConnector } from "@moss/contracts";
import { type McpConnectorPreset, normalizeMcpConnectorUrl } from "@moss/shared/mcpConnectors";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { AppIconTile, ConnectorDots } from "~/components/AppIconTile";
import { ConnectorIcon } from "~/components/ConnectorIcon";
import { MossLogo } from "~/components/MossLogo";
import { Button } from "~/components/ui/button";
import { CopyTextButton } from "~/components/ui/copyTextButton";
import {
  Dialog,
  dialogFieldLabelClassName,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { readableBrandColor } from "~/lib/brandIcons";
import { mcpConnectorsQueryOptions } from "~/lib/mcpConnectorsReactQuery";
import { ArrowUpRightIcon } from "~/lib/icons";
import { ensureNativeApi } from "~/nativeApi";

import { mcpConnectorArtwork } from "./McpConnectorGlyph";
import { SettingsCard } from "./SettingsPanelPrimitives";
import { useGT, T } from "gt-react";
import { failureSentence } from "~/lib/localizedError";

/** Stop waiting for the browser sign-in after the server forgets the attempt. */
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

export interface McpConnectorTarget {
  readonly presetId: string | null;
  readonly name: string;
  readonly url: string;
  readonly docsUrl: string | null;
  /** The server registers no clients, so the user brings their own OAuth app. */
  readonly requiresOwnApp?: boolean;
  readonly reuseSavedClient?: boolean;
  readonly appSetupUrl?: string | null;
  /** The server takes an API key or token the user pastes instead of OAuth. */
  readonly apiKey?: {
    /** The vendor's page where the user creates the key. */
    readonly setupUrl: string | null;
  };
  /** Moss already holds a working key, so the field may stay empty. */
  readonly reuseSavedApiKey?: boolean;
}

/** The dialog target for a catalog preset, from Settings or the plugin directory. */
export function mcpConnectorPresetTarget(preset: McpConnectorPreset): McpConnectorTarget {
  return {
    presetId: preset.id,
    name: preset.name,
    url: preset.url,
    docsUrl: preset.docsUrl,
    ...(preset.requiresOwnApp ? { requiresOwnApp: true } : {}),
    appSetupUrl: preset.appSetupUrl ?? null,
    ...(preset.apiKey ? { apiKey: { setupUrl: preset.apiKeyUrl ?? null } } : {}),
  };
}

function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

const NEUTRAL_GLOW = "color-mix(in srgb, var(--foreground) 38%, transparent)";

function ConsentSection(props: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-4 py-3.5">
      <h3 className="text-ui-lg font-medium text-foreground">{props.title}</h3>
      <p className="mt-1 text-ui leading-relaxed text-muted-foreground">{props.children}</p>
    </div>
  );
}

function isTargetConnected(
  connectors: ReadonlyArray<McpConnector> | undefined,
  target: McpConnectorTarget,
  sinceMs: number,
): McpConnector | undefined {
  const normalized = normalizeMcpConnectorUrl(target.url);
  const url = normalized.ok ? normalized.url : target.url;
  return connectors?.find(
    (connector) =>
      connector.url === url &&
      connector.status === "connected" &&
      Date.parse(connector.updatedAt) >= sinceMs,
  );
}

export function McpConnectorConnectDialog(props: {
  target: McpConnectorTarget | null;
  onOpenChange: (open: boolean) => void;
  onConnected: (connector: McpConnector) => void;
}) {
  const gt = useGT();

  const { target, onConnected } = props;
  const [error, setError] = useState<string | null>(null);
  // Set once the browser sign-in starts; the list is polled until it lands.
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  // The user's own OAuth app, asked for up front (Slack) or after the server
  // turns out not to register clients itself.
  const [askForOwnApp, setAskForOwnApp] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const needsOwnApp = askForOwnApp || target?.requiresOwnApp === true;
  const [apiKey, setApiKey] = useState("");
  const needsApiKey = target?.apiKey !== undefined;

  useEffect(() => {
    setError(null);
    setWaitingSince(null);
    setAskForOwnApp(false);
    setClientId("");
    setClientSecret("");
    setApiKey("");
  }, [target?.url]);

  const setupQuery = useQuery({
    queryKey: ["server", "mcpConnectorSetup"],
    queryFn: () => ensureNativeApi().server.getMcpConnectorSetup(),
    enabled: needsOwnApp,
    staleTime: Infinity,
    retry: false,
  });

  const connectMutation = useMutation({
    mutationFn: (input: McpConnectorTarget) => {
      const ownApp = clientId.trim()
        ? {
            clientId: clientId.trim(),
            ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
          }
        : {};
      const key = needsApiKey && apiKey.trim() ? { apiKey: apiKey.trim() } : {};
      return ensureNativeApi().server.connectMcpConnector(
        input.presetId
          ? { presetId: input.presetId, ...ownApp, ...key }
          : { url: input.url, name: input.name, ...ownApp, ...key },
      );
    },
  });

  const listQuery = useQuery({
    ...mcpConnectorsQueryOptions(),
    enabled: waitingSince !== null,
    refetchInterval: waitingSince !== null ? 1_500 : false,
  });

  useEffect(() => {
    if (waitingSince === null || !target) return;
    const connected = isTargetConnected(listQuery.data, target, waitingSince);
    if (connected) {
      setWaitingSince(null);
      onConnected(connected);
      return;
    }
    const timer = window.setTimeout(
      () => {
        setWaitingSince(null);
        setError(gt("The sign-in to {name} timed out. Try again.", { name: target.name }));
      },
      Math.max(0, waitingSince + SIGN_IN_TIMEOUT_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [listQuery.data, onConnected, target, waitingSince, gt]);

  const start = async () => {
    if (!target) return;
    setError(null);
    const startedAt = Date.now();
    try {
      const result = await connectMutation.mutateAsync(target);
      if (result.connector) {
        onConnected(result.connector);
        return;
      }
      if (result.authorizationUrl) {
        setWaitingSince(startedAt);
        await ensureNativeApi().shell.openExternal(result.authorizationUrl);
      }
    } catch (cause) {
      setWaitingSince(null);
      if (hasErrorCode(cause, MCP_CONNECTOR_CLIENT_REQUIRED_ERROR_CODE) && !needsOwnApp) {
        // Ask for the app instead of showing a dead end.
        setAskForOwnApp(true);
        return;
      }
      setError(failureSentence(cause, gt("Moss could not connect {name}.", { name: target.name })));
    }
  };

  const brandColor = readableBrandColor(mcpConnectorArtwork(target?.presetId ?? null).color);
  const busy = connectMutation.isPending || waitingSince !== null;
  const missingOwnApp = needsOwnApp && !target?.reuseSavedClient && !clientId.trim();
  const missingApiKey = needsApiKey && !target?.reuseSavedApiKey && !apiKey.trim();
  const name = target?.name ?? "";

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) setWaitingSince(null);
        props.onOpenChange(open);
      }}
    >
      <DialogPopup className="max-w-[440px]">
        {target ? (
          <div className="flex min-h-0 flex-col items-center gap-5 overflow-y-auto px-6 pt-9 pb-6">
            <span className="flex items-center gap-3" aria-hidden="true">
              <AppIconTile
                size="xl"
                glow="right"
                glowColor={NEUTRAL_GLOW}
                className="bg-black text-white"
              >
                <MossLogo className="size-8 text-white" />
              </AppIconTile>
              <ConnectorDots
                size="xl"
                dotClassNames={["bg-foreground/20", "bg-foreground/20", "bg-foreground/20"]}
              />
              <AppIconTile
                size="xl"
                glow="left"
                glowColor={
                  brandColor ? `color-mix(in srgb, ${brandColor} 60%, transparent)` : NEUTRAL_GLOW
                }
                className="bg-background"
              >
                <ConnectorIcon name={target.name} url={target.url} className="size-8" />
              </AppIconTile>
            </span>

            <DialogTitle className="text-center text-2xl">
              {gt("Connect {name}", { name })}
            </DialogTitle>

            <SettingsCard className="w-full">
              <ConsentSection title={gt("You're in control")}>
                {gt(
                  "Agents get only the access {name} grants Moss, and you can disconnect it anytime in Settings.",
                  { name },
                )}
              </ConsentSection>
              <ConsentSection title={gt("Connectors may introduce elevated risk")}>
                {gt(
                  "{name} is run by its own provider, not Moss. Its tools can read and change data in your account, and content it returns could try to steer your agent. Review tool calls before you approve them.",
                  { name },
                )}
              </ConsentSection>
              <ConsentSection title={gt("Data shared with this connector")}>
                {gt(
                  "When an agent uses {name}, its request and the context it needs are sent to {name2}, and the answers go to the AI provider running the chat. {name3}'s terms and privacy policy apply. Your sign-in stays on this computer and is never shared with AI providers.",
                  { name, name2: name, name3: name },
                )}
                {target.docsUrl ? (
                  <>
                    {" "}
                    <TextLink
                      href={target.docsUrl}
                      onClick={(event) => {
                        event.preventDefault();
                        const url = target.docsUrl;
                        if (url) void ensureNativeApi().shell.openExternal(url);
                      }}
                    >
                      <T>Learn more</T>
                    </TextLink>
                  </>
                ) : null}
              </ConsentSection>
            </SettingsCard>

            {needsOwnApp ? (
              <SettingsCard className="w-full">
                <div className="space-y-3 px-4 py-3.5">
                  <div>
                    <h3 className="text-ui-lg font-medium text-foreground">
                      {gt("Use your own {name} app", { name })}
                    </h3>
                    <p className="mt-1 text-ui leading-relaxed text-muted-foreground">
                      {gt("{name} only signs in apps registered with it. ", { name })}
                      {target.appSetupUrl ? (
                        <TextLink
                          href={target.appSetupUrl}
                          onClick={(event) => {
                            event.preventDefault();
                            const url = target.appSetupUrl;
                            if (url) void ensureNativeApi().shell.openExternal(url);
                          }}
                        >
                          <T>Create an app</T>
                        </TextLink>
                      ) : (
                        gt("Create an app")
                      )}
                      <T>, add this redirect URL to it, then paste its client ID and secret.</T>
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className={dialogFieldLabelClassName}>
                        <T>Redirect URL</T>
                      </span>
                      {setupQuery.data ? (
                        <CopyTextButton text={setupQuery.data.redirectUrl} label="URL" />
                      ) : null}
                    </div>
                    <Input
                      readOnly
                      value={setupQuery.data?.redirectUrl ?? ""}
                      aria-label={gt("Redirect URL")}
                    />
                  </div>
                  <label className="block space-y-1.5">
                    <span className={dialogFieldLabelClassName}>
                      <T>Client ID</T>
                    </span>
                    <Input
                      value={clientId}
                      maxLength={256}
                      autoComplete="off"
                      onChange={(event) => setClientId(event.target.value)}
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className={dialogFieldLabelClassName}>
                      <T>Client secret</T>
                    </span>
                    <Input
                      type="password"
                      value={clientSecret}
                      maxLength={512}
                      autoComplete="off"
                      onChange={(event) => setClientSecret(event.target.value)}
                    />
                  </label>
                </div>
              </SettingsCard>
            ) : null}

            {target.apiKey ? (
              <SettingsCard className="w-full">
                <div className="space-y-3 px-4 py-3.5">
                  <div>
                    <h3 className="text-ui-lg font-medium text-foreground">
                      {gt("{name} API key", { name })}
                    </h3>
                    <p className="mt-1 text-ui leading-relaxed text-muted-foreground">
                      {gt("{name} signs in with a key from its developer console. ", { name })}
                      {target.apiKey.setupUrl ? (
                        <TextLink
                          href={target.apiKey.setupUrl}
                          onClick={(event) => {
                            event.preventDefault();
                            const url = target.apiKey?.setupUrl;
                            if (url) void ensureNativeApi().shell.openExternal(url);
                          }}
                        >
                          <T>Get a key</T>
                        </TextLink>
                      ) : (
                        gt("Get a key")
                      )}
                      {target.reuseSavedApiKey
                        ? gt(", or leave this empty to keep the saved one.")
                        : gt(", then paste it here.")}
                    </p>
                  </div>
                  <label className="block space-y-1.5">
                    <span className={dialogFieldLabelClassName}>
                      <T>API key</T>
                    </span>
                    <Input
                      type="password"
                      value={apiKey}
                      maxLength={512}
                      autoComplete="off"
                      onChange={(event) => setApiKey(event.target.value)}
                    />
                  </label>
                </div>
              </SettingsCard>
            ) : null}

            {error ? (
              <p role="alert" className="w-full text-center text-ui leading-snug text-destructive">
                {error}
              </p>
            ) : null}

            <div className="flex w-full flex-col items-center gap-2">
              <Button
                variant="prominent"
                shape="capsule"
                size="xl"
                className="w-full hover:scale-100"
                disabled={busy || missingOwnApp || missingApiKey}
                onClick={() => {
                  void start();
                }}
              >
                {busy ? (
                  <>
                    <Spinner />
                    {waitingSince !== null
                      ? gt("Waiting for {name}…", { name })
                      : gt("Connecting…")}
                  </>
                ) : needsApiKey ? (
                  gt("Connect {name}", { name })
                ) : (
                  <>
                    {gt("Continue to {name}", { name })}
                    <ArrowUpRightIcon />
                  </>
                )}
              </Button>
              {waitingSince !== null ? (
                <p className="text-center text-ui-sm text-muted-foreground">
                  <T>Finish signing in in your browser. This updates on its own.</T>
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
