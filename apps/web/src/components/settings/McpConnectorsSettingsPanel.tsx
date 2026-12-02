// FILE: McpConnectorsSettingsPanel.tsx
// Purpose: Settings → Connectors: a searchable catalog laid out in shelves, the
//   connected services with their actions, and a dialog to add a custom MCP server URL.
// Layer: Settings UI components
// Exports: McpConnectorsSettingsPanel

import type { McpConnector } from "@moss/contracts";
import {
  defaultMcpConnectorName,
  isMcpConnectorPresetListed,
  mcpConnectorCategoriesForRegion,
  MCP_CONNECTOR_PRESETS,
  type McpConnectorCategory,
  type McpConnectorPreset,
  normalizeMcpConnectorUrl,
} from "@moss/shared/mcpConnectors";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useId,
  useState,
} from "react";

import { serverMossAccountSessionQueryOptions } from "~/components/auth/mossServerReactQuery";
import { ComposerPickerMenuPopup } from "~/components/chat/ComposerPickerMenuPopup";
import { localizeServerText } from "~/lib/serverText";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { IconButton } from "~/components/ui/icon-button";
import { ListRow } from "~/components/ui/list-row";
import { SectionLabel } from "~/components/ui/section-label";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuTrigger } from "~/components/ui/menu";
import { SearchInput } from "~/components/ui/search-input";
import { toastManager } from "~/components/ui/toast";
import { AddPlusIcon, EllipsisIcon } from "~/lib/icons";
import { MCP_CONNECTORS_QUERY_KEY, mcpConnectorsQueryOptions } from "~/lib/mcpConnectorsReactQuery";
import { ensureNativeApi } from "~/nativeApi";

import {
  McpConnectorConnectDialog,
  mcpConnectorPresetTarget as presetTarget,
  type McpConnectorTarget,
} from "./McpConnectorConnectDialog";
import { McpConnectorGlyph } from "./McpConnectorGlyph";
import { Alert, AlertTitle } from "~/components/ui/alert";
import { SettingsEmptyState } from "./SettingsPanelPrimitives";
import { msg, useGT, T } from "gt-react";
import { m } from "~/i18n/catalog";
import { failureSentence } from "~/lib/localizedError";

const CATEGORY_LABELS: Record<McpConnectorCategory, string> = {
  popular: msg("Popular"),
  developer: msg("Developer tools"),
  productivity: msg("Productivity"),
  life: msg("Travel & life"),
};

function connectorPreset(connector: McpConnector): McpConnectorPreset | undefined {
  return MCP_CONNECTOR_PRESETS.find((entry) => entry.id === connector.presetId);
}

// Reuse saved credentials, but keep the current redirect visible: the desktop
// callback port may have changed since the user's OAuth app was registered.
// A saved API key is reused unless the server stopped accepting it.
function connectorTarget(connector: McpConnector): McpConnectorTarget {
  const preset = connectorPreset(connector);
  const savedKey =
    connector.authKind === "api-key"
      ? {
          apiKey: { setupUrl: preset?.apiKeyUrl ?? null },
          reuseSavedApiKey: connector.status === "connected",
        }
      : {};
  return preset
    ? {
        ...presetTarget(preset),
        requiresOwnApp: connector.usesOwnOAuthApp === true,
        reuseSavedClient: true,
        ...savedKey,
      }
    : {
        presetId: null,
        name: connector.name,
        url: connector.url,
        docsUrl: null,
        requiresOwnApp: connector.usesOwnOAuthApp === true,
        reuseSavedClient: true,
        ...savedKey,
      };
}

// Host only: some servers put an API key in the URL path.
function connectorHost(connector: McpConnector): string {
  return new URL(connector.url).host;
}

function matchesSearch(query: string, ...fields: ReadonlyArray<string>): boolean {
  if (query.length === 0) return true;
  return fields.some((field) => {
    const translated = localizeServerText(field);
    return field.toLowerCase().includes(query) || translated.toLowerCase().includes(query);
  });
}

function ConnectorShelf(props: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <SectionLabel>{props.title}</SectionLabel>
      <div className="grid grid-cols-1 gap-x-2 sm:grid-cols-2">{props.children}</div>
    </section>
  );
}

function PresetRow(props: { preset: McpConnectorPreset; onSelect: () => void }) {
  return (
    <ListRow
      size="lg"
      onClick={props.onSelect}
      leading={<McpConnectorGlyph name={props.preset.name} url={props.preset.url} />}
      title={props.preset.name}
      description={<span className="block truncate">{props.preset.description}</span>}
      trailing={<AddPlusIcon className="size-5 shrink-0" aria-hidden="true" />}
    />
  );
}

function ConnectedRow(props: {
  connector: McpConnector;
  disconnecting: boolean;
  onReconnect: () => void;
  onDisconnect: () => void;
}) {
  const { connector } = props;
  const needsAuth = connector.status === "needs-auth";
  return (
    <ListRow
      size="lg"
      leading={<McpConnectorGlyph name={connector.name} url={connector.url} />}
      title={connector.name}
      description={
        <span className="block truncate">
          {needsAuth ? (
            <span className="text-destructive">
              <T>Sign-in expired. Reconnect to keep using it.</T>
            </span>
          ) : (
            (connectorPreset(connector)?.description ?? connectorHost(connector))
          )}
        </span>
      }
      actions={
        <>
          {needsAuth ? (
            <Button size="xs" variant="outline" onClick={props.onReconnect}>
              <T>Reconnect</T>
            </Button>
          ) : null}
          <Menu>
            <MenuTrigger
              render={
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  shape="capsule"
                  label={`${connector.name} actions`}
                  disabled={props.disconnecting}
                >
                  <EllipsisIcon className="size-4" />
                </IconButton>
              }
            />
            <ComposerPickerMenuPopup
              align="end"
              side="bottom"
              sideOffset={6}
              className="w-44 min-w-44"
            >
              {needsAuth ? null : (
                <MenuItem onClick={props.onReconnect}>
                  <T>Reconnect</T>
                </MenuItem>
              )}
              <MenuItem variant="destructive" onClick={props.onDisconnect}>
                <T>Disconnect</T>
              </MenuItem>
            </ComposerPickerMenuPopup>
          </Menu>
        </>
      }
    />
  );
}

function AddCustomConnectorDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (url: string) => void;
}) {
  const gt = useGT();

  const formId = useId();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeMcpConnectorUrl(url);
    if (!normalized.ok) {
      setError(normalized.reason);
      return;
    }
    setUrl("");
    setError(null);
    props.onSubmit(normalized.url);
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) setError(null);
        props.onOpenChange(open);
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Add a custom connector</T>
          </DialogTitle>
          <DialogDescription>
            <T>Any remote MCP server. Moss signs in with OAuth when the server asks for it.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form id={formId} className="space-y-1.5" onSubmit={submit} noValidate>
            <Input
              value={url}
              maxLength={2048}
              placeholder="https://mcp.example.com/mcp"
              aria-label={gt("MCP server URL")}
              aria-invalid={error ? true : undefined}
              autoFocus
              onChange={(event) => {
                setUrl(event.target.value);
                setError(null);
              }}
            />
            {error ? <p className="text-ui-sm text-destructive">{error}</p> : null}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={!url.trim()}>
            <T>Continue</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function McpConnectorsSettingsPanel(props: { active: boolean }) {
  const gt = useGT();

  const queryClient = useQueryClient();
  const [target, setTarget] = useState<McpConnectorTarget | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);

  const connectorsQuery = useQuery({
    ...mcpConnectorsQueryOptions(),
    enabled: props.active,
  });
  // Mainland China presets are offered only to accounts signed in by phone;
  // the server enforces the same rule when connecting and on every call.
  const phoneSessionQuery = useQuery({
    ...serverMossAccountSessionQueryOptions(),
    enabled: props.active,
  });
  const region = phoneSessionQuery.data?.authenticated === true ? "cn" : "global";

  const disconnectMutation = useMutation({
    mutationFn: (connectorId: string) =>
      ensureNativeApi().server.disconnectMcpConnector({ connectorId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MCP_CONNECTORS_QUERY_KEY }),
    onError: () => toastManager.add({ type: "error", title: gt("Could not disconnect") }),
  });

  const onConnected = useCallback(
    (connector: McpConnector) => {
      setTarget(null);
      void queryClient.invalidateQueries({ queryKey: MCP_CONNECTORS_QUERY_KEY });
      toastManager.add({
        type: "success",
        title: `${connector.name} connected`,
        description: gt("New chats can use its tools."),
      });
    },
    [queryClient, gt],
  );

  const disconnect = async (connector: McpConnector) => {
    const confirmed = await ensureNativeApi().dialogs.confirm(
      gt(
        "Disconnect {name}?\nAgents lose its tools, and Moss deletes its sign-in from this computer.",
        { name: connector.name },
      ),
    );
    if (confirmed) disconnectMutation.mutate(connector.connectorId);
  };

  if (!props.active) return null;

  const query = deferredSearch.trim().toLowerCase();
  const connectors = connectorsQuery.data ?? [];
  const connectedUrls = new Set(connectors.map((connector) => connector.url));
  const visibleConnectors = connectors.filter((connector) =>
    matchesSearch(
      query,
      connector.name,
      connectorHost(connector),
      connectorPreset(connector)?.description ?? "",
    ),
  );
  const shelves = mcpConnectorCategoriesForRegion(region)
    .map((category) => ({
      category,
      presets: MCP_CONNECTOR_PRESETS.filter(
        (preset) =>
          preset.category === category &&
          isMcpConnectorPresetListed(preset) &&
          (!("region" in preset) || preset.region === region) &&
          !connectedUrls.has(preset.url) &&
          matchesSearch(query, preset.name, preset.description),
      ),
    }))
    .filter((shelf) => shelf.presets.length > 0);

  const addCustom = (url: string) => {
    setAddOpen(false);
    const preset = MCP_CONNECTOR_PRESETS.find((entry) => entry.url === url);
    setTarget(
      preset
        ? presetTarget(preset)
        : { presetId: null, name: defaultMcpConnectorName(url), url, docsUrl: null },
    );
  };

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-2">
        <SearchInput
          type="search"
          nativeInput
          shape="capsule"
          placeholder={gt("Search connectors")}
          aria-label={gt("Search connectors")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && search.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              setSearch("");
            }
          }}
        />
        <Button shape="capsule" className="shrink-0" onClick={() => setAddOpen(true)}>
          <AddPlusIcon className="size-4" />
          <T>Add custom</T>
        </Button>
      </div>

      {connectorsQuery.isError ? (
        <Alert variant="error">
          <AlertTitle>
            {failureSentence(connectorsQuery.error, gt("Could not load connectors."))}
          </AlertTitle>
        </Alert>
      ) : null}

      {visibleConnectors.length > 0 ? (
        <ConnectorShelf title={gt("Connected")}>
          {visibleConnectors.map((connector) => (
            <ConnectedRow
              key={connector.connectorId}
              connector={connector}
              disconnecting={disconnectMutation.isPending}
              onReconnect={() => setTarget(connectorTarget(connector))}
              onDisconnect={() => {
                void disconnect(connector);
              }}
            />
          ))}
        </ConnectorShelf>
      ) : null}

      {shelves.map((shelf) => (
        <ConnectorShelf key={shelf.category} title={m(CATEGORY_LABELS[shelf.category])}>
          {shelf.presets.map((preset) => (
            <PresetRow
              key={preset.id}
              preset={preset}
              onSelect={() => setTarget(presetTarget(preset))}
            />
          ))}
        </ConnectorShelf>
      ))}

      {query.length > 0 && visibleConnectors.length === 0 && shelves.length === 0 ? (
        <SettingsEmptyState>
          {gt("No connectors match “{value}”.", { value: deferredSearch.trim() })}
        </SettingsEmptyState>
      ) : null}

      <p className="px-3 text-ui-sm text-muted-foreground">
        <T>
          Agents in new chats can use the services you connect here. Pi, Devin, and Antigravity
          don't support connectors yet.
        </T>
      </p>

      <AddCustomConnectorDialog open={addOpen} onOpenChange={setAddOpen} onSubmit={addCustom} />
      <McpConnectorConnectDialog
        target={target}
        onOpenChange={(open) => {
          if (!open) setTarget(null);
        }}
        onConnected={onConnected}
      />
    </div>
  );
}
