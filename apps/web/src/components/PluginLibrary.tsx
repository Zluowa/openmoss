// FILE: PluginLibrary.tsx
// Purpose: Codex-parity Plugins / MCP / Skills browser surfaced from the provider
//          discovery + Moss unified-source APIs. Owns the three tabs, the source
//          filter chips, the Installed strip + Manage gear, the card grids, the
//          resource detail modal, and the "+" create menu (canonical Moss write).
// Layer: Route-level screen
// Exports: PluginLibrary

import {
  PROVIDER_DISPLAY_NAMES,
  isSupportedProviderKind,
  type ProviderAddMarketplaceInput,
  type ProviderAddMarketplaceResult,
  type McpConnector,
  type MossAppConnection,
  type MossAppToolkit,
  type ProviderAppInfo,
  type ProviderInstanceId,
  type ProviderKind,
  type ProviderListAppsResult,
  type ProviderListMcpResult,
  type ProviderReadPluginResult,
  type SupportedProviderKind,
  type ProviderListPluginsResult,
  type ProviderMcpServerDescriptor,
  type ProviderPluginDescriptor,
  type ProviderPluginMarketplaceKind,
  type ProviderSkillDescriptor,
  type ServerSettings,
} from "@moss/contracts";
import {
  codexAccountInstanceId,
  inferLegacyProviderKindFromModelSelection,
} from "@moss/shared/providerInstances";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import React, {
  type ReactNode,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useStore } from "~/store";
import { useMossImagesAccountBoundary } from "~/lib/mossImagesAccountBoundary";
import { mossAppsErrorMessage } from "~/lib/mossAppsCopy";
import { translateZhCnPresentationText } from "~/localization/zhCN";
import {
  type BrandArtwork,
  KNOWN_BRAND_ARTWORK,
  normalizeBrandKey,
  readableBrandColor,
} from "~/lib/brandIcons";
import { isMossProtectedSourceInstanceId } from "~/components/chat/providerAccountSources";
import {
  MossCustomizeInstalledRowsContext,
  type MossInstalledPluginRow,
} from "~/components/MossCustomizeSecondarySidebar";
import { DEFAULT_PROVIDER_ORDER } from "~/providerOrdering";
import { useAppSettings } from "~/appSettings";
import {
  buildPluginSearchFields,
  buildSkillSearchFields,
  normalizeProviderDiscoveryText,
  providerPluginSourceLabel,
  rankProviderDiscoveryItems,
  resolveProviderDiscoveryCwd,
} from "~/lib/providerDiscovery";
import {
  LIBRARY_BUCKETS,
  type LibraryBucket,
  type LibraryTab,
  canInstallPluginToHarness,
  filterPluginDirectorySections,
  CODEX_DIRECTORY_CATEGORY_ORDER,
  installedPluginDirectoryEntries,
  isBrowsablePluginDirectorySection,
  isBuiltInPluginMarketplace,
  isCodexManagedPlugin,
  isPluginBundledSkill,
  isPluginInstalledForDirectory,
  isProviderPluginListingLoadError,
  isSignInRequiredPluginListingError,
  mcpTransportLabel,
  originLabel,
  providerPluginDirectoryEntries,
  resolvePluginLibraryProviderInstanceId,
  resolvePluginPrimaryAction,
  sectionCodexPluginDirectory,
  skillBucket,
  skillScopeGroup,
  withRemotePluginDirectory,
  type CodexPluginDirectorySection,
  type ProviderPluginDirectoryEntry,
} from "~/lib/pluginLibraryModel";
import {
  pluginLibraryErrorMessage,
  resolvePluginLibraryQueryState,
} from "~/lib/pluginLibraryQueryState";
import type { PluginMarketplaceAddParams } from "~/lib/pluginMarketplaceModel";
import {
  isMarketplaceAddSettled,
  isPluginEnabledSettled,
  isPluginInstallSettled,
  isPluginUninstallSettled,
  readPrimaryPluginCatalog,
  runPluginMutationWithAuthoritativeRead,
  type PluginCatalogSnapshot,
} from "~/lib/pluginMutationSettlement";
import { MCP_FALLBACK_ICON, resolveResourceIcon, SKILL_FALLBACK_ICON } from "~/lib/resourceIcon";
import { resolvePluginArtworkUrl } from "~/lib/localImageUrls";
import { createFirstProjectSelector } from "~/storeSelectors";
import {
  providerComposerCapabilitiesQueryOptions,
  providerDiscoveryQueryKeys,
  providerSkillsQueryOptions,
  supportsPluginDiscovery,
  supportsSkillDiscovery,
} from "~/lib/providerDiscoveryReactQuery";
import {
  serverConfigQueryOptions,
  serverQueryKeys,
  serverSettingsQueryOptions,
} from "~/lib/serverReactQuery";
import { settingsSkillNameKey } from "./settings/skillsSettingsModel";
import { ensureNativeApi } from "~/nativeApi";
import { useFocusedChatContext } from "~/focusedChatContext";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CirclePersonIcon,
  CopyIcon,
  EllipsisIcon,
  FolderIcon,
  MessageCircleIcon,
  PluginIcon,
  RefreshCwIcon,
  Trash2,
} from "~/lib/icons";
import { cn } from "~/lib/utils";
import { RouteInsetSurface } from "./RouteInsetSurface";
import { SettingsPageFrame } from "./settings/SettingsPageFrame";
import { ExternalMcpSettingsPanel } from "./settings/ExternalMcpSettingsPanel";
import { closeSettings, openSettings, type PluginSettingsTab } from "~/settingsDialogStore";
import type { MossBuiltInAppId } from "@moss/shared/mossBuiltInApps";
import { openMossBuiltInAppPanel } from "~/lib/mossBuiltInAppPanels";
import { mossBuiltInAppViews } from "./settings/mossBuiltInAppsPresentation";
import { CHAT_SURFACE_HEADER_HEIGHT_CLASS } from "./chat/chatHeaderControls";
import { SidebarHeaderNavigationControls } from "./SidebarHeaderNavigationControls";
import {
  useDesktopTopBarTrafficLightGutterClassName,
  useDesktopTopBarWindowControlsGutterClassName,
} from "~/hooks/useDesktopTopBarGutter";
import { Skeleton } from "./ui/skeleton";
import { Spinner } from "./ui/spinner";
import { Button } from "./ui/button";
import {
  Menu as DropdownMenu,
  MenuItem as DropdownMenuItem,
  MenuTrigger as DropdownMenuTrigger,
} from "./ui/menu";
import { ComposerPickerMenuPopup } from "./chat/ComposerPickerMenuPopup";
import { Badge } from "./ui/badge";
import {
  PluginResourceDetailDialog,
  PluginResourceDetailPage,
  type ResourceDetail,
} from "./PluginResourceDetailDialog";
import {
  PluginManagementPanel,
  type ManagedMarketplace,
  type ManagedPlugin,
} from "./PluginManagementPanel";
import { PluginMarketplaceDialog } from "./PluginMarketplaceDialog";
import { AppToolsDialog } from "./AppToolsDialog";
import {
  AppConnectDialog,
  type AppConnectionOpened,
  type AppConnectTarget,
} from "./AppConnectDialog";
import { PluginRequiredAppsDialog } from "./PluginRequiredAppsDialog";
import {
  enrichRequiredPluginApps,
  reconcileRequiredPluginApps,
  retainedPluginAuthSessionId,
  resolvePluginAuthOnboarding,
  type PluginRequiredApp,
} from "./pluginAuthOnboarding";
import {
  PluginLibraryAddMenu,
  PluginLibraryCardIconBox,
  PluginLibraryExpandRow,
  PluginLibraryHeader,
  PluginLibraryHeaderActions,
  PluginLibraryPageHeader,
  PluginLibraryPillTabs,
  PluginLibraryRow,
  PluginLibrarySearchInput,
  PluginLibrarySectionHeader,
  PluginLibraryTwoColumnGrid,
  type PluginLibraryBrowseTab,
} from "./PluginLibraryPrimitives";
import {
  ImportSkillsFromOtherClisDialog,
  MossDetectedResourcesSection,
  MossDetectedResourcesSettingsList,
} from "./MossDetectedResourcesSection";
import { MossAppConnectDialog, type MossAppConnectTarget } from "./MossAppConnectDialog";
import { MossAppsAccountNotice } from "./MossAppsAccountNotice";
import {
  McpConnectorConnectDialog,
  mcpConnectorPresetTarget,
  type McpConnectorTarget,
} from "./settings/McpConnectorConnectDialog";
import { serverMossAccountSessionQueryOptions } from "./auth/mossServerReactQuery";
import { findMcpConnectorPreset } from "@moss/shared/mcpConnectors";
import {
  MCP_CONNECTORS_QUERY_KEY,
  mcpConnectorsQueryOptions,
  mossServicePluginsQueryOptions,
} from "~/lib/mcpConnectorsReactQuery";
import {
  isMossServicePlugin,
  mossServicePluginDetail,
  mossServicePluginDirectoryEntries,
  mossServicePluginFromPluginId,
  mossServicePluginSkillReference,
  mossServiceSkillPreview,
} from "~/lib/mossServicePlugins";
import {
  isMossPluginCatalogPlugin,
  mossPluginCatalogFallbackEntries,
  mossRemoteCatalogEntriesToDirectory,
  withMossPluginCatalogEntryPresentation,
  withMossPluginCatalogPresentation,
} from "~/lib/mossPluginCatalogPresentation";
import { MOSS_PLUGIN_CATALOG_FEATURED_PLUGIN_IDS } from "@moss/shared/mossPluginCatalog";
import {
  MOSS_APP_CONNECTIONS_QUERY_KEY,
  mossAppCatalogQueryOptions,
  mossAppConnectionsQueryOptions,
  mossAppsStatusQueryOptions,
} from "~/lib/mossAppsReactQuery";
import {
  activeMossAppConnection,
  isMossAppPlugin,
  mossAppDirectoryEntries,
  mossAppPluginDetail,
  mossAppPluginId,
  mossAppSlugFromPluginId,
} from "~/lib/mossAppsPlugins";
import { isMossDeveloperPluginInstalled } from "@moss/shared/mossDeveloperPlugin";
import { isMossGuidePluginInstalled } from "@moss/shared/mossGuidePlugin";
import {
  isMossDeveloperPlugin,
  isMossOfficialFallbackBuiltinPlugin,
  isMossOfficialManagedPlugin,
  isMossOfficialPlugin,
  mossDeveloperPluginDescriptor,
  mossGuidePluginDescriptor,
  mossGuidePluginDetail,
  mossGuidePluginDirectoryEntry,
  mossOfficialDefaultPluginFallbackEntries,
  mossOfficialFallbackPluginDetail,
  mossOfficialSkillPreview,
  nextOfficialPluginsUninstalled,
} from "~/lib/mossGuidePluginPresentation";
import { MossLogo } from "./MossLogo";
import { PluginLibraryImportDialog } from "./PluginLibraryImportDialog";
import {
  resolvePluginDetailRouteViewState,
  resolvePluginLibraryRoute,
} from "~/lib/pluginLibraryRouteModel";
import {
  readPluginLibraryEntrySnapshot,
  readPluginLibraryFocusAnchor,
  readPluginLibraryManageSnapshot,
  shouldReturnToPreviousPluginLibraryHistoryEntry,
  type PluginLibraryEntrySnapshot,
  type PluginLibraryFocusAnchor,
  type PluginLibraryManageSnapshot,
} from "~/lib/pluginLibraryHistoryState";
import {
  canUninstallResource,
  canInstallPluginResource,
  canToggleMcpResource,
  canTogglePluginResource,
  CREATOR_META,
  type CreatorKind,
  usePluginResourceActions,
} from "~/lib/usePluginResourceActions";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { toastManager } from "./ui/toast";
import { useTranslation, type TranslationKey } from "~/localization";
import { localizePluginCategory } from "~/lib/pluginCategoryLabel";
import {
  createSingleFlightPluginExternalOpener,
  openPluginExternalUrl,
} from "~/lib/pluginExternalLink";
import { usePluginAuthCallbackRecovery } from "./usePluginAuthCallbackRecovery";
import "./PluginLibrary.css";
import { PLUGIN_LIST_REQUEST_TIMEOUT_MS, withRequestTimeout } from "~/lib/requestTimeout";

// ---------------------------------------------------------------------------
// Plugin discovery query options. These Moss-era discovery reads (apps, MCP,
// per-marketplace-kind plugin lists, plugin detail) lived in
// ~/lib/providerDiscoveryReactQuery before the upstream merge; upstream
// trimmed that module, so the Plugin Library keeps its own copies. The RPC
// contracts are unchanged (see packages/contracts providerDiscovery).
// ---------------------------------------------------------------------------

const PLUGIN_LIBRARY_EMPTY_PLUGINS_RESULT: ProviderListPluginsResult = {
  marketplaces: [],
  marketplaceLoadErrors: [],
  remoteSyncError: null,
  featuredPluginIds: [],
  source: "empty",
  cached: false,
};

const PLUGIN_LIBRARY_EMPTY_MCP_RESULT: ProviderListMcpResult = {
  servers: [],
  source: "empty",
  cached: false,
};

const pluginLibraryDiscoveryQueryKeys = {
  pluginsForProvider: (provider: ProviderKind) =>
    ["provider-discovery", "plugins", provider] as const,
  plugins: (
    provider: ProviderKind,
    instanceId: ProviderInstanceId | null,
    cwd: string | null,
    threadId: string | null,
    marketplaceKinds: readonly ProviderPluginMarketplaceKind[] | null,
    forceRemoteSync: boolean,
    forceReload: boolean,
  ) =>
    [
      ...pluginLibraryDiscoveryQueryKeys.pluginsForProvider(provider),
      instanceId,
      cwd,
      threadId,
      marketplaceKinds,
      forceRemoteSync,
      forceReload,
    ] as const,
  appsForProvider: (provider: ProviderKind) => ["provider-discovery", "apps", provider] as const,
  apps: (
    provider: ProviderKind,
    instanceId: ProviderInstanceId | null,
    cwd: string | null,
    threadId: string | null,
  ) =>
    [
      ...pluginLibraryDiscoveryQueryKeys.appsForProvider(provider),
      instanceId,
      cwd,
      threadId,
    ] as const,
  mcp: (provider: ProviderKind, cwd: string | null) =>
    ["provider-discovery", "mcp", provider, cwd] as const,
  plugin: (
    provider: ProviderKind,
    instanceId: ProviderInstanceId | null,
    marketplacePath: string | null,
    remoteMarketplaceName: string | null,
    pluginName: string,
    cwd: string | null,
    threadId: string | null,
  ) =>
    [
      "provider-discovery",
      "plugin",
      provider,
      instanceId,
      marketplacePath,
      remoteMarketplaceName,
      pluginName,
      cwd,
      threadId,
    ] as const,
};

/** This page's capability reads retry once, so a stalled read reaches Retry in time. */
function pluginLibraryCapabilitiesQueryOptions(
  provider: ProviderKind,
  instanceId?: ProviderInstanceId | null,
) {
  return { ...providerComposerCapabilitiesQueryOptions(provider, instanceId), retry: 1 };
}

function requireSupportedProvider(provider: ProviderKind): SupportedProviderKind {
  if (!isSupportedProviderKind(provider)) {
    throw new Error(`Provider ${provider} is no longer supported.`);
  }
  return provider;
}

async function loadAllProviderApps(
  loadPage: (cursor: string | null) => Promise<ProviderListAppsResult>,
): Promise<readonly ProviderAppInfo[]> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const apps: ProviderAppInfo[] = [];
    const visitedCursors = new Set<string>();
    let cursor: string | null = null;
    try {
      do {
        const result = await loadPage(cursor);
        apps.push(...result.data);
        cursor = result.nextCursor;
        if (cursor !== null) {
          if (visitedCursors.has(cursor)) {
            throw new Error("app/list returned a repeated cursor.");
          }
          visitedCursors.add(cursor);
        }
      } while (cursor !== null);
      return apps;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("app/list failed.");
}

function providerPluginsQueryOptions(input: {
  provider: ProviderKind;
  instanceId?: ProviderInstanceId | null;
  cwd: string | null;
  threadId?: string | null;
  /** Omitted, Codex returns its default listing (the whole remote directory). */
  marketplaceKinds?: readonly ProviderPluginMarketplaceKind[];
  forceRemoteSync?: boolean;
  forceReload?: boolean;
  catalogLimit?: number;
  enabled?: boolean;
  staleTime?: number;
  retry?: number;
}) {
  const marketplaceKinds = input.marketplaceKinds ?? null;
  const forceRemoteSync = input.forceRemoteSync === true;
  const forceReload = input.forceReload === true;
  const catalogLimit = input.catalogLimit;
  return queryOptions({
    queryKey: pluginLibraryDiscoveryQueryKeys.plugins(
      input.provider,
      input.instanceId ?? null,
      input.cwd,
      input.threadId ?? null,
      marketplaceKinds,
      forceRemoteSync,
      forceReload,
    ),
    queryFn: async () => {
      const api = ensureNativeApi();
      // A listing that waits on a CLI that never starts must still end (acceptance
      // 2026-11-11: Settings › Plugins stayed loading for minutes after a cold start).
      return withRequestTimeout(
        api.provider.listPlugins({
          provider: requireSupportedProvider(input.provider),
          ...(input.instanceId ? { instanceId: input.instanceId } : {}),
          ...(input.cwd ? { cwd: input.cwd } : {}),
          ...(input.threadId ? { threadId: input.threadId } : {}),
          ...(marketplaceKinds ? { marketplaceKinds: [...marketplaceKinds] } : {}),
          ...(forceRemoteSync ? { forceRemoteSync: true } : {}),
          ...(forceReload ? { forceReload: true } : {}),
          ...(catalogLimit ? { catalog: { limit: catalogLimit } } : {}),
        }),
        PLUGIN_LIST_REQUEST_TIMEOUT_MS,
        `${input.provider} plugin list`,
      );
    },
    enabled: input.enabled ?? true,
    staleTime: input.staleTime ?? 30_000,
    ...(input.retry !== undefined ? { retry: input.retry } : {}),
    placeholderData: (previous) => previous ?? PLUGIN_LIBRARY_EMPTY_PLUGINS_RESULT,
  });
}

function providerAppsQueryOptions(input: {
  provider: ProviderKind;
  instanceId?: ProviderInstanceId | null;
  cwd: string | null;
  threadId?: string | null;
  enabled?: boolean;
}) {
  return queryOptions({
    queryKey: pluginLibraryDiscoveryQueryKeys.apps(
      input.provider,
      input.instanceId ?? null,
      input.cwd,
      input.threadId ?? null,
    ),
    queryFn: async (): Promise<readonly ProviderAppInfo[]> => {
      const api = ensureNativeApi();
      return loadAllProviderApps((cursor) =>
        api.provider.listApps({
          provider: requireSupportedProvider(input.provider),
          ...(input.instanceId ? { instanceId: input.instanceId } : {}),
          ...(input.cwd ? { cwd: input.cwd } : {}),
          ...(input.threadId ? { threadId: input.threadId } : {}),
          cursor,
          limit: 1_000,
          forceRefetch: false,
        }),
      );
    },
    enabled: input.enabled ?? true,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

function providerMcpQueryOptions(input: {
  provider: ProviderKind;
  cwd: string | null;
  threadId?: string | null;
  enabled?: boolean;
}) {
  return queryOptions({
    queryKey: pluginLibraryDiscoveryQueryKeys.mcp(input.provider, input.cwd),
    queryFn: async (): Promise<ProviderListMcpResult> => {
      const api = ensureNativeApi();
      return api.provider.listMcp({
        provider: requireSupportedProvider(input.provider),
        ...(input.cwd ? { cwd: input.cwd } : {}),
        ...(input.threadId ? { threadId: input.threadId } : {}),
      });
    },
    enabled: input.enabled ?? true,
    staleTime: 30_000,
    placeholderData: (previous) => previous ?? PLUGIN_LIBRARY_EMPTY_MCP_RESULT,
  });
}

function providerReadPluginQueryOptions(input: {
  provider: ProviderKind;
  instanceId?: ProviderInstanceId | null;
  marketplacePath?: string | null;
  remoteMarketplaceName?: string | null;
  pluginName: string;
  cwd?: string | null;
  threadId?: string | null;
  enabled?: boolean;
}) {
  const marketplacePath = input.marketplacePath?.trim() || null;
  const remoteMarketplaceName = input.remoteMarketplaceName?.trim() || null;
  const hasExactlyOneSelector =
    Number(marketplacePath !== null) + Number(remoteMarketplaceName !== null) === 1;
  return queryOptions({
    queryKey: pluginLibraryDiscoveryQueryKeys.plugin(
      input.provider,
      input.instanceId ?? null,
      marketplacePath,
      remoteMarketplaceName,
      input.pluginName,
      input.cwd ?? null,
      input.threadId ?? null,
    ),
    queryFn: async (): Promise<ProviderReadPluginResult> => {
      if (!hasExactlyOneSelector) {
        throw new Error("Exactly one plugin marketplace selector is required.");
      }
      const api = ensureNativeApi();
      return api.provider.readPlugin({
        provider: requireSupportedProvider(input.provider),
        ...(input.instanceId ? { instanceId: input.instanceId } : {}),
        ...(marketplacePath ? { marketplacePath } : {}),
        ...(remoteMarketplaceName ? { remoteMarketplaceName } : {}),
        pluginName: input.pluginName,
        ...(input.cwd ? { cwd: input.cwd } : {}),
        ...(input.threadId ? { threadId: input.threadId } : {}),
      });
    },
    enabled: (input.enabled ?? true) && hasExactlyOneSelector,
    retry: false,
    staleTime: 60_000,
  });
}

// ── Types ──────────────────────────────────────────────────────────────────

type ProviderCapabilities = { plugins: boolean; skills: boolean };

const MOSS_LOCAL_PLUGIN_REMOTE_AUTH_WARNING =
  "OpenAI remote plugins require a personal ChatGPT session. Moss built-in plugins remain available.";
type PluginEntry = ProviderPluginDirectoryEntry;
type PluginAuthSetup = {
  readonly sessionId: number;
  readonly resource: Extract<ResourceDetail, { kind: "plugin" }>;
  readonly apps: readonly PluginRequiredApp[];
  readonly mode: "single" | "multiple";
};

let pluginAuthSessionSequence = 0;

function createPluginAuthSetup(input: Omit<PluginAuthSetup, "sessionId">): PluginAuthSetup {
  pluginAuthSessionSequence += 1;
  return { ...input, sessionId: pluginAuthSessionSequence };
}

export function usePluginAppConnectionFailureToast(): (cause: unknown) => void {
  const { t } = useTranslation();
  return useCallback(
    (cause: unknown) => {
      toastManager.add({
        type: "error",
        title: t("plugins.installModal.appConnectionCompleteFailed"),
        description: cause instanceof Error ? cause.message : String(cause),
      });
    },
    [t],
  );
}

// ── Constants ──────────────────────────────────────────────────────────────

// Codex skills browse groups every skill into one of two scope tabs: Personal
// (user-owned skills) and System (everything provided by an engine, repo, or
// admin). See Helios shot 14.
type SkillScopeGroup = ReturnType<typeof skillScopeGroup>;

// The primary lane is Codex's local catalog: the curated, bundled and runtime
// marketplaces plus every marketplace the user added (~80ms). Codex's default
// listing instead pulls the whole remote directory (~9.5k plugins, 6s cached,
// ~54s refetched), and "local" + "vertical" narrows to the curated vertical.
const NO_MOSS_APP_TOOLKITS: readonly MossAppToolkit[] = [];
const NO_MOSS_APP_CONNECTIONS: readonly MossAppConnection[] = [];
const NO_MCP_CONNECTORS: readonly McpConnector[] = [];

/** Apps Moss connects itself (hosted catalog or regional connector), not CLI plugins. */
const isMossManagedAppPlugin = (plugin: Pick<ProviderPluginDescriptor, "id">) =>
  isMossAppPlugin(plugin) || isMossServicePlugin(plugin);

/** Plugins whose lifecycle Moss itself owns (hosted apps, connectors, and official plug-and-play plugins). */
const isMossHostManagedPlugin = (plugin: Pick<ProviderPluginDescriptor, "id" | "source">) =>
  isMossManagedAppPlugin(plugin) ||
  isMossOfficialPlugin(plugin) ||
  isMossOfficialFallbackBuiltinPlugin(plugin);

const PRIMARY_PLUGIN_MARKETPLACE_KINDS = [
  "local",
] as const satisfies readonly ProviderPluginMarketplaceKind[];
const WORKSPACE_PLUGIN_MARKETPLACE_KINDS = [
  "workspace-directory",
] as const satisfies readonly ProviderPluginMarketplaceKind[];
const SHARED_PLUGIN_MARKETPLACE_KINDS = [
  "shared-with-me",
] as const satisfies readonly ProviderPluginMarketplaceKind[];
const CREATED_PLUGIN_MARKETPLACE_KINDS = [
  "created-by-me-remote",
] as const satisfies readonly ProviderPluginMarketplaceKind[];
/** The category tab that shows the whole directory. */
const PLUGIN_CATEGORY_ALL = "all";
/** The server's wording for a catalog plugin whose files could not be fetched. */
const MOSS_PLUGIN_CATALOG_DOWNLOAD_FAILURE = /couldn't download this plugin/iu;

/** Codex keeps its directory for six hours; mutations re-read it sooner. */
const PLUGIN_DIRECTORY_STALE_TIME_MS = 6 * 60 * 60_000;

function readPluginLibraryDomFocusAnchor(trigger?: HTMLElement): PluginLibraryFocusAnchor | null {
  const element =
    trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const focusKey = element?.dataset.pluginLibraryFocusKey;
  if (focusKey) return { kind: "key", value: focusKey };
  return element?.id ? { kind: "id", value: element.id } : null;
}

function restorePluginLibraryFocusAnchor(anchor: PluginLibraryFocusAnchor): boolean {
  const target =
    anchor.kind === "id"
      ? document.getElementById(anchor.value)
      : [...document.querySelectorAll<HTMLElement>("[data-plugin-library-focus-key]")].find(
          (candidate) => candidate.dataset.pluginLibraryFocusKey === anchor.value,
        );
  if (!(target instanceof HTMLElement)) return false;
  target.focus();
  return true;
}

function pluginLibraryFocusAnchorIdentity(anchor: PluginLibraryFocusAnchor): string {
  return `${anchor.kind}:${anchor.value}`;
}

// ── Utilities ──────────────────────────────────────────────────────────────

/**
 * The local lane and the remote directory lanes can list the same plugin; the
 * first (local, authoritative for mutations) occurrence wins so a plugin shows
 * once and lands in the tab its own marketplace belongs to.
 */
function uniquePluginEntries(entries: readonly PluginEntry[]): PluginEntry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.plugin.id)) return false;
    seen.add(entry.plugin.id);
    return true;
  });
}

function pluginEntryKey(
  entry: Pick<PluginEntry, "marketplacePath" | "remoteMarketplaceName" | "plugin">,
): string {
  const marketplace = entry.marketplacePath ?? `remote:${entry.remoteMarketplaceName ?? "unknown"}`;
  return `${marketplace}::${entry.plugin.name}`;
}

function pluginSearchResultId(sectionId: string, entry: PluginEntry): string {
  return `plugin-result-${encodeURIComponent(`${sectionId}::${pluginEntryKey(entry)}`)}`;
}

function mcpSearchResultId(server: ProviderMcpServerDescriptor): string {
  return `mcp-result-${encodeURIComponent(`${server.origin}::${server.name}`)}`;
}

function skillSearchResultId(skill: ProviderSkillDescriptor): string {
  return `skill-result-${encodeURIComponent(skill.path)}`;
}

function pluginResourceKey(resource: {
  readonly marketplacePath: string | null;
  readonly remoteMarketplaceName: string | null;
  readonly plugin: Pick<ProviderPluginDescriptor, "name">;
}): string {
  const marketplace =
    resource.marketplacePath ?? `remote:${resource.remoteMarketplaceName ?? "unknown"}`;
  return `${marketplace}::${resource.plugin.name}`;
}

function sectionTitle(value: string, fallback: string): string {
  const n = value.trim();
  return n.length === 0 ? fallback : n;
}

function managedMarketplaces(result: ProviderListPluginsResult | undefined): ManagedMarketplace[] {
  return (result?.marketplaces ?? []).map((marketplace) => ({
    key: `${marketplace.name}:${marketplace.path ?? "remote"}`,
    name: marketplace.name,
    displayName: marketplace.interface?.displayName ?? marketplace.name,
    path: marketplace.path,
    pluginCount: marketplace.plugins.length,
    isBuiltIn: isBuiltInPluginMarketplace(marketplace.name),
    // listPlugins does not expose configuration or source provenance. Keep
    // destructive/upgrade actions closed until the native contract does.
    isConfigured: false,
    isGit: false,
  }));
}

function resolvePluginAccent(plugin: ProviderPluginDescriptor): string | undefined {
  return plugin.interface?.brandColor?.trim() || undefined;
}

function resolvePluginLogo(plugin: ProviderPluginDescriptor): string | undefined {
  return (
    plugin.interface?.logoUrl?.trim() ||
    plugin.interface?.logo?.trim() ||
    plugin.interface?.logoUrlDark?.trim() ||
    plugin.interface?.logoDark?.trim() ||
    undefined
  );
}

function resolvePluginBrand(plugin: ProviderPluginDescriptor): BrandArtwork | undefined {
  const candidates = [
    plugin.interface?.composerIcon,
    plugin.interface?.displayName,
    plugin.name,
  ].map(normalizeBrandKey);

  for (const candidate of candidates) {
    if (!candidate) continue;
    const knownBrand = KNOWN_BRAND_ARTWORK[candidate];
    if (knownBrand) return knownBrand;
  }

  return undefined;
}

// ── Icon glyphs ────────────────────────────────────────────────────────────
// Codex Desktop renders every card icon inside a 40×40 bordered, transparent
// box with a muted glyph (see the restored `InstalledSkillCard`). Plugins keep
// their own brand logo/color when the marketplace provides one.

function GlyphArtworkImage({
  src,
  loaded,
  onLoad,
  onError,
}: {
  src: string;
  loaded: boolean;
  onLoad: () => void;
  onError: () => void;
}) {
  return (
    <img
      src={src}
      alt=""
      className={
        loaded
          ? "size-full rounded-[2px] object-contain"
          : "pointer-events-none absolute inset-0 size-full rounded-[2px] object-contain opacity-0"
      }
      loading="lazy"
      onLoad={onLoad}
      onError={onError}
    />
  );
}

/** The Codex card icon box: `h-10 w-10 rounded-lg border bg-transparent`. */
function PluginGlyph({
  plugin,
  installed = false,
  artworkCwd,
}: {
  plugin: ProviderPluginDescriptor;
  installed?: boolean;
  artworkCwd?: string | undefined;
}) {
  const accent = resolvePluginAccent(plugin);
  const rawLogo = resolvePluginLogo(plugin);
  const logo = rawLogo ? resolvePluginArtworkUrl({ src: rawLogo, cwd: artworkCwd }) : undefined;
  const brand = resolvePluginBrand(plugin);
  // Remembered per address: a plugin whose files just arrived swaps a missing
  // mirror icon for its own, which must get its chance to load.
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const [loadedLogo, setLoadedLogo] = useState<string | null>(null);
  const logoFailed = logo !== undefined && failedLogo === logo;
  const logoLoaded = logo !== undefined && loadedLogo === logo && !logoFailed;

  const wrapArtwork = (artwork: ReactNode) =>
    installed ? (
      <span
        className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border-[0.5px] border-border bg-background shadow-lg"
        style={accent ? { boxShadow: `0 0 0 0.5px ${accent}25` } : undefined}
      >
        {artwork}
      </span>
    ) : (
      <PluginLibraryCardIconBox
        style={accent ? { boxShadow: `0 0 0 0.5px ${accent}25` } : undefined}
      >
        {artwork}
      </PluginLibraryCardIconBox>
    );

  if (isMossOfficialPlugin(plugin)) {
    return wrapArtwork(<MossLogo className="size-6" />);
  }

  const fallbackArtwork = brand
    ? (() => {
        const BrandIcon = brand.icon;
        return (
          <BrandIcon
            aria-hidden="true"
            className="size-5"
            style={{ color: readableBrandColor(brand.color) ?? "var(--foreground)" }}
          />
        );
      })()
    : (() => {
        const Icon = resolveResourceIcon(
          plugin.interface?.displayName ?? plugin.name,
          plugin.interface?.shortDescription ?? plugin.interface?.longDescription,
          PluginIcon,
        );
        return <Icon aria-hidden="true" className="size-5 text-muted-foreground" />;
      })();

  return wrapArtwork(
    <>
      {!logo || !logoLoaded ? fallbackArtwork : null}
      {logo && !logoFailed ? (
        <GlyphArtworkImage
          src={logo}
          loaded={logoLoaded}
          onLoad={() => setLoadedLogo(logo)}
          onError={() => setFailedLogo(logo)}
        />
      ) : null}
    </>,
  );
}

function SkillGlyph({
  skill,
  artworkCwd,
}: {
  skill: ProviderSkillDescriptor;
  artworkCwd?: string | undefined;
}) {
  // Codex shows a skill's own icon (a file in its folder, or a URL) when it has one.
  const rawIcon = skill.interface?.iconSmallUrl ?? skill.interface?.iconSmall;
  const icon = rawIcon ? resolvePluginArtworkUrl({ src: rawIcon, cwd: artworkCwd }) : undefined;
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const [loadedIcon, setLoadedIcon] = useState<string | null>(null);
  const iconFailed = icon !== undefined && failedIcon === icon;
  const iconLoaded = icon !== undefined && loadedIcon === icon && !iconFailed;
  const Icon = resolveResourceIcon(
    skill.interface?.displayName ?? skill.name,
    skill.interface?.shortDescription ?? skill.description,
    SKILL_FALLBACK_ICON,
  );
  return (
    <PluginLibraryCardIconBox>
      {!icon || !iconLoaded ? (
        <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
      ) : null}
      {icon && !iconFailed ? (
        <GlyphArtworkImage
          src={icon}
          loaded={iconLoaded}
          onLoad={() => setLoadedIcon(icon)}
          onError={() => setFailedIcon(icon)}
        />
      ) : null}
    </PluginLibraryCardIconBox>
  );
}

function McpGlyph({ server }: { server: ProviderMcpServerDescriptor }) {
  const Icon = resolveResourceIcon(server.name, server.command ?? server.url, MCP_FALLBACK_ICON);
  return (
    <PluginLibraryCardIconBox>
      <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
    </PluginLibraryCardIconBox>
  );
}

// ── UI controls ────────────────────────────────────────────────────────────

function EmptyPanel({ title, description }: { title: string; description?: string }) {
  return (
    <div className="flex min-h-40 items-center justify-center rounded-xl border border-dashed border-border/60 bg-background/40 px-5 py-6 text-center">
      <div className="max-w-sm space-y-1">
        <p className="text-ui-lg font-medium text-foreground">{title}</p>
        {description ? <p className="text-ui-sm text-muted-foreground">{description}</p> : null}
      </div>
    </div>
  );
}

export function PluginBrowseEmptyState({
  onSignIn,
}: {
  /** Set while the person is signed out of Moss: every catalog needs an account. */
  readonly onSignIn?: (() => void) | undefined;
} = {}) {
  const { t } = useTranslation();

  if (onSignIn) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-between gap-3 text-base text-token-text-secondary"
      >
        <p>{t("skills.appsPage.empty.pluginsSignedOut")}</p>
        <Button variant="outline" size="sm" onClick={onSignIn}>
          {t("sidebar.accountMenu.signIn")}
        </Button>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className="text-base text-token-text-secondary">
      {t("skills.appsPage.empty.plugins")}
    </div>
  );
}

function QueryErrorPanel({
  title,
  error,
  retrying,
  onRetry,
}: {
  title: string;
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const description = pluginLibraryErrorMessage(error) ?? t("plugins.error.description");

  return (
    <div
      role="alert"
      className="flex min-h-40 items-center justify-center rounded-xl border border-destructive/20 bg-destructive/5 px-5 py-6 text-center"
    >
      <div className="flex max-w-sm flex-col items-center gap-3">
        <CircleAlertIcon className="size-5 text-destructive" />
        <div className="space-y-1">
          <p className="text-ui-lg font-medium text-foreground">{title}</p>
          <p className="text-ui-sm text-muted-foreground">{description}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={retrying}
          aria-busy={retrying || undefined}
          onClick={onRetry}
        >
          <RefreshCwIcon className={cn("size-4", retrying && "animate-spin")} />
          {t("plugins.action.retry")}
        </Button>
      </div>
    </div>
  );
}

function InlineWarning({
  children,
  title,
}: {
  children: ReactNode;
  /** The underlying causes, for anyone who hovers to diagnose. */
  title?: string | undefined;
}) {
  return (
    <div
      title={title}
      className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/6 px-3 py-2.5 text-ui-sm text-muted-foreground"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" />
      <div>{children}</div>
    </div>
  );
}

/**
 * What is already listed stays usable while one source is slow or failed: a
 * quiet line says more is on its way, or offers a retry, instead of hiding
 * the page behind a spinner or an error.
 */
function PluginSourcesNotice({
  state,
  retrying,
  onRetry,
}: {
  readonly state: "loading" | "failed";
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      data-testid="plugin-sources-notice"
      className="flex min-h-9 items-center gap-2 rounded-xl bg-foreground/[0.03] px-3 py-1.5 text-ui-sm text-muted-foreground"
    >
      {state === "loading" || retrying ? (
        <Spinner className="size-3.5 shrink-0" />
      ) : (
        <CircleAlertIcon className="size-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1">
        {state === "loading"
          ? t("plugins.catalog.loadingMore")
          : t("plugins.catalog.partialFailed")}
      </span>
      {state === "failed" ? (
        <Button size="xs" variant="ghost" disabled={retrying} onClick={onRetry}>
          {t("plugins.action.retry")}
        </Button>
      ) : null}
    </div>
  );
}

function InstalledStatus({ installed }: { installed: boolean }) {
  if (!installed) return null;
  return (
    <span className="inline-flex size-7 shrink-0 items-center justify-center text-muted-foreground/70">
      <CheckIcon className="size-4" />
    </span>
  );
}

// ── Grid items ─────────────────────────────────────────────────────────────
// Faithful Codex Desktop card: a bordered 112px-min card in a
// `grid gap-2 md:grid-cols-2 xl:grid-cols-3`, with an icon box + title + 2-line
// description up top and a meta/action row pinned to the bottom.

/** Codex card grid — `grid gap-2 md:grid-cols-2 xl:grid-cols-3`. */
function CardGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{children}</div>;
}

function ResourceCard({
  glyph,
  title,
  description,
  badge,
  meta,
  action,
  overflow,
  onOpen,
  domId,
  active = false,
}: {
  glyph: ReactNode;
  title: string;
  description: string;
  badge?: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  overflow?: ReactNode;
  onOpen: () => void;
  domId?: string;
  active?: boolean;
}) {
  return (
    <article
      id={domId}
      data-search-result-active={active || undefined}
      className={cn(
        "group flex min-h-[112px] flex-col justify-between rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-foreground/25 focus-within:border-foreground/25 plugin-library-motion",
        active && "border-foreground/25 ring-1 ring-foreground/20",
      )}
    >
      <button
        type="button"
        aria-label={title}
        onClick={onOpen}
        className="flex min-w-0 flex-1 cursor-interaction items-start gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {glyph}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-ui-lg font-medium text-foreground">{title}</span>
            {badge}
          </div>
          <p
            className="mt-1 line-clamp-2 text-ui-lg text-muted-foreground"
            data-translation-skip="true"
          >
            {description}
          </p>
        </div>
      </button>
      <div className="mt-3 flex min-w-0 items-center justify-between gap-2 text-ui-lg text-muted-foreground">
        <span className="min-w-0 truncate">{meta}</span>
        <div className="flex shrink-0 items-center gap-1">
          {overflow}
          {action}
        </div>
      </div>
    </article>
  );
}

/** Menu item shown in the hover-revealed card overflow, matching Codex. */
interface CardMenuItem {
  readonly key: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly onSelect: () => void;
  readonly danger?: boolean;
}

/**
 * Codex-style card overflow: a "..." trigger hidden until the card is hovered or
 * focused (`invisible opacity-0 group-hover:visible group-hover:opacity-100`).
 * Clicks stop propagation so they never trigger the card's open-detail handler.
 */
function CardOverflowMenu({ items }: { items: ReadonlyArray<CardMenuItem> }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-sm" aria-label={t("plugins.action.moreActions")}>
              <EllipsisIcon className="size-4" />
            </Button>
          }
        />
        <ComposerPickerMenuPopup align="end" className="w-44 min-w-44">
          {items.map((item) => (
            <DropdownMenuItem
              key={item.key}
              onClick={item.onSelect}
              className={cn(item.danger && "text-destructive focus:text-destructive")}
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          ))}
        </ComposerPickerMenuPopup>
      </DropdownMenu>
    </div>
  );
}

/** Codex section: `flex flex-col gap-4` with a muted `opacity-75` header. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="pr-0.5 pl-2 text-ui-lg font-medium text-foreground opacity-75">{title}</div>
      {children}
    </section>
  );
}

/** Source badge shown next to a card title (scope/origin/marketplace). */
function SourceBadge({ label }: { label: string }) {
  return (
    <Badge variant="secondary" className="shrink-0 text-ui-2xs font-medium">
      {label}
    </Badge>
  );
}

/**
 * Faithful Codex plugin row: a BORDERLESS row (`border-none`, hover surface),
 * icon box + name + single-line description, with a "Try in chat" button and a
 * hover-revealed overflow — unlike the bordered skill cards.
 */
function PluginRowAction({
  plugin,
  onEnable,
  onInstall,
  canEnable,
  installing,
}: {
  plugin: ProviderPluginDescriptor;
  onEnable: () => void;
  onInstall: () => void;
  canEnable: boolean;
  installing: boolean;
}) {
  const { t } = useTranslation();
  const canInstall = canInstallPluginToHarness(plugin);
  const action = resolvePluginPrimaryAction(plugin, {
    canTryInChat: true,
    canInstall,
    canEnable,
    pending: installing,
  });

  // Installed rows say so quietly; their "…" menu holds the rest.
  if (action.action === "try") {
    return (
      <span
        className="inline-flex items-center gap-1 px-1.5 text-ui text-muted-foreground"
        data-testid="plugin-row-installed"
      >
        <CheckIcon className="size-3.5" aria-hidden />
        {t("plugins.action.installed")}
      </span>
    );
  }

  // Like installing a small app: 安装, then a spinner while it installs, then 已安装.
  const label =
    action.action === "enable"
      ? t("plugins.action.enableInCodex")
      : installing
        ? t("plugins.action.installing")
        : t("settings.providers.docs.install");
  return (
    <Button
      variant="outline"
      shape="capsule"
      size="xs"
      className="shrink-0 px-3"
      disabled={action.disabled}
      aria-label={label}
      title={label}
      aria-busy={installing || undefined}
      data-testid="plugin-row-install-action"
      onClick={(e) => {
        e.stopPropagation();
        if (action.action === "enable") onEnable();
        else onInstall();
      }}
    >
      {installing ? <Spinner className="size-3.5" /> : null}
      {label}
    </Button>
  );
}

// ── Directory section labels ───────────────────────────────────────────────

type Translate = (key: TranslationKey) => string;

function pluginSectionLabel(
  section: Pick<CodexPluginDirectorySection<unknown>, "kind" | "title">,
  t: Translate,
): string {
  switch (section.kind) {
    case "created":
      return t("plugins.section.createdByYou");
    case "shared":
      return t("plugins.section.sharedWithYou");
    case "official":
      return t("plugins.section.mossOfficial");
    case "apps":
      return t("plugins.section.mossApps");
    case "featured":
      return t("plugins.category.popular");
    case "marketplace":
      return section.title ?? t("plugins.unknown");
    case "category":
      return localizePluginCategory(section.title, t);
  }
}

/** Codex's page breadcrumb ("Plugins › Productivity") in the 46px top bar. */
function PluginLibraryBreadcrumb({
  rootLabel,
  title,
  onBack,
}: {
  rootLabel: string;
  title: string;
  onBack: () => void;
}) {
  return (
    <nav aria-label={rootLabel} className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        onClick={onBack}
        className="no-drag flex h-7 items-center rounded-control px-2 text-ui-lg leading-[18px] font-[445] text-muted-foreground transition-colors hover:bg-[var(--sidebar-accent)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {rootLabel}
      </button>
      <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground/50" />
      <span
        aria-current="page"
        className="no-drag flex h-7 min-w-0 items-center truncate px-1 text-ui-lg leading-[18px] font-[445] text-foreground"
      >
        {title}
      </span>
    </nav>
  );
}

/** Codex marks where a Personal plugin comes from with a small origin glyph. */
function PluginOriginBadge({ entry }: { entry: PluginEntry }) {
  const { format, t } = useTranslation();
  if (entry.bucket !== "personal") return null;
  const label = entry.createdByYou
    ? t("plugins.origin.createdByYou")
    : format("plugins.origin.fromMarketplace", {
        name: entry.marketplaceDisplayName ?? entry.marketplaceName,
      });
  const Icon = entry.createdByYou || entry.sharedWithYou ? CirclePersonIcon : FolderIcon;
  return (
    <span title={label} aria-label={label} role="img" className="flex shrink-0">
      <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
    </span>
  );
}

// ── Main component ─────────────────────────────────────────────────────────

export interface PluginLibraryProps {
  /** Optional shell-owned browse tab, used by the Customize destination sidebar. */
  readonly browseTab?: Extract<LibraryTab, "plugins" | "skills">;
  readonly onBrowseTabChange?: (tab: Extract<LibraryTab, "plugins" | "skills">) => void;
  /** Reports the authoritative installed rows to a shell-owned secondary rail. */
  readonly onInstalledRowsChange?: (rows: readonly MossInstalledPluginRow[]) => void;
  /** Avoid rendering a second browse-tab control when the shell owns it. */
  readonly hideBrowseTabs?: boolean;
  /** Hub/folder-scoped discovery root; defaults to the active project/server cwd. */
  readonly cwd?: string | null;
  /** Renders without page chrome when embedded in a host section (e.g. a group panel). */
  readonly embedded?: boolean;
  /**
   * Settings › Plugins inside the Settings dialog: always the management view, no page
   * frame, no history writes on the screen behind the dialog, and Esc left to the dialog.
   */
  readonly embeddedInSettings?: boolean;
  /** The dialog-owned tab, so a deep link can open Plugins on MCP or Skills. */
  readonly settingsTab?: PluginSettingsTab;
  readonly onSettingsTabChange?: (tab: PluginSettingsTab) => void;
}

const SETTINGS_TAB_TO_MANAGE_TAB = {
  plugins: "plugins",
  apps: "apps",
  mcp: "mcps",
  skills: "skills",
} as const satisfies Record<PluginSettingsTab, string>;

function settingsTabFromManageTab(tab: string): PluginSettingsTab | null {
  const entry = Object.entries(SETTINGS_TAB_TO_MANAGE_TAB).find(([, manage]) => manage === tab);
  return entry ? (entry[0] as PluginSettingsTab) : null;
}

const EMBEDDED_SETTINGS_ROUTE_STATE = { mode: "manage", pluginId: null, settings: true } as const;

function EmbeddedSettingsSurface({ children }: { readonly children: ReactNode }) {
  return <div className="flex min-h-0 flex-col">{children}</div>;
}

export function PluginLibrary({
  browseTab,
  onBrowseTabChange,
  onInstalledRowsChange,
  hideBrowseTabs = false,
  cwd: cwdProp,
  embedded = false,
  embeddedInSettings = false,
  settingsTab,
  onSettingsTabChange,
}: PluginLibraryProps = {}) {
  const { format, locale, t } = useTranslation();
  const connectorCopy = useCallback(
    (english: string) => (locale === "zh-CN" ? translateZhCnPresentationText(english) : english),
    [locale],
  );
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const routeHistoryState = useLocation({ select: (location) => location.state });
  const routeFocusAnchor = useMemo(
    () => readPluginLibraryFocusAnchor(routeHistoryState),
    [routeHistoryState],
  );
  const routeEntrySnapshot = useMemo(
    () => readPluginLibraryEntrySnapshot(routeHistoryState),
    [routeHistoryState],
  );
  const routeManageSnapshot = useMemo(
    () => readPluginLibraryManageSnapshot(routeHistoryState),
    [routeHistoryState],
  );
  const returnToPreviousHistoryEntry = useMemo(
    () => shouldReturnToPreviousPluginLibraryHistoryEntry(routeHistoryState),
    [routeHistoryState],
  );
  const routeState = embeddedInSettings
    ? EMBEDDED_SETTINGS_ROUTE_STATE
    : resolvePluginLibraryRoute(pathname);
  const showManagement = routeState?.mode === "manage";
  const showSettingsManagement = routeState?.settings === true;
  const routePluginId = routeState?.pluginId ?? null;
  const desktopTopBarTrafficLightGutterClassName = useDesktopTopBarTrafficLightGutterClassName();
  const desktopTopBarWindowControlsGutterClassName =
    useDesktopTopBarWindowControlsGutterClassName();
  const firstProject = useStore(useMemo(() => createFirstProjectSelector(), []));
  const { activeProject: focusedProject, activeThread, focusedThreadId } = useFocusedChatContext();
  const activeProject = focusedProject ?? firstProject ?? null;

  const inferredPreferredProvider =
    (activeThread
      ? inferLegacyProviderKindFromModelSelection(activeThread.modelSelection)
      : undefined) ??
    (activeProject?.defaultModelSelection
      ? inferLegacyProviderKindFromModelSelection(activeProject.defaultModelSelection)
      : undefined) ??
    "codex";
  const preferredProvider = isSupportedProviderKind(inferredPreferredProvider)
    ? inferredPreferredProvider
    : "codex";

  const initialEntrySnapshot =
    routeEntrySnapshot?.sourcePath === pathname ? routeEntrySnapshot : null;
  const [selectedProvider, setSelectedProvider] = useState<SupportedProviderKind>(
    isSupportedProviderKind(initialEntrySnapshot?.initialHostId)
      ? initialEntrySnapshot.initialHostId
      : preferredProvider,
  );
  const [selectedTab, setSelectedTab] = useState<LibraryTab>(
    browseTab ?? initialEntrySnapshot?.initialTab ?? "plugins",
  );
  useEffect(() => {
    if (browseTab !== undefined && browseTab !== selectedTab) {
      setSelectedTab(browseTab);
    }
  }, [browseTab, selectedTab]);
  const [activeBucket, setActiveBucket] = useState<LibraryBucket>(
    initialEntrySnapshot?.activeBucket ?? "moss",
  );
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(
    initialEntrySnapshot?.selectedSectionId ?? null,
  );
  const [skillScope, setSkillScope] = useState<SkillScopeGroup>("personal");
  const [detail, setDetail] = useState<ResourceDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [addMarketplaceOpen, setAddMarketplaceOpen] = useState(false);
  const [importPluginsAndSkillsOpen, setImportPluginsAndSkillsOpen] = useState(false);
  const [importKind, setImportKind] = useState<"plugin" | "skill" | "mcp">("plugin");
  const [cliSkillImportOpen, setCliSkillImportOpen] = useState(false);
  const importTriggerRef = useRef<HTMLButtonElement>(null);
  const [pluginAuthSetup, setPluginAuthSetup] = useState<PluginAuthSetup | null>(null);
  const [retainedPluginAuthSession, setRetainedPluginAuthSession] = useState<number | null>(null);
  const [connectingAuthAppId, setConnectingAuthAppId] = useState<string | null>(null);
  const [confirmUninstall, setConfirmUninstall] = useState<ResourceDetail | null>(null);
  const [uninstalling, setUninstalling] = useState(false);
  const uninstallingRef = useRef(false);
  const installingPluginKeysRef = useRef(new Set<string>());
  const updatingPluginKeysRef = useRef(new Set<string>());
  const [installingPluginKeys, setInstallingPluginKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pluginSearch, setPluginSearch] = useState(initialEntrySnapshot?.search.plugins ?? "");
  const [mcpSearch, setMcpSearch] = useState(initialEntrySnapshot?.search.mcp ?? "");
  const [skillSearch, setSkillSearch] = useState(initialEntrySnapshot?.search.skills ?? "");
  const [manageViewState, setManageViewState] = useState<PluginLibraryManageSnapshot>(
    () =>
      (embeddedInSettings ? null : routeManageSnapshot) ?? {
        initialTab: SETTINGS_TAB_TO_MANAGE_TAB[settingsTab ?? "plugins"],
        search: initialEntrySnapshot?.search.plugins ?? "",
        scrollTop: 0,
        focusAnchor: null,
      },
  );
  const [activeSearchResultId, setActiveSearchResultId] = useState<string | null>(null);
  const [updatingAppId, setUpdatingAppId] = useState<string | null>(null);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [connectTarget, setConnectTarget] = useState<AppConnectTarget | null>(null);
  const [pendingRemoveMarketplaceName, setPendingRemoveMarketplaceName] = useState<string | null>(
    null,
  );
  const [pendingUpgradeMarketplaceName, setPendingUpgradeMarketplaceName] = useState<string | null>(
    null,
  );
  const [upgradingAllMarketplaces, setUpgradingAllMarketplaces] = useState(false);
  const restoredFocusAnchorRef = useRef<string | null>(null);
  const hydratedPathRef = useRef(pathname);
  const browseScrollRef = useRef<HTMLDivElement>(null);
  const manageScrollRef = useRef<HTMLDivElement>(null);
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const openAppExternalUrl = useMemo(
    () => createSingleFlightPluginExternalOpener(openPluginExternalUrl),
    [],
  );
  const deferredPluginSearch = useDeferredValue(pluginSearch);
  const deferredMcpSearch = useDeferredValue(mcpSearch);
  const deferredSkillSearch = useDeferredValue(skillSearch);
  const providerThreadId = focusedThreadId;
  const serverConfigQuery = useQuery(serverConfigQueryOptions());
  const { settings } = useAppSettings();
  const serverSettingsQuery = useQuery(serverSettingsQueryOptions());
  const mossInstanceId = codexAccountInstanceId("moss");
  const mossInstance = serverSettingsQuery.data?.providerInstances[mossInstanceId];
  const selectedProviderInstanceId = resolvePluginLibraryProviderInstanceId({
    selectedProvider,
    activeThread,
    standaloneMossInstanceId:
      !activeThread &&
      // firstProject supplies a cwd when no project is focused; it must not
      // replace the managed account of the global Moss plugin destination.
      !focusedProject &&
      activeBucket === "moss" &&
      mossInstance?.driver === "codex" &&
      mossInstance.enabled !== false &&
      mossInstance.config !== null &&
      typeof mossInstance.config === "object" &&
      "managed" in mossInstance.config &&
      mossInstance.config.managed === true
        ? mossInstanceId
        : null,
    fallbackModelSelection:
      activeProject?.defaultModelSelection ??
      serverSettingsQuery.data?.textGenerationModelSelection ??
      null,
  });
  const codexCapabilitiesQuery = useQuery(
    pluginLibraryCapabilitiesQueryOptions(
      "codex",
      selectedProvider === "codex" ? selectedProviderInstanceId : null,
    ),
  );
  const claudeCapabilitiesQuery = useQuery(
    pluginLibraryCapabilitiesQueryOptions(
      "claudeAgent",
      selectedProvider === "claudeAgent" ? selectedProviderInstanceId : null,
    ),
  );
  const cursorCapabilitiesQuery = useQuery(
    pluginLibraryCapabilitiesQueryOptions(
      "cursor",
      selectedProvider === "cursor" ? selectedProviderInstanceId : null,
    ),
  );
  const antigravityCapabilitiesQuery = useQuery(
    pluginLibraryCapabilitiesQueryOptions(
      "antigravity",
      selectedProvider === "antigravity" ? selectedProviderInstanceId : null,
    ),
  );
  const grokCapabilitiesQuery = useQuery(
    pluginLibraryCapabilitiesQueryOptions(
      "grok",
      selectedProvider === "grok" ? selectedProviderInstanceId : null,
    ),
  );
  const devinCapabilitiesQuery = useQuery(
    pluginLibraryCapabilitiesQueryOptions(
      "devin",
      selectedProvider === "devin" ? selectedProviderInstanceId : null,
    ),
  );
  const openCodeCapabilitiesQuery = useQuery(
    pluginLibraryCapabilitiesQueryOptions(
      "opencode",
      selectedProvider === "opencode" ? selectedProviderInstanceId : null,
    ),
  );
  const piCapabilitiesQuery = useQuery(
    pluginLibraryCapabilitiesQueryOptions(
      "pi",
      selectedProvider === "pi" ? selectedProviderInstanceId : null,
    ),
  );
  const selectedCapabilitiesQuery = {
    codex: codexCapabilitiesQuery,
    claudeAgent: claudeCapabilitiesQuery,
    cursor: cursorCapabilitiesQuery,
    antigravity: antigravityCapabilitiesQuery,
    grok: grokCapabilitiesQuery,
    devin: devinCapabilitiesQuery,
    opencode: openCodeCapabilitiesQuery,
    pi: piCapabilitiesQuery,
    hermes: undefined,
    omp: undefined,
    kimi: undefined,
    minimax: undefined,
    zcode: undefined,
  }[selectedProvider];
  const awaitingSelectedCapabilities =
    selectedCapabilitiesQuery !== undefined && selectedCapabilitiesQuery.data === undefined;
  const providerCapabilities = useMemo<Record<SupportedProviderKind, ProviderCapabilities>>(
    () => ({
      codex: {
        plugins: supportsPluginDiscovery(codexCapabilitiesQuery.data),
        skills: supportsSkillDiscovery(codexCapabilitiesQuery.data),
      },
      claudeAgent: {
        plugins: supportsPluginDiscovery(claudeCapabilitiesQuery.data),
        skills: supportsSkillDiscovery(claudeCapabilitiesQuery.data),
      },
      cursor: {
        plugins: supportsPluginDiscovery(cursorCapabilitiesQuery.data),
        skills: supportsSkillDiscovery(cursorCapabilitiesQuery.data),
      },
      antigravity: {
        plugins: supportsPluginDiscovery(antigravityCapabilitiesQuery.data),
        skills: supportsSkillDiscovery(antigravityCapabilitiesQuery.data),
      },
      grok: {
        plugins: supportsPluginDiscovery(grokCapabilitiesQuery.data),
        skills: supportsSkillDiscovery(grokCapabilitiesQuery.data),
      },
      devin: {
        plugins: supportsPluginDiscovery(devinCapabilitiesQuery.data),
        skills: supportsSkillDiscovery(devinCapabilitiesQuery.data),
      },
      opencode: {
        plugins: supportsPluginDiscovery(openCodeCapabilitiesQuery.data),
        skills: supportsSkillDiscovery(openCodeCapabilitiesQuery.data),
      },
      pi: {
        plugins: supportsPluginDiscovery(piCapabilitiesQuery.data),
        skills: supportsSkillDiscovery(piCapabilitiesQuery.data),
      },
      hermes: { plugins: false, skills: false },
      omp: { plugins: false, skills: false },
      kimi: { plugins: false, skills: false },
      minimax: { plugins: false, skills: false },
      zcode: { plugins: false, skills: false },
    }),
    [
      claudeCapabilitiesQuery.data,
      codexCapabilitiesQuery.data,
      cursorCapabilitiesQuery.data,
      antigravityCapabilitiesQuery.data,
      grokCapabilitiesQuery.data,
      devinCapabilitiesQuery.data,
      openCodeCapabilitiesQuery.data,
      piCapabilitiesQuery.data,
    ],
  );

  // Auto-fallback: switch provider when the current plugins/skills tab is
  // unsupported. MCP is a provider-neutral catalog so it never forces a switch.
  useEffect(() => {
    if (selectedTab === "mcp") return;
    // Pending or failed discovery says nothing about the selected host's
    // capabilities. Preserve its account rather than switching on missing data.
    if (awaitingSelectedCapabilities && !settings.disabledProviders.includes(selectedProvider))
      return;
    const supportsTab =
      !settings.disabledProviders.includes(selectedProvider) &&
      (selectedTab === "plugins"
        ? providerCapabilities[selectedProvider].plugins
        : providerCapabilities[selectedProvider].skills);
    if (supportsTab) return;
    const fallbackOrder = (
      selectedTab === "plugins"
        ? DEFAULT_PROVIDER_ORDER
        : [preferredProvider, ...DEFAULT_PROVIDER_ORDER.filter((p) => p !== preferredProvider)]
    ).filter((provider) => !settings.disabledProviders.includes(provider));
    const fallback =
      fallbackOrder.find((provider) =>
        selectedTab === "plugins"
          ? providerCapabilities[provider].plugins
          : providerCapabilities[provider].skills,
      ) ?? null;
    if (fallback) setSelectedProvider(fallback);
  }, [
    awaitingSelectedCapabilities,
    preferredProvider,
    providerCapabilities,
    selectedProvider,
    selectedTab,
    settings.disabledProviders,
  ]);

  // Reset to the default (Moss) bucket whenever the tab changes.
  useEffect(() => {
    if (
      routeEntrySnapshot?.sourcePath === pathname &&
      routeEntrySnapshot.initialTab === selectedTab
    ) {
      return;
    }
    setActiveBucket("moss");
    setSelectedSectionId(null);
  }, [pathname, routeEntrySnapshot, selectedTab]);

  const discoveryCwd = embedded
    ? (cwdProp?.trim() ?? "") || null
    : resolveProviderDiscoveryCwd({
        activeThreadWorktreePath: activeThread?.worktreePath ?? null,
        activeProjectCwd: activeProject?.cwd ?? null,
        serverCwd: serverConfigQuery.data?.cwd ?? null,
      });

  // Where a per-item import writes (`<cwd>/.moss`): the focused project, which the server
  // accepts only by its registered id. Never a bare folder: the Home chat folder and the
  // server's own folder are not registered projects, so the server refuses them. Skills
  // need no project: Settings imports them user-wide (see MossDetectedResourcesSettingsList).
  const importWorkspace = useMemo(
    () =>
      focusedProject?.kind === "project" && focusedProject.cwd.trim()
        ? { cwd: focusedProject.cwd, workspaceId: focusedProject.id }
        : null,
    [focusedProject?.cwd, focusedProject?.id, focusedProject?.kind],
  );

  useEffect(() => {
    setRetainedPluginAuthSession(null);
  }, [discoveryCwd, providerThreadId, selectedProvider, selectedProviderInstanceId]);

  const providerLabel = PROVIDER_DISPLAY_NAMES[selectedProvider];
  const selectedProviderDisabled =
    settings.disabledProviders.includes(selectedProvider) ||
    serverSettingsQuery.data?.providerInstances[selectedProviderInstanceId]?.enabled === false ||
    serverSettingsQuery.data?.providerInstances[selectedProvider]?.enabled === false;
  const canListNativePlugins =
    !selectedProviderDisabled && providerCapabilities[selectedProvider].plugins;
  const canListSkills = !selectedProviderDisabled && providerCapabilities[selectedProvider].skills;
  const canQueryPrimaryPlugins =
    canListNativePlugins ||
    selectedProviderDisabled ||
    (!awaitingSelectedCapabilities && !selectedCapabilitiesQuery?.error);

  const canListOptionalPluginDirectories =
    canListNativePlugins &&
    !(selectedProvider === "codex" && isMossProtectedSourceInstanceId(selectedProviderInstanceId));

  const primaryPluginsQuery = useQuery(
    providerPluginsQueryOptions({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      cwd: discoveryCwd,
      threadId: providerThreadId,
      marketplaceKinds: PRIMARY_PLUGIN_MARKETPLACE_KINDS,
      forceRemoteSync: canListOptionalPluginDirectories,
      forceReload: true,
      catalogLimit: 60,
      enabled: canQueryPrimaryPlugins,
      retry: 1,
    }),
  );
  const workspacePluginsQuery = useQuery(
    providerPluginsQueryOptions({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      cwd: discoveryCwd,
      threadId: providerThreadId,
      marketplaceKinds: WORKSPACE_PLUGIN_MARKETPLACE_KINDS,
      enabled: canListOptionalPluginDirectories,
    }),
  );
  const sharedPluginsQuery = useQuery(
    providerPluginsQueryOptions({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      cwd: discoveryCwd,
      threadId: providerThreadId,
      marketplaceKinds: SHARED_PLUGIN_MARKETPLACE_KINDS,
      enabled: canListOptionalPluginDirectories,
    }),
  );
  const createdPluginsQuery = useQuery(
    providerPluginsQueryOptions({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      cwd: discoveryCwd,
      threadId: providerThreadId,
      marketplaceKinds: CREATED_PLUGIN_MARKETPLACE_KINDS,
      enabled: canListOptionalPluginDirectories,
    }),
  );
  // Codex desktop's own directory: plugin/list without kinds, the whole remote
  // catalog in its categories (plus what each account installed from it).
  const directoryLaneEnabled = canListOptionalPluginDirectories && selectedProvider === "codex";
  const directoryPluginsQuery = useQuery(
    providerPluginsQueryOptions({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      cwd: discoveryCwd,
      threadId: providerThreadId,
      staleTime: PLUGIN_DIRECTORY_STALE_TIME_MS,
      enabled: directoryLaneEnabled,
    }),
  );

  const appsQuery = useQuery(
    providerAppsQueryOptions({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      cwd: discoveryCwd,
      threadId: providerThreadId,
      // Only Codex lists apps (app/list); asking another agent only waits for an error.
      enabled:
        (showManagement ||
          pluginAuthSetup !== null ||
          connectTarget !== null ||
          installingPluginKeys.size > 0) &&
        canListNativePlugins &&
        selectedProvider === "codex",
    }),
  );

  // Apps are plugins, as in Codex: once the server has an app backend, the
  // Moss Apps catalog joins the directory as one more marketplace.
  const appsAccount = useMossImagesAccountBoundary();
  const mossAppsStatusQuery = useQuery(
    mossAppsStatusQueryOptions({
      accountKey: appsAccount.key,
      enabled: !appsAccount.transitioning,
    }),
  );
  const mossAppsReady =
    !appsAccount.transitioning && mossAppsStatusQuery.data?.availability === "ready";
  const mossAppCatalogQuery = useQuery(mossAppCatalogQueryOptions({ enabled: mossAppsReady }));
  const mossAppConnectionsQuery = useQuery(
    mossAppConnectionsQueryOptions({
      enabled: mossAppsReady,
      polling: false,
      accountKey: appsAccount.key,
    }),
  );
  const mossAppToolkits = mossAppCatalogQuery.data?.toolkits ?? NO_MOSS_APP_TOOLKITS;
  const mossAppConnections = mossAppsReady
    ? (mossAppConnectionsQuery.data?.connections ?? NO_MOSS_APP_CONNECTIONS)
    : NO_MOSS_APP_CONNECTIONS;
  // Regional connector presets join Moss Apps for the account's region only:
  // mainland China presets need a phone sign-in (the server checks it too).
  const phoneSessionQuery = useQuery(serverMossAccountSessionQueryOptions());
  const connectorRegion = phoneSessionQuery.data?.authenticated === true ? "cn" : "global";
  const mcpConnectorsQuery = useQuery({
    ...mcpConnectorsQueryOptions(),
    enabled: connectorRegion === "cn",
  });
  const mcpConnectors = mcpConnectorsQuery.data ?? NO_MCP_CONNECTORS;
  const servicePluginsQuery = useQuery(
    mossServicePluginsQueryOptions({ enabled: connectorRegion === "cn" }),
  );
  const installedServicePlugins = useMemo(
    () => new Set(servicePluginsQuery.data?.installed ?? []),
    [servicePluginsQuery.data],
  );
  // The service plugin list sits under the Connectors key, so this refreshes both.
  const refreshServicePlugins = () =>
    queryClient.invalidateQueries({ queryKey: MCP_CONNECTORS_QUERY_KEY });
  const mossGuideInstalled = isMossGuidePluginInstalled(serverSettingsQuery.data);
  const mossDeveloperInstalled = isMossDeveloperPluginInstalled(serverSettingsQuery.data);
  const [connectorConnectTarget, setConnectorConnectTarget] = useState<McpConnectorTarget | null>(
    null,
  );
  const [mossAppConnectTarget, setMossAppConnectTarget] = useState<MossAppConnectTarget | null>(
    null,
  );
  const pluginDetailQuery = useQuery(
    providerReadPluginQueryOptions({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      marketplacePath: detail?.kind === "plugin" ? detail.marketplacePath : null,
      remoteMarketplaceName: detail?.kind === "plugin" ? detail.remoteMarketplaceName : null,
      pluginName: detail?.kind === "plugin" ? detail.plugin.name : "__none__",
      cwd: discoveryCwd,
      threadId: providerThreadId,
      enabled:
        detailOpen &&
        detail?.kind === "plugin" &&
        !isMossHostManagedPlugin(detail.plugin) &&
        canQueryPrimaryPlugins,
    }),
  );
  const mossAppDetail = useMemo(() => {
    if (detail?.kind !== "plugin") return null;
    if (isMossOfficialPlugin(detail.plugin)) {
      return mossGuidePluginDetail(mossGuideInstalled, locale);
    }
    const officialFallbackDetail = mossOfficialFallbackPluginDetail(
      isMossDeveloperPlugin(detail.plugin)
        ? { ...detail.plugin, installed: mossDeveloperInstalled, enabled: mossDeveloperInstalled }
        : detail.plugin,
      locale,
    );
    if (officialFallbackDetail) {
      return officialFallbackDetail;
    }
    const servicePlugin = mossServicePluginFromPluginId(detail.plugin.id);
    if (servicePlugin) {
      return mossServicePluginDetail(
        servicePlugin,
        installedServicePlugins.has(servicePlugin.id),
        connectorCopy,
      );
    }
    const slug = mossAppSlugFromPluginId(detail.plugin.id);
    const toolkit = slug ? mossAppToolkits.find((candidate) => candidate.slug === slug) : undefined;
    return toolkit
      ? mossAppPluginDetail(toolkit, activeMossAppConnection(mossAppConnections, toolkit.slug))
      : null;
  }, [
    connectorCopy,
    detail,
    installedServicePlugins,
    locale,
    mossAppConnections,
    mossAppToolkits,
    mossDeveloperInstalled,
    mossGuideInstalled,
  ]);
  const nativePluginDetail = pluginDetailQuery.data?.plugin;
  const activePluginDetail = useMemo(() => {
    if (mossAppDetail) return mossAppDetail;
    if (!nativePluginDetail || !isMossPluginCatalogPlugin(nativePluginDetail.summary)) {
      return nativePluginDetail;
    }
    const summary = withMossPluginCatalogPresentation(nativePluginDetail.summary, locale);
    return {
      ...nativePluginDetail,
      summary,
      description: summary.interface?.longDescription ?? null,
    };
  }, [locale, mossAppDetail, nativePluginDetail]);
  const activePluginDetailLoading = mossAppDetail ? false : pluginDetailQuery.isFetching;
  // A connect or disconnect settles outside this page; keep its install state live.
  useEffect(() => {
    if (!mossAppDetail || detail?.kind !== "plugin") return;
    if (mossAppDetail.summary.installed === detail.plugin.installed) return;
    setDetail({ ...detail, plugin: mossAppDetail.summary });
  }, [detail, mossAppDetail]);

  const mcpQuery = useQuery(
    providerMcpQueryOptions({
      provider: selectedProvider,
      cwd: discoveryCwd,
      threadId: providerThreadId,
    }),
  );

  const skillsQuery = useQuery({
    ...providerSkillsQueryOptions({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      cwd: discoveryCwd,
      threadId: providerThreadId,
      enabled: canListSkills && discoveryCwd !== null,
      includeDisabled: true,
    }),
    retry: 1,
  });

  const mcpServers = useMemo(() => mcpQuery.data?.servers ?? [], [mcpQuery.data?.servers]);

  const disabledSkillNames = useMemo(
    () =>
      new Set(
        (serverSettingsQuery.data?.skills.disabled ?? []).map((name) => settingsSkillNameKey(name)),
      ),
    [serverSettingsQuery.data?.skills.disabled],
  );
  const discoveredSkills = useMemo(
    () =>
      (skillsQuery.data?.skills ?? []).map((skill) => ({
        ...skill,
        enabled: skill.enabled && !disabledSkillNames.has(settingsSkillNameKey(skill.name)),
      })),
    [skillsQuery.data?.skills, disabledSkillNames],
  );

  // React Query intentionally retains the last successful payload when a
  // refetch fails. Optional directory shards are not authoritative, so using
  // that retained payload after an error would silently present stale remote
  // rows as current. Keep primary truth usable, but fail closed per optional
  // shard and surface the degraded state below.
  const workspacePluginsData = workspacePluginsQuery.isError
    ? undefined
    : workspacePluginsQuery.data;
  const sharedPluginsData = sharedPluginsQuery.isError ? undefined : sharedPluginsQuery.data;
  const createdPluginsData = createdPluginsQuery.isError ? undefined : createdPluginsQuery.data;
  const directoryPluginsData = directoryPluginsQuery.isError
    ? undefined
    : directoryPluginsQuery.data;

  const nativePluginEntries = useMemo<PluginEntry[]>(
    () =>
      // Moss's catalog copy names and describes its plugins in the page's language.
      withMossPluginCatalogEntryPresentation(
        uniquePluginEntries(
          withRemotePluginDirectory(
            [
              ...providerPluginDirectoryEntries({
                result: primaryPluginsQuery.data,
                provenance: "local-or-vertical",
              }),
              ...providerPluginDirectoryEntries({
                result: workspacePluginsData,
                provenance: "workspace-directory",
              }),
              ...providerPluginDirectoryEntries({
                result: sharedPluginsData,
                provenance: "shared-with-me",
              }),
              ...providerPluginDirectoryEntries({
                result: createdPluginsData,
                provenance: "created-by-me-remote",
              }),
            ],
            providerPluginDirectoryEntries({
              result: directoryPluginsData,
              provenance: "remote-directory",
            }),
          ),
        ),
        locale,
      ),
    [
      createdPluginsData,
      directoryPluginsData,
      locale,
      primaryPluginsQuery.data,
      sharedPluginsData,
      workspacePluginsData,
    ],
  );
  const signedOutOfMoss = mossAppsStatusQuery.data?.availability === "authentication-required";
  const remoteMarketplaceEntries = useMemo<PluginEntry[]>(
    () => mossRemoteCatalogEntriesToDirectory(primaryPluginsQuery.data?.catalog, locale),
    [locale, primaryPluginsQuery.data?.catalog],
  );
  const listsMossPluginCatalogInNative = nativePluginEntries.some((entry) =>
    isMossPluginCatalogPlugin(entry.plugin),
  );
  const mossCatalogFallback = useMemo<PluginEntry[]>(
    () =>
      !canListNativePlugins && !signedOutOfMoss && !listsMossPluginCatalogInNative
        ? mossPluginCatalogFallbackEntries(locale)
        : [],
    [canListNativePlugins, listsMossPluginCatalogInNative, locale, signedOutOfMoss],
  );
  const hasOtherPluginDirectoryEntries =
    nativePluginEntries.length > 0 ||
    mossCatalogFallback.length > 0 ||
    remoteMarketplaceEntries.length > 0 ||
    mossAppToolkits.length > 0 ||
    connectorRegion === "cn";
  const showMossGuideInDirectory = !signedOutOfMoss && hasOtherPluginDirectoryEntries;
  const nativePluginIdSet = useMemo(
    () => new Set(nativePluginEntries.map((entry) => entry.plugin.id)),
    [nativePluginEntries],
  );
  const mossOfficialBuiltInFallback = useMemo<PluginEntry[]>(
    () =>
      showMossGuideInDirectory
        ? mossOfficialDefaultPluginFallbackEntries(locale, nativePluginIdSet, {
            mossDeveloperInstalled,
          })
        : [],
    [locale, mossDeveloperInstalled, nativePluginIdSet, showMossGuideInDirectory],
  );
  const pluginEntries = useMemo<PluginEntry[]>(
    () =>
      uniquePluginEntries([
        ...(showMossGuideInDirectory
          ? [mossGuidePluginDirectoryEntry(mossGuideInstalled, locale)]
          : []),
        ...mossOfficialBuiltInFallback,
        ...nativePluginEntries,
        ...mossCatalogFallback,
        ...remoteMarketplaceEntries,
        ...mossServicePluginDirectoryEntries({
          region: connectorRegion,
          installed: installedServicePlugins,
          copy: connectorCopy,
        }),
        ...mossAppDirectoryEntries({
          toolkits: mossAppToolkits,
          connections: mossAppConnections,
        }),
      ]),
    [
      connectorCopy,
      connectorRegion,
      installedServicePlugins,
      locale,
      mossAppConnections,
      mossAppToolkits,
      mossCatalogFallback,
      mossGuideInstalled,
      mossOfficialBuiltInFallback,
      nativePluginEntries,
      remoteMarketplaceEntries,
      showMossGuideInDirectory,
    ],
  );
  // Moss's plugin catalog features its own picks wherever listed or surfaced by fallback.
  const listsMossPluginCatalog = listsMossPluginCatalogInNative || mossCatalogFallback.length > 0;
  const pluginFeaturedIds = useMemo(
    () => [
      ...new Set([
        ...(directoryPluginsData?.featuredPluginIds ?? []),
        ...(primaryPluginsQuery.data?.featuredPluginIds ?? []),
        ...(listsMossPluginCatalog ? MOSS_PLUGIN_CATALOG_FEATURED_PLUGIN_IDS : []),
        ...(workspacePluginsData?.featuredPluginIds ?? []),
        ...(sharedPluginsData?.featuredPluginIds ?? []),
        ...(createdPluginsData?.featuredPluginIds ?? []),
      ]),
    ],
    [
      createdPluginsData?.featuredPluginIds,
      directoryPluginsData?.featuredPluginIds,
      listsMossPluginCatalog,
      primaryPluginsQuery.data?.featuredPluginIds,
      sharedPluginsData?.featuredPluginIds,
      workspacePluginsData?.featuredPluginIds,
    ],
  );
  // Optional directory shards can be slow or unavailable for an account. They
  // must not hold the authoritative local catalog in a skeleton state.
  //
  // "Loading" means a read is actually on its way. A listing that is switched off (its
  // agent's capabilities never answered) keeps its empty placeholder forever; showing
  // that as loading left Settings › Plugins on 「正在加载…」 for minutes (acceptance
  // 2026-11-11). Until capabilities answer, their own read is what is loading.
  const capabilitiesLoading =
    awaitingSelectedCapabilities && selectedCapabilitiesQuery?.isFetching === true;
  const capabilitiesError =
    awaitingSelectedCapabilities && !capabilitiesLoading
      ? (selectedCapabilitiesQuery?.error ?? null)
      : null;
  const pluginsLoading = canListNativePlugins
    ? primaryPluginsQuery.isLoading ||
      (primaryPluginsQuery.isPlaceholderData && primaryPluginsQuery.isFetching)
    : !selectedProviderDisabled && capabilitiesLoading;
  // Moss's own sections can be on screen before the CLI's listing answers (a
  // cold start) or after it fails; the rest of the page then says so calmly.
  const nativeListingSettled = !pluginsLoading && !primaryPluginsQuery.error;
  const pluginSourcesNotice: "loading" | "failed" | null =
    canListNativePlugins && pluginEntries.length > 0 && !nativeListingSettled
      ? pluginsLoading
        ? "loading"
        : "failed"
      : null;
  const pluginsFetching =
    primaryPluginsQuery.isFetching ||
    workspacePluginsQuery.isFetching ||
    sharedPluginsQuery.isFetching ||
    createdPluginsQuery.isFetching ||
    directoryPluginsQuery.isFetching;
  // Only the local/vertical shard is authoritative for native plugin
  // mutations. Optional directory shards commonly require separate auth; a
  // failure there must not replace a usable primary catalog with a fatal page.
  const pluginsError = canListNativePlugins
    ? (primaryPluginsQuery.error ?? capabilitiesError)
    : capabilitiesError;
  const pluginLoadErrors = [
    ...(primaryPluginsQuery.data?.marketplaceLoadErrors ?? []),
    ...(workspacePluginsData?.marketplaceLoadErrors ?? []),
    ...(sharedPluginsData?.marketplaceLoadErrors ?? []),
    ...(createdPluginsData?.marketplaceLoadErrors ?? []),
  ];
  // A marketplace file that failed to load is named with its path; a CLI's
  // whole listing failing (timed out, signed out) is an unavailable source.
  const pluginMarketplaceLoadErrors = pluginLoadErrors.filter(
    (error) => !isProviderPluginListingLoadError(error),
  );
  const pluginRemoteSyncCauses = [
    primaryPluginsQuery.data?.remoteSyncError,
    workspacePluginsData?.remoteSyncError,
    sharedPluginsData?.remoteSyncError,
    createdPluginsData?.remoteSyncError,
    pluginLibraryErrorMessage(workspacePluginsQuery.error),
    pluginLibraryErrorMessage(sharedPluginsQuery.error),
    pluginLibraryErrorMessage(createdPluginsQuery.error),
    pluginLibraryErrorMessage(directoryPluginsQuery.error),
    mossAppCatalogQuery.error ? mossAppsErrorMessage(mossAppCatalogQuery.error, locale) : null,
    ...[...pluginLoadErrors, ...(directoryPluginsData?.marketplaceLoadErrors ?? [])]
      .filter(isProviderPluginListingLoadError)
      .filter((error) => !(signedOutOfMoss && isSignInRequiredPluginListingError(error)))
      .map((error) => error.message),
  ].filter((message): message is string => Boolean(message));
  // A source failing (a CLI still starting, a lane needing its own sign-in) is
  // named in words; the adapter's raw cause stays in the warning's tooltip.
  const pluginRemoteSyncErrors = pluginRemoteSyncCauses.map((message) =>
    message === MOSS_LOCAL_PLUGIN_REMOTE_AUTH_WARNING
      ? t("plugins.warning.openAiRemoteAuth")
      : t("plugins.warning.sourcesUnavailable"),
  );
  const pluginRemoteSyncDetails = [...new Set(pluginRemoteSyncCauses)].join("\n");
  const reReadPlugins = (): Promise<PluginCatalogSnapshot> =>
    readPrimaryPluginCatalog({
      invalidate: () =>
        queryClient.invalidateQueries({
          queryKey: pluginLibraryDiscoveryQueryKeys.pluginsForProvider(selectedProvider),
          refetchType: "none",
        }),
      readPrimary: async () => {
        const result = await primaryPluginsQuery.refetch();
        if (result.isError) throw result.error;
        if (!result.data) throw new Error("plugin/list did not return authoritative state.");
        return result.data;
      },
      refreshOptional: [
        ...(canListOptionalPluginDirectories
          ? [
              () => workspacePluginsQuery.refetch(),
              () => sharedPluginsQuery.refetch(),
              () => createdPluginsQuery.refetch(),
              ...(directoryLaneEnabled ? [() => directoryPluginsQuery.refetch()] : []),
            ]
          : []),
        // Moss Apps is one more source: Refresh re-reads it with the CLI's lanes.
        ...(mossAppsReady
          ? [() => mossAppCatalogQuery.refetch(), () => mossAppConnectionsQuery.refetch()]
          : []),
      ],
    });
  const refetchApps = appsQuery.refetch;
  const reReadApps = useCallback(async (): Promise<readonly ProviderAppInfo[]> => {
    await queryClient.invalidateQueries({
      queryKey: pluginLibraryDiscoveryQueryKeys.appsForProvider(selectedProvider),
      refetchType: "none",
    });
    const result = await refetchApps();
    if (result.isError) throw result.error;
    if (!result.data) throw new Error("app/list did not return authoritative state.");
    return result.data;
  }, [queryClient, refetchApps, selectedProvider]);

  const installedPluginEntries = useMemo(
    () =>
      installedPluginDirectoryEntries(pluginEntries).filter(
        (entry) => !isCodexManagedPlugin(entry),
      ),
    [pluginEntries],
  );
  // Connected regional connectors are listed with the user's connected apps.
  // Their key is the plugin id ("amap@moss-connector-apps"), which no hosted
  // toolkit slug can collide with.
  const connectedMossApps = useMemo(
    () => [
      ...pluginEntries.flatMap((entry) =>
        isMossServicePlugin(entry.plugin) && entry.plugin.installed
          ? [
              {
                slug: entry.plugin.id,
                name: entry.plugin.interface?.displayName ?? entry.plugin.name,
                description: entry.plugin.interface?.shortDescription ?? "",
                logoUrl: entry.plugin.interface?.logoUrl ?? null,
              },
            ]
          : [],
      ),
      ...mossAppToolkits.flatMap((toolkit) =>
        activeMossAppConnection(mossAppConnections, toolkit.slug)
          ? [
              {
                slug: toolkit.slug,
                name: toolkit.name,
                description: toolkit.description,
                logoUrl: toolkit.logoUrl,
              },
            ]
          : [],
      ),
    ],
    [mossAppConnections, mossAppToolkits, pluginEntries],
  );
  const mossAppResource = (slug: string): Extract<ResourceDetail, { kind: "plugin" }> | null => {
    const entry = pluginEntries.find(
      (candidate) =>
        candidate.plugin.id === mossAppPluginId(slug) ||
        (isMossServicePlugin(candidate.plugin) && candidate.plugin.id === slug),
    );
    return entry
      ? {
          kind: "plugin",
          plugin: entry.plugin,
          marketplaceName: entry.marketplaceName,
          marketplacePath: entry.marketplacePath,
          remoteMarketplaceName: entry.remoteMarketplaceName,
        }
      : null;
  };
  const managedApps = useMemo(
    () => (appsQuery.data ?? []).filter((app) => app.isAccessible),
    [appsQuery.data],
  );
  const selectedApp = useMemo(
    () =>
      selectedAppId === null
        ? null
        : ((appsQuery.data ?? []).find((app) => app.id === selectedAppId) ?? null),
    [appsQuery.data, selectedAppId],
  );
  const appConnectorContext = useMemo(
    () => ({
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      ...(discoveryCwd ? { cwd: discoveryCwd } : {}),
      ...(providerThreadId ? { threadId: providerThreadId } : {}),
    }),
    [discoveryCwd, providerThreadId, selectedProvider, selectedProviderInstanceId],
  );
  const loadAppTools = useCallback(
    async (app: ProviderAppInfo) =>
      (await ensureNativeApi().provider.readAppTools({ ...appConnectorContext, appId: app.id }))
        .tools,
    [appConnectorContext],
  );
  const readAppConnector = useCallback(
    async (app: AppConnectTarget) =>
      (
        await ensureNativeApi().provider.readAppConnector({
          ...appConnectorContext,
          appId: app.id,
        })
      ).connector,
    [appConnectorContext],
  );
  const readAppConnectorTerms = useCallback(
    async (app: AppConnectTarget) =>
      (
        await ensureNativeApi().provider.readAppConnectorTerms({
          ...appConnectorContext,
          appId: app.id,
        })
      ).terms,
    [appConnectorContext],
  );
  const startAppConnection = useCallback(
    async (input: {
      readonly callbackUrl: string;
      readonly postAuthUrl: string;
      readonly reauthentication: null;
    }) => {
      if (!connectTarget) throw new Error("Expected an app connection target.");
      return ensureNativeApi().provider.startAppConnection({
        ...appConnectorContext,
        appId: connectTarget.id,
        ...input,
      });
    },
    [appConnectorContext, connectTarget],
  );
  const reconcilePluginAuthSetup = useCallback((apps: readonly ProviderAppInfo[]) => {
    setRetainedPluginAuthSession(null);
    setPluginAuthSetup((current) => {
      if (!current) return null;
      const nextApps = reconcileRequiredPluginApps(current.apps, apps);
      if (nextApps.every((app) => app.status === "connected")) return null;
      return { ...current, apps: nextApps };
    });
  }, []);
  const handleAppConnected = useCallback(async () => {
    const apps = await reReadApps();
    reconcilePluginAuthSetup(apps);
  }, [reReadApps, reconcilePluginAuthSetup]);

  const handlePluginAppConnectionFailed = useCallback((appId: string) => {
    setRetainedPluginAuthSession(null);
    setPluginAuthSetup((current) =>
      current?.mode === "multiple"
        ? {
            ...current,
            apps: current.apps.map((app) =>
              app.id === appId && app.status === "opened"
                ? { ...app, status: "pending" as const }
                : app,
            ),
          }
        : null,
    );
  }, []);

  const handleAppConnectDialogOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen) return;
    setConnectTarget(null);
    setConnectingAuthAppId(null);
    setPluginAuthSetup((current) =>
      current?.mode === "multiple"
        ? {
            ...current,
            apps: current.apps.map((app) =>
              app.status === "launching" ? { ...app, status: "pending" as const } : app,
            ),
          }
        : null,
    );
  }, []);

  const connectorOAuthBridge =
    typeof window === "undefined"
      ? undefined
      : ((
          window as Window & {
            moss?: {
              connectorOAuth?: NonNullable<typeof window.desktopBridge>["connectorOAuth"];
            };
          }
        ).moss?.connectorOAuth ?? window.desktopBridge?.connectorOAuth);
  const pluginAuthAttemptSession = pluginAuthSetup?.sessionId ?? retainedPluginAuthSession;
  const pluginAuthAttemptScope =
    pluginAuthAttemptSession !== null
      ? JSON.stringify([selectedProvider, discoveryCwd, providerThreadId, pluginAuthAttemptSession])
      : null;
  const completeAppConnection = useCallback(
    async (fullRedirectUrl: string) => {
      await ensureNativeApi().provider.completeAppConnection({
        ...appConnectorContext,
        fullRedirectUrl,
      });
    },
    [appConnectorContext],
  );
  const handlePluginAppConnectionFailure = usePluginAppConnectionFailureToast();
  const registerOpenedPluginAppConnection = usePluginAuthCallbackRecovery({
    bridge: connectorOAuthBridge,
    attemptScope: pluginAuthAttemptScope,
    completeAppConnection,
    reReadApps,
    onAppsRead: reconcilePluginAuthSetup,
    onAppConnectionFailed: handlePluginAppConnectionFailed,
    onFailure: handlePluginAppConnectionFailure,
  });
  const handleAppConnectionOpened = useCallback(
    (connection: AppConnectionOpened) => {
      if (pluginAuthSetup) {
        const retainedSession = retainedPluginAuthSessionId({
          mode: pluginAuthSetup.mode,
          sessionId: pluginAuthSetup.sessionId,
          redirectUrl: connection.redirectUrl,
        });
        if (retainedSession !== null) setRetainedPluginAuthSession(retainedSession);
      }
      setPluginAuthSetup((current) =>
        current
          ? {
              ...current,
              apps: current.apps.map((app) =>
                app.id === connection.appId ? { ...app, status: "opened" as const } : app,
              ),
            }
          : null,
      );
      registerOpenedPluginAppConnection(connection);
    },
    [pluginAuthSetup, registerOpenedPluginAppConnection],
  );
  const managedMarketplacesList = useMemo<ManagedMarketplace[]>(
    () =>
      managedMarketplaces(primaryPluginsQuery.data).filter((marketplace) => !marketplace.isBuiltIn),
    [primaryPluginsQuery.data],
  );
  const routePluginEntry = useMemo(
    () =>
      routePluginId === null
        ? null
        : (pluginEntries.find((candidate) => candidate.plugin.id === routePluginId) ?? null),
    [pluginEntries, routePluginId],
  );
  const routePluginViewState = resolvePluginDetailRouteViewState({
    pluginId: routePluginId,
    isLoading:
      pluginsLoading ||
      (routePluginId !== null &&
        mossAppSlugFromPluginId(routePluginId) !== null &&
        (mossAppsStatusQuery.isPending || (mossAppsReady && mossAppCatalogQuery.isPending))),
    error: pluginsError,
    found: routePluginEntry !== null,
  });

  // ── Source buckets (Moss / By your workspace / Personal) ────────────────
  // Which buckets actually contain items on the current tab, so empty buckets
  // aren't offered (Codex hides directory tabs with no plugins).
  const availableBuckets = useMemo<ReadonlySet<LibraryBucket>>(() => {
    const set = new Set<LibraryBucket>();
    if (selectedTab === "plugins") {
      for (const entry of pluginEntries) {
        set.add(entry.bucket);
      }
    } else if (selectedTab === "skills") {
      for (const skill of discoveredSkills) set.add(skillBucket(skill));
    }
    return set;
  }, [selectedTab, pluginEntries, discoveredSkills]);

  // Snap to a populated bucket if the active one is empty (keeps the view useful
  // while still defaulting to Moss). Codex lands on Public: until the lanes that
  // fill it have answered, an empty Public only means "still loading".
  // The skills query seeds an empty placeholder; until its first answer that is
  // "loading", not "no skills".
  // As with plugins: only a read on its way is "loading", never a switched-off one.
  const skillsQueryEnabled = canListSkills && discoveryCwd !== null;
  const skillsLoading = skillsQueryEnabled
    ? skillsQuery.isLoading || (skillsQuery.isPlaceholderData && skillsQuery.isFetching)
    : capabilitiesLoading;
  const skillsError = skillsQuery.error ?? capabilitiesError;
  // The skills list has answered, so a missing creator really is missing.
  const skillsSettled =
    skillsQueryEnabled && skillsQuery.status === "success" && !skillsQuery.isPlaceholderData;
  const bucketsSettled =
    selectedTab === "plugins"
      ? !pluginsLoading && !(directoryLaneEnabled && directoryPluginsQuery.isPlaceholderData)
      : !skillsLoading;
  useEffect(() => {
    if (!bucketsSettled) return;
    if (availableBuckets.size > 0 && !availableBuckets.has(activeBucket)) {
      const next = LIBRARY_BUCKETS.find((bucket) => availableBuckets.has(bucket.id));
      if (next) setActiveBucket(next.id);
    }
  }, [availableBuckets, activeBucket, bucketsSettled]);

  // ── Filtered lists ─────────────────────────────────────────────────────
  const filteredPluginEntries = useMemo(() => {
    // What Codex ships and manages itself (its bundles, default installs) is not
    // a directory item there; its pages stay reachable by id.
    const bySource = pluginEntries.filter(
      (entry) => entry.bucket === activeBucket && !isCodexManagedPlugin(entry),
    );
    const q = normalizeProviderDiscoveryText(deferredPluginSearch);
    if (!q) return bySource;
    return rankProviderDiscoveryItems(bySource, q, (entry) =>
      buildPluginSearchFields(entry.plugin),
    );
  }, [deferredPluginSearch, pluginEntries, activeBucket]);
  // Signed out with nothing to list (no search typed): a sign-in, not an empty result.
  const showSignedOutPluginsState =
    signedOutOfMoss && !deferredPluginSearch.trim() && filteredPluginEntries.length === 0;
  const showMossAppsNotice =
    selectedTab === "plugins" &&
    !appsAccount.transitioning &&
    !showSignedOutPluginsState &&
    Boolean(mossAppsStatusQuery.data || mossAppsStatusQuery.isError);
  // The offline line carries its own 重试, so the toolbar refresh steps aside while it shows.
  const mossAppsOfflineLineShown =
    showMossAppsNotice &&
    (mossAppsStatusQuery.data?.availability ?? "unavailable") === "unavailable";

  const filteredMcpServers = useMemo(() => {
    const q = normalizeProviderDiscoveryText(deferredMcpSearch);
    if (!q) return mcpServers;
    const needle = q.toLowerCase();
    return mcpServers.filter(
      (server) =>
        server.name.toLowerCase().includes(needle) ||
        (server.command ?? "").toLowerCase().includes(needle) ||
        (server.url ?? "").toLowerCase().includes(needle),
    );
  }, [deferredMcpSearch, mcpServers]);

  // Codex's Skills page lists standalone skills; a plugin's own skills live on
  // that plugin's page.
  const standaloneSkills = useMemo(
    () => discoveredSkills.filter((skill) => !isPluginBundledSkill(skill)),
    [discoveredSkills],
  );
  const filteredSkills = useMemo(() => {
    const q = normalizeProviderDiscoveryText(deferredSkillSearch);
    if (!q) return standaloneSkills;
    return rankProviderDiscoveryItems(standaloneSkills, q, buildSkillSearchFields);
  }, [deferredSkillSearch, standaloneSkills]);
  // Settings › Plugins › Skills manages the user's own skills; system skills
  // are not theirs to switch off.
  const manageableSkills = useMemo(
    () => standaloneSkills.filter((skill) => skillScopeGroup(skill) === "personal"),
    [standaloneSkills],
  );

  // Codex skills browse (Helios shot 14): a "Personal / System" scope tab pair
  // filters the lower list; the Installed grid above always shows every
  // discovered skill. Skills use their own scope grouping instead of the
  // plugin source buckets.
  const scopedSkills = useMemo(
    () => filteredSkills.filter((skill) => skillScopeGroup(skill) === skillScope),
    [filteredSkills, skillScope],
  );

  const pluginDirectorySections = useMemo(
    () =>
      sectionCodexPluginDirectory({
        entries: filteredPluginEntries,
        featuredPluginIds: pluginFeaturedIds,
        categoryOrder: CODEX_DIRECTORY_CATEGORY_ORDER,
        layout: activeBucket === "personal" ? "marketplaces" : "categories",
      }),
    [activeBucket, filteredPluginEntries, pluginFeaturedIds],
  );

  const pluginCategoryTabs = useMemo(
    () => [
      { id: PLUGIN_CATEGORY_ALL, label: t("plugins.category.all") },
      ...pluginDirectorySections
        .filter(isBrowsablePluginDirectorySection)
        .map((section) => ({ id: section.id, label: pluginSectionLabel(section, t) })),
    ],
    [pluginDirectorySections, t],
  );

  const visiblePluginDirectorySections = useMemo(
    () => filterPluginDirectorySections(pluginDirectorySections, selectedSectionId),
    [pluginDirectorySections, selectedSectionId],
  );
  // A selected section is Codex's category page ("Popular", "Productivity"):
  // the page title becomes the category and the top bar gains a breadcrumb.
  const selectedPluginSection =
    selectedTab === "plugins" && selectedSectionId !== null
      ? (visiblePluginDirectorySections[0] ?? null)
      : null;

  const pluginSearchResults = useMemo(
    () =>
      visiblePluginDirectorySections.flatMap((section) =>
        section.entries.map((entry) => ({
          id: pluginSearchResultId(section.id, entry),
          entry,
        })),
      ),
    [visiblePluginDirectorySections],
  );
  const mcpSearchResults = useMemo(
    () => filteredMcpServers.map((server) => ({ id: mcpSearchResultId(server), server })),
    [filteredMcpServers],
  );
  const skillSearchResults = useMemo(
    () => filteredSkills.map((skill) => ({ id: skillSearchResultId(skill), skill })),
    [filteredSkills],
  );

  useEffect(() => {
    if (
      selectedSectionId !== null &&
      !pluginDirectorySections.some((section) => section.id === selectedSectionId)
    ) {
      setSelectedSectionId(null);
    }
  }, [pluginDirectorySections, selectedSectionId]);

  // ── Detail + create handlers ───────────────────────────────────────────
  const captureCurrentEntrySnapshot = useCallback(
    (focusAnchor?: PluginLibraryFocusAnchor | null): PluginLibraryEntrySnapshot => {
      const scrollContainer =
        routePluginId !== null
          ? detailScrollRef.current
          : showManagement
            ? manageScrollRef.current
            : browseScrollRef.current;
      return {
        sourcePath: pathname,
        initialHostId: selectedProvider,
        initialTab: selectedTab,
        activeBucket,
        selectedSectionId,
        search: {
          plugins: pluginSearch,
          mcp: mcpSearch,
          skills: skillSearch,
        },
        scrollTop: scrollContainer?.scrollTop ?? 0,
        focusAnchor: focusAnchor ?? readPluginLibraryDomFocusAnchor(),
      };
    },
    [
      activeBucket,
      mcpSearch,
      pathname,
      pluginSearch,
      routePluginId,
      selectedProvider,
      selectedSectionId,
      selectedTab,
      showManagement,
      skillSearch,
    ],
  );

  const replaceCurrentPluginLibraryHistoryState = useCallback(
    (input: {
      readonly entrySnapshot?: PluginLibraryEntrySnapshot | undefined;
      readonly focusAnchor?: PluginLibraryFocusAnchor | null | undefined;
      readonly manageSnapshot?: PluginLibraryManageSnapshot | undefined;
    }) => {
      // Inside the Settings dialog the current history entry is the screen behind it.
      if (embeddedInSettings) return;
      const currentLocation = router.history.location;
      router.history.replace(currentLocation.href, {
        ...currentLocation.state,
        ...(input.entrySnapshot ? { pluginLibraryEntrySnapshot: input.entrySnapshot } : {}),
        ...(input.manageSnapshot ? { pluginLibraryManageSnapshot: input.manageSnapshot } : {}),
        pluginLibraryFocusAnchor: input.focusAnchor ?? null,
      });
      router.history.flush();
    },
    [embeddedInSettings, router],
  );

  const persistCurrentPluginLibrarySurface = useCallback(
    (
      focusAnchor?: PluginLibraryFocusAnchor | null,
      manageSnapshotOverride?: PluginLibraryManageSnapshot,
    ): PluginLibraryEntrySnapshot => {
      const resolvedFocusAnchor = focusAnchor ?? readPluginLibraryDomFocusAnchor();
      const entrySnapshot = captureCurrentEntrySnapshot(resolvedFocusAnchor);
      const nextManageSnapshot =
        showManagement && routePluginId === null
          ? {
              ...(manageSnapshotOverride ?? manageViewState),
              scrollTop:
                manageScrollRef.current?.scrollTop ??
                manageSnapshotOverride?.scrollTop ??
                manageViewState.scrollTop,
              focusAnchor: resolvedFocusAnchor,
            }
          : undefined;
      replaceCurrentPluginLibraryHistoryState({
        entrySnapshot,
        focusAnchor: resolvedFocusAnchor,
        ...(nextManageSnapshot ? { manageSnapshot: nextManageSnapshot } : {}),
      });
      return entrySnapshot;
    },
    [
      captureCurrentEntrySnapshot,
      manageViewState,
      replaceCurrentPluginLibraryHistoryState,
      routePluginId,
      showManagement,
    ],
  );

  const handleManageViewStateChange = useCallback(
    (nextState: PluginLibraryManageSnapshot) => {
      const nextSnapshot = {
        ...nextState,
        scrollTop: manageScrollRef.current?.scrollTop ?? nextState.scrollTop,
      };
      setManageViewState(nextSnapshot);
      if (embeddedInSettings && nextSnapshot.initialTab !== manageViewState.initialTab) {
        const nextTab = settingsTabFromManageTab(nextSnapshot.initialTab);
        if (nextTab) onSettingsTabChange?.(nextTab);
      }
      replaceCurrentPluginLibraryHistoryState({
        manageSnapshot: nextSnapshot,
        focusAnchor: nextSnapshot.focusAnchor,
      });
    },
    [
      embeddedInSettings,
      manageViewState.initialTab,
      onSettingsTabChange,
      replaceCurrentPluginLibraryHistoryState,
    ],
  );

  const openSettingsManagement = useCallback(
    (focusAnchor?: PluginLibraryFocusAnchor | null) => {
      const resolvedFocusAnchor = focusAnchor ?? readPluginLibraryDomFocusAnchor();
      persistCurrentPluginLibrarySurface(resolvedFocusAnchor);
      const nextManageSnapshot: PluginLibraryManageSnapshot = {
        initialTab: "plugins",
        search: pluginSearch,
        scrollTop: 0,
        focusAnchor: null,
      };
      setManageViewState(nextManageSnapshot);
      // Managing installed plugins is Settings › Plugins, opened over the library.
      openSettings({ section: "plugins" });
    },
    [persistCurrentPluginLibrarySurface, pluginSearch],
  );

  const returnFromPluginDetail = useCallback(() => {
    persistCurrentPluginLibrarySurface(routeFocusAnchor);
    if (returnToPreviousHistoryEntry && router.history.canGoBack()) {
      router.history.flush();
      router.history.back();
      return;
    }
    void navigate({ to: showManagement ? "/skills/manage" : "/skills" });
  }, [
    navigate,
    persistCurrentPluginLibrarySurface,
    returnToPreviousHistoryEntry,
    routeFocusAnchor,
    router,
    showManagement,
  ]);

  const exitPluginSettingsManagement = useCallback(() => {
    if (embeddedInSettings) {
      // "Browse catalog" leaves Settings for the full library.
      closeSettings();
      void navigate({ to: "/skills" });
      return;
    }
    persistCurrentPluginLibrarySurface(routeFocusAnchor);
    if (showSettingsManagement && returnToPreviousHistoryEntry && router.history.canGoBack()) {
      router.history.flush();
      router.history.back();
      return;
    }
    void navigate({ to: "/skills" });
  }, [
    embeddedInSettings,
    navigate,
    persistCurrentPluginLibrarySurface,
    returnToPreviousHistoryEntry,
    routeFocusAnchor,
    router,
    showSettingsManagement,
  ]);

  const openDetail = (next: ResourceDetail, trigger?: HTMLElement) => {
    setDetail(next);
    setDetailOpen(true);
    if (next.kind !== "plugin") return;
    const focusAnchor = readPluginLibraryDomFocusAnchor(trigger);
    const entrySnapshot = persistCurrentPluginLibrarySurface(focusAnchor);
    const state = (previous: typeof router.history.location.state) => ({
      ...previous,
      pluginLibraryEntrySnapshot: entrySnapshot,
      pluginLibraryFocusAnchor: null,
      pluginLibraryReturnToPreviousHistoryEntry: true,
    });
    // A plugin's page is a full screen; leave the Settings dialog for it.
    if (embeddedInSettings) closeSettings();
    if (showManagement) {
      void navigate({
        to: "/skills/manage/plugins/$pluginId",
        params: { pluginId: next.plugin.id },
        state,
      });
      return;
    }
    void navigate({
      to: "/skills/plugins/$pluginId",
      params: { pluginId: next.plugin.id },
      state,
    });
  };

  useEffect(() => {
    if (hydratedPathRef.current === pathname) return;
    hydratedPathRef.current = pathname;
    if (routeEntrySnapshot?.sourcePath === pathname) {
      if (isSupportedProviderKind(routeEntrySnapshot.initialHostId)) {
        setSelectedProvider(routeEntrySnapshot.initialHostId);
      }
      setSelectedTab(routeEntrySnapshot.initialTab);
      setActiveBucket(routeEntrySnapshot.activeBucket);
      setSelectedSectionId(routeEntrySnapshot.selectedSectionId);
      setPluginSearch(routeEntrySnapshot.search.plugins);
      setMcpSearch(routeEntrySnapshot.search.mcp);
      setSkillSearch(routeEntrySnapshot.search.skills);
    }
    if (showManagement && routePluginId === null && routeManageSnapshot) {
      setManageViewState(routeManageSnapshot);
    }
  }, [pathname, routeEntrySnapshot, routeManageSnapshot, routePluginId, showManagement]);

  useEffect(() => {
    const entrySnapshot = routeEntrySnapshot?.sourcePath === pathname ? routeEntrySnapshot : null;
    const scrollContainer =
      routePluginId !== null
        ? detailScrollRef.current
        : showManagement
          ? manageScrollRef.current
          : browseScrollRef.current;
    const scrollTop =
      showManagement && routePluginId === null
        ? (routeManageSnapshot?.scrollTop ?? 0)
        : (entrySnapshot?.scrollTop ?? 0);
    if (!scrollContainer || scrollTop === 0) return;
    let cancelled = false;
    let frame = 0;
    let attempts = 0;
    const cancelForUserInput = () => {
      cancelled = true;
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
    const restoreWhenScrollable = () => {
      if (cancelled) return;
      attempts += 1;
      const maximumScrollTop = Math.max(
        0,
        scrollContainer.scrollHeight - scrollContainer.clientHeight,
      );
      if (maximumScrollTop > 0) {
        scrollContainer.scrollTop = Math.min(scrollTop, maximumScrollTop);
        if (scrollContainer.scrollTop === scrollTop) return;
      }
      if (attempts < 4) frame = window.requestAnimationFrame(restoreWhenScrollable);
    };
    scrollContainer.addEventListener("wheel", cancelForUserInput, { passive: true });
    scrollContainer.addEventListener("touchstart", cancelForUserInput, { passive: true });
    scrollContainer.addEventListener("pointerdown", cancelForUserInput, { passive: true });
    frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(restoreWhenScrollable);
    });
    return () => {
      cancelled = true;
      if (frame !== 0) window.cancelAnimationFrame(frame);
      scrollContainer.removeEventListener("wheel", cancelForUserInput);
      scrollContainer.removeEventListener("touchstart", cancelForUserInput);
      scrollContainer.removeEventListener("pointerdown", cancelForUserInput);
    };
  }, [
    detailOpen,
    pathname,
    pluginEntries.length,
    routeEntrySnapshot,
    routeManageSnapshot,
    routePluginId,
    showManagement,
  ]);

  useEffect(() => {
    if (routePluginId === null) {
      if (detail?.kind === "plugin") {
        setDetail(null);
        setDetailOpen(false);
      }
      return;
    }
    const entry = routePluginEntry;
    if (!entry) return;
    setDetail((current) => {
      if (
        current?.kind === "plugin" &&
        current.plugin.id === entry.plugin.id &&
        current.plugin === entry.plugin
      ) {
        return current;
      }
      return {
        kind: "plugin",
        plugin: entry.plugin,
        marketplaceName: entry.marketplaceName,
        marketplacePath: entry.marketplacePath,
        remoteMarketplaceName: entry.remoteMarketplaceName,
      };
    });
    setDetailOpen(true);
  }, [detail?.kind, routePluginEntry, routePluginId]);

  useEffect(() => {
    restoredFocusAnchorRef.current = null;
  }, [pathname]);

  useEffect(() => {
    if (routeFocusAnchor === null) return;
    const identity = pluginLibraryFocusAnchorIdentity(routeFocusAnchor);
    if (restoredFocusAnchorRef.current === identity) return;
    const frame = window.requestAnimationFrame(() => {
      if (restorePluginLibraryFocusAnchor(routeFocusAnchor)) {
        restoredFocusAnchorRef.current = identity;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [detailOpen, pluginEntries.length, routeFocusAnchor, routePluginId]);

  useEffect(() => {
    // The Settings dialog owns Escape (it closes the dialog).
    if (embeddedInSettings) return;
    if (!showSettingsManagement && routePluginId === null) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        // An open dialog or menu owns Escape; a toast (a non-modal dialog) does not.
        document.querySelector(
          '[role="dialog"]:not([aria-modal="false"]), [role="alertdialog"], [role="menu"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      if (routePluginId !== null) {
        returnFromPluginDetail();
      } else {
        exitPluginSettingsManagement();
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [
    embeddedInSettings,
    exitPluginSettingsManagement,
    returnFromPluginDetail,
    routePluginId,
    showSettingsManagement,
  ]);

  // The focused chat or the project's own default account chose this agent's account; any
  // other discovery account is a fallback that request-only chats don't inherit.
  const providerInstanceIsExplicit =
    (activeThread !== null &&
      activeThread !== undefined &&
      inferLegacyProviderKindFromModelSelection(activeThread.modelSelection) ===
        selectedProvider) ||
    (activeProject?.defaultModelSelection?.instanceId !== undefined &&
      inferLegacyProviderKindFromModelSelection(activeProject.defaultModelSelection) ===
        selectedProvider);
  const resourceActions = usePluginResourceActions({
    activeProjectId: activeProject?.id ?? null,
    provider: selectedProvider,
    instanceId: selectedProviderInstanceId,
    instanceIsExplicit: providerInstanceIsExplicit,
    cwd: discoveryCwd,
  });

  const loadSkillContent = useCallback(
    async (skill: ProviderSkillDescriptor) => {
      // A service plugin's or official plugin's skill is Moss's own text, shown whether or not it is installed.
      const servicePreview = mossServiceSkillPreview(skill.path);
      if (servicePreview) return servicePreview;
      const officialPreview = mossOfficialSkillPreview(skill.path);
      if (officialPreview) return officialPreview;
      if (!discoveryCwd) throw new Error("No workspace available for skill discovery");
      return ensureNativeApi().provider.readSkill({
        provider: selectedProvider,
        ...(selectedProviderInstanceId ? { instanceId: selectedProviderInstanceId } : {}),
        cwd: discoveryCwd,
        name: skill.name,
        path: skill.path,
      });
    },
    [discoveryCwd, selectedProvider, selectedProviderInstanceId],
  );

  // Codex gates "Create skill"/"Create plugin" on a `skill-creator`/`plugin-creator`
  // skill being present, then opens a thread with it attached (canCreate* = path != null).
  const skillCreatorSkill = useMemo(
    () =>
      discoveredSkills.find(
        (skill) => skill.enabled && skill.name === CREATOR_META.skill.skillName,
      ) ?? null,
    [discoveredSkills],
  );
  const pluginCreatorSkill = useMemo(
    () =>
      discoveredSkills.find(
        (skill) => skill.enabled && skill.name === CREATOR_META.plugin.skillName,
      ) ??
      discoveredSkills.find(
        (skill) => skill.enabled && skill.name === "moss-plugin-creator:plugin-creator",
      ) ??
      null,
    [discoveredSkills],
  );

  const openImport = (kind: "plugin" | "skill" | "mcp") => {
    setImportKind(kind);
    setImportPluginsAndSkillsOpen(true);
  };
  const headerLabels = {
    browseAria: t("plugins.browseAria"),
    plugins: t("plugins.tabs.plugins"),
    skills: t("plugins.tabs.skills"),
    manage: t("plugins.action.manage"),
    refresh: t("plugins.action.refresh"),
    create: t("plugins.action.add"),
    createPlugin: t("plugins.action.createPlugin"),
    importPluginsAndSkills: t("plugins.action.importPluginsAndSkills"),
    uploadPluginArchive: t("plugins.action.uploadPluginArchive"),
    addCustomMcpServer: t("plugins.action.addCustomMcpServer"),
    addMcpServer: t("plugins.action.addMcpServer"),
    createSkill: t("plugins.action.createSkill"),
    createApp: t("plugins.action.createApp"),
    recordSkill: t("plugins.action.recordSkill"),
    addMarketplace: t("plugins.action.addMarketplace"),
    requestPlugin: t("plugins.action.requestPlugin"),
  };

  // "Create app" reuses the plugin creator (an app is a plugin that connects a service)
  // with its own request, until Moss has an app creator of its own.
  const handleCreate = (kind: CreatorKind | "app") => {
    const creatorKind: CreatorKind = kind === "skill" ? "skill" : "plugin";
    const creator = creatorKind === "skill" ? skillCreatorSkill : pluginCreatorSkill;
    const prompt =
      kind === "plugin"
        ? t("plugins.create.creatorPrompt")
        : kind === "app"
          ? t("plugins.create.appCreatorPrompt")
          : // Every time, like Create plugin: a chip alone gives the person nothing to send.
            t("plugins.create.skillCreatorPrompt");
    // The skills list that names the creator has not answered (still loading, timed out,
    // or its agent is unreachable): open the chat with the request alone rather than
    // leave Create unavailable (acceptance 2026-11-11).
    if (!creator && skillsSettled) return;
    void (
      creator
        ? resourceActions.createViaCreator(
            creatorKind,
            { name: creator.name, path: creator.path },
            { prompt },
          )
        : resourceActions.startChatWithPrompt(prompt)
    ).then((started) => {
      // Like Codex: the new chat with the creator attached is where the user goes next,
      // so Settings gets out of the way once it has opened.
      if (started && embeddedInSettings) closeSettings();
      if (!started) {
        toastManager.add({
          type: "error",
          title: t("plugins.toast.noWorkspaceTitle"),
          description: t("plugins.toast.noWorkspaceDescription"),
        });
      }
    });
  };
  // A creator is unavailable only once the skills list has answered without it.
  const pluginCreatorUsable = pluginCreatorSkill !== null || !skillsSettled;
  const skillCreatorUsable = skillCreatorSkill !== null || !skillsSettled;
  const headerCreateCallbacks = {
    onCreatePlugin: pluginCreatorUsable ? () => handleCreate("plugin") : undefined,
    onCreateApp: pluginCreatorUsable ? () => handleCreate("app") : undefined,
    offerAllCreators: embeddedInSettings,
    onAddMarketplace: () => setAddMarketplaceOpen(true),
    onUploadPluginArchive: () => openImport("plugin"),
    onAddCustomMcpServer: () => openImport("mcp"),
    onCreateSkill: skillCreatorUsable ? () => handleCreate("skill") : undefined,
    onImportSkillsFromOtherClis: embeddedInSettings ? () => setCliSkillImportOpen(true) : undefined,
  };

  const handleTryInChat = (resource: ResourceDetail, promptOverride?: string) => {
    const prompt =
      promptOverride ??
      (resource.kind === "plugin" && isMossManagedAppPlugin(resource.plugin)
        ? format("apps.tryPrompt", { name: resourceActions.resourceName(resource) })
        : undefined);
    // A service plugin or official plugin brings its skill along, so Claude and the other CLIs get it too.
    const serviceSkill =
      resource.kind === "plugin"
        ? isMossOfficialPlugin(resource.plugin)
          ? (discoveredSkills.find((skill) => skill.name === "moss-guide") ?? null)
          : isMossDeveloperPlugin(resource.plugin)
            ? (discoveredSkills.find(
                (skill) =>
                  skill.name === "moss-developer:moss-developer" || skill.name === "moss-developer",
              ) ?? null)
            : mossServicePluginSkillReference(
                resource.plugin,
                servicePluginsQuery.data?.skills ?? [],
              )
        : null;
    void resourceActions.tryInChat(resource, prompt, { serviceSkill }).then((started) => {
      if (!started) {
        toastManager.add({
          type: "error",
          title: t("plugins.toast.noWorkspaceTitle"),
          description: t("plugins.toast.noWorkspaceDescription"),
        });
      }
    });
  };

  const showPluginInstallSuccess = (
    resource: Extract<ResourceDetail, { kind: "plugin" }>,
    resourceName: string,
  ) => {
    toastManager.add({
      type: "success",
      title: format("plugins.install.success", { pluginName: resourceName }),
      actionProps: {
        children: t("plugins.install.tryInChatToast"),
        onClick: () => handleTryInChat(resource),
      },
    });
  };

  const openRequiredAppConnection = (app: PluginRequiredApp) => {
    if (connectTarget !== null || connectingAuthAppId !== null || app.status !== "pending") return;
    setPluginAuthSetup((current) =>
      current
        ? {
            ...current,
            apps: current.apps.map((candidate) =>
              candidate.id === app.id ? { ...candidate, status: "launching" as const } : candidate,
            ),
          }
        : null,
    );
    setConnectingAuthAppId(app.id);
    setConnectTarget(app);
  };

  /** Installs a service plugin: connect its MCP (the server adds the skill), or add a skill-only one. */
  const installServicePlugin = (plugin: ProviderPluginDescriptor): boolean => {
    const servicePlugin = mossServicePluginFromPluginId(plugin.id);
    if (!servicePlugin) return false;
    const preset = servicePlugin.connectorPresetId
      ? findMcpConnectorPreset(servicePlugin.connectorPresetId)
      : undefined;
    if (preset) {
      setConnectorConnectTarget(mcpConnectorPresetTarget(preset));
      return true;
    }
    void ensureNativeApi()
      .server.setMossServicePluginInstalled({ pluginId: servicePlugin.id, installed: true })
      .then(async () => {
        await refreshServicePlugins();
        toastManager.add({
          type: "success",
          title: format("plugins.install.success", {
            pluginName: plugin.interface?.displayName ?? plugin.name,
          }),
          ...(servicePlugin.requirements
            ? { description: connectorCopy(servicePlugin.requirements) }
            : {}),
        });
      })
      .catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: t("plugins.toast.installFailedTitle"),
          description: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  };

  const openMossAppConnect = (plugin: ProviderPluginDescriptor) => {
    if (installServicePlugin(plugin)) return;
    const slug = mossAppSlugFromPluginId(plugin.id);
    if (!slug) return;
    setMossAppConnectTarget({
      slug,
      name: plugin.interface?.displayName ?? plugin.name,
      logoUrl: plugin.interface?.logoUrl ?? null,
      signIn: mossAppToolkits.find((toolkit) => toolkit.slug === slug)?.signIn ?? "managed",
    });
  };

  /** Uninstalling an app plugin disconnects its account; nothing is removed from a CLI. */
  const disconnectMossApp = async (
    plugin: ProviderPluginDescriptor,
  ): Promise<{ readonly removed: boolean }> => {
    const servicePlugin = mossServicePluginFromPluginId(plugin.id);
    if (servicePlugin) {
      // Removing the MCP half (or the skill-only flag) makes the server drop the skill too.
      const preset = servicePlugin.connectorPresetId
        ? findMcpConnectorPreset(servicePlugin.connectorPresetId)
        : undefined;
      if (preset) {
        const connector = mcpConnectors.find((entry) => entry.url === preset.url);
        if (!connector) return { removed: false };
        const result = await ensureNativeApi().server.disconnectMcpConnector({
          connectorId: connector.connectorId,
        });
        await refreshServicePlugins();
        return { removed: result.disconnected };
      }
      await ensureNativeApi().server.setMossServicePluginInstalled({
        pluginId: servicePlugin.id,
        installed: false,
      });
      await refreshServicePlugins();
      return { removed: true };
    }
    const slug = mossAppSlugFromPluginId(plugin.id);
    const connection = slug ? activeMossAppConnection(mossAppConnections, slug) : null;
    if (!connection) return { removed: false };
    const result = await ensureNativeApi().server.disconnectMossApp({
      connectionId: connection.connectionId,
    });
    await queryClient.invalidateQueries({ queryKey: MOSS_APP_CONNECTIONS_QUERY_KEY });
    return { removed: result.disconnected };
  };

  const setOfficialPluginInstalled = async (
    plugin: ProviderPluginDescriptor,
    installed: boolean,
  ): Promise<{ readonly removed: boolean }> => {
    const currentSettings =
      queryClient.getQueryData<ServerSettings>(serverQueryKeys.settings()) ??
      serverSettingsQuery.data;
    const uninstalled = nextOfficialPluginsUninstalled(
      currentSettings?.officialPlugins?.uninstalled,
      plugin.id,
      installed,
    );
    const nextSettings = await ensureNativeApi().server.updateSettings({
      officialPlugins: { uninstalled },
    });
    queryClient.setQueryData(serverQueryKeys.settings(), nextSettings);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: serverQueryKeys.settings() }),
      queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all }),
    ]);
    return { removed: !installed };
  };

  const handleInstallPlugin = (resource: ResourceDetail) => {
    if (resource.kind !== "plugin") return;
    if (isMossOfficialManagedPlugin(resource.plugin)) {
      const key = pluginResourceKey(resource);
      if (installingPluginKeysRef.current.has(key)) return;
      installingPluginKeysRef.current.add(key);
      setInstallingPluginKeys(new Set(installingPluginKeysRef.current));
      void setOfficialPluginInstalled(resource.plugin, true)
        .then(() => {
          const nextPlugin = isMossDeveloperPlugin(resource.plugin)
            ? mossDeveloperPluginDescriptor(true, locale)
            : mossGuidePluginDescriptor(true, locale);
          showPluginInstallSuccess(
            { ...resource, plugin: nextPlugin },
            resourceActions.resourceName(resource),
          );
        })
        .catch((error: unknown) => {
          toastManager.add({
            type: "error",
            title: t("plugins.toast.installFailedTitle"),
            description: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          installingPluginKeysRef.current.delete(key);
          setInstallingPluginKeys(new Set(installingPluginKeysRef.current));
        });
      return;
    }
    if (isMossManagedAppPlugin(resource.plugin)) {
      openMossAppConnect(resource.plugin);
      return;
    }
    setRetainedPluginAuthSession(null);
    if (!discoveryCwd) {
      toastManager.add({
        type: "error",
        title: t("plugins.toast.noWorkspaceTitle"),
        description: t("plugins.toast.noWorkspaceDescription"),
      });
      return;
    }
    const key = pluginResourceKey(resource);
    if (installingPluginKeysRef.current.has(key)) return;
    installingPluginKeysRef.current.add(key);
    setInstallingPluginKeys(new Set(installingPluginKeysRef.current));
    void runPluginMutationWithAuthoritativeRead({
      mutate: () => resourceActions.installPlugin(resource),
      reRead: reReadPlugins,
      isSettled: (snapshot, result) =>
        result !== null && isPluginInstallSettled(snapshot, resource.plugin.id),
      failureMessage: t("plugins.toast.notSettled"),
    })
      .then(async (result) => {
        if (!result) {
          toastManager.add({
            type: "error",
            title: t("plugins.toast.noWorkspaceTitle"),
            description: t("plugins.toast.noWorkspaceDescription"),
          });
          return;
        }
        const resourceName = resourceActions.resourceName(resource);
        if (result.authPolicy === "ON_INSTALL" && result.appsNeedingAuth.length > 0) {
          let authoritativeApps: readonly ProviderAppInfo[] = [];
          try {
            authoritativeApps = await reReadApps();
          } catch {
            // The required-apps step below still opens with what the install returned.
          }
          const requiredApps = enrichRequiredPluginApps(result.appsNeedingAuth, authoritativeApps);
          const resolution = resolvePluginAuthOnboarding(result.authPolicy, requiredApps);
          if (resolution.kind === "single") {
            const launchingApps = requiredApps.map((app) =>
              app.id === resolution.app.id
                ? Object.assign({}, app, { status: "launching" as const })
                : app,
            );
            setPluginAuthSetup(
              createPluginAuthSetup({ resource, apps: launchingApps, mode: "single" }),
            );
            setConnectingAuthAppId(resolution.app.id);
            setConnectTarget(resolution.app);
            return;
          }
          if (resolution.kind === "multiple") {
            setPluginAuthSetup(
              createPluginAuthSetup({ resource, apps: resolution.apps, mode: "multiple" }),
            );
            return;
          }
        }
        if (isMossDeveloperPlugin(resource.plugin)) {
          void setOfficialPluginInstalled(resource.plugin, true).catch(() => {});
        }
        showPluginInstallSuccess(resource, resourceName);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        toastManager.add({
          type: "error",
          title: t("plugins.toast.installFailedTitle"),
          // A catalog download that failed is a network matter, said in the page's language.
          description: MOSS_PLUGIN_CATALOG_DOWNLOAD_FAILURE.test(message)
            ? t("plugins.catalog.downloadFailed")
            : message,
        });
      })
      .finally(() => {
        installingPluginKeysRef.current.delete(key);
        setInstallingPluginKeys(new Set(installingPluginKeysRef.current));
      });
  };

  const updatePluginEnabled = (entry: ManagedPlugin, enabled: boolean): Promise<boolean> => {
    if (isMossOfficialManagedPlugin(entry.plugin)) {
      if (enabled) {
        return setOfficialPluginInstalled(entry.plugin, true).then(() => {
          const name = entry.plugin.interface?.displayName ?? entry.plugin.name;
          toastManager.add({
            type: "success",
            title: format("plugins.toast.enabled", { name }),
          });
          return true;
        });
      }
      setConfirmUninstall({ kind: "plugin", ...entry });
      return Promise.resolve(false);
    }
    if (isMossManagedAppPlugin(entry.plugin)) {
      if (enabled) openMossAppConnect(entry.plugin);
      else setConfirmUninstall({ kind: "plugin", ...entry });
      return Promise.resolve(false);
    }
    if (!discoveryCwd) {
      toastManager.add({ type: "error", title: t("plugins.toast.pluginUpdateUnavailable") });
      return Promise.resolve(false);
    }
    const key = entry.plugin.id;
    if (updatingPluginKeysRef.current.has(key)) return Promise.resolve(false);
    updatingPluginKeysRef.current.add(key);
    return runPluginMutationWithAuthoritativeRead({
      mutate: () =>
        resourceActions.setResourceEnabled({ kind: "plugin", plugin: entry.plugin }, enabled),
      reRead: reReadPlugins,
      isSettled: (snapshot, result) =>
        result?.updated === true && isPluginEnabledSettled(snapshot, entry.plugin.id, enabled),
      failureMessage: t("plugins.toast.notSettled"),
    })
      .then((result) => {
        if (!result?.updated) {
          toastManager.add({ type: "error", title: t("plugins.toast.pluginUpdateUnavailable") });
          return false;
        }
        const name = entry.plugin.interface?.displayName ?? entry.plugin.name;
        toastManager.add({
          type: "success",
          title: format(enabled ? "plugins.toast.enabled" : "plugins.toast.disabled", { name }),
        });
        return true;
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: t("plugins.toast.pluginUpdateFailed"),
          description: error instanceof Error ? error.message : String(error),
        });
        return false;
      })
      .finally(() => {
        updatingPluginKeysRef.current.delete(key);
      });
  };

  const handleTogglePlugin = (entry: ManagedPlugin, enabled: boolean) => {
    void updatePluginEnabled(entry, enabled);
  };

  const updateMcpEnabled = (
    server: ProviderMcpServerDescriptor,
    enabled: boolean,
  ): Promise<boolean> =>
    resourceActions
      .setResourceEnabled({ kind: "mcp", server }, enabled)
      .then((result) => {
        if (!result?.updated) {
          toastManager.add({ type: "error", title: t("plugins.toast.mcpUpdateUnavailable") });
          return false;
        }
        toastManager.add({
          type: "success",
          title: format(enabled ? "plugins.toast.enabled" : "plugins.toast.disabled", {
            name: server.name,
          }),
        });
        void queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all });
        return true;
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: t("plugins.toast.mcpUpdateFailed"),
          description: error instanceof Error ? error.message : String(error),
        });
        return false;
      });

  const handleToggleMcp = (server: ProviderMcpServerDescriptor, enabled: boolean) => {
    void updateMcpEnabled(server, enabled);
  };

  const handleCopyPath = (label: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => toastManager.add({ type: "success", title: format("plugins.toast.copied", { label }) }),
      () => toastManager.add({ type: "error", title: t("plugins.toast.copyFailed") }),
    );
  };

  const handleUninstallConfirmed = () => {
    const resource = confirmUninstall;
    if (!resource || uninstallingRef.current) return;
    uninstallingRef.current = true;
    setUninstalling(true);
    const mossApp = resource.kind === "plugin" && isMossManagedAppPlugin(resource.plugin);
    const mossOfficial = resource.kind === "plugin" && isMossOfficialManagedPlugin(resource.plugin);
    const mutation =
      resource.kind === "plugin" && mossOfficial
        ? setOfficialPluginInstalled(resource.plugin, false)
        : resource.kind === "plugin" && mossApp
          ? disconnectMossApp(resource.plugin)
          : resource.kind === "plugin"
            ? runPluginMutationWithAuthoritativeRead({
                mutate: () => resourceActions.uninstall(resource),
                reRead: reReadPlugins,
                isSettled: (snapshot, result) =>
                  result?.removed === true &&
                  isPluginUninstallSettled(snapshot, resource.plugin.id),
                failureMessage: t("plugins.toast.notSettled"),
              })
            : resourceActions.uninstall(resource);
    void mutation
      .then((result) => {
        if (result?.removed) {
          if (
            resource.kind === "plugin" &&
            isMossDeveloperPlugin(resource.plugin) &&
            !mossOfficial
          ) {
            void setOfficialPluginInstalled(resource.plugin, false).catch(() => {});
          }
          toastManager.add({
            type: "success",
            title: format(mossApp ? "apps.toast.disconnected" : "plugins.toast.uninstalled", {
              name: resourceActions.resourceName(resource),
            }),
          });
          setConfirmUninstall(null);
          setDetailOpen(false);
          if (resource.kind === "plugin") {
            setDetail(null);
            returnFromPluginDetail();
          }
        } else {
          toastManager.add({ type: "error", title: t("plugins.toast.nothingToUninstall") });
        }
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: t("plugins.toast.uninstallFailed"),
          description: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        uninstallingRef.current = false;
        setUninstalling(false);
      });
  };

  const canTryResource = (resource: ResourceDetail): boolean => {
    if (resource.kind === "plugin") {
      return isPluginInstalledForDirectory(resource.plugin) && resource.plugin.enabled;
    }
    if (resource.kind === "skill") {
      return resource.skill.enabled;
    }
    return resource.server.enabled;
  };

  const canToggleDetailResource = (resource: ResourceDetail): boolean => {
    if (resource.kind === "skill") return true;
    if (resource.kind === "plugin") return canTogglePluginResource(resource.plugin);
    return canToggleMcpResource(resource.server);
  };

  const handleToggleDetailEnabled = (resource: ResourceDetail, enabled: boolean) => {
    if (resource.kind === "skill") {
      setSkillEnabled(resource.skill.name, enabled);
      setDetailOpen(false);
      return;
    }
    if (resource.kind === "plugin") {
      void updatePluginEnabled(
        {
          plugin: resource.plugin,
          marketplaceName: resource.marketplaceName,
          marketplacePath: resource.marketplacePath,
          remoteMarketplaceName: resource.remoteMarketplaceName,
        },
        enabled,
      ).then((updated) => {
        if (!updated) return;
        setDetail((current) =>
          current?.kind === "plugin" && current.plugin.name === resource.plugin.name
            ? { ...current, plugin: { ...current.plugin, enabled } }
            : current,
        );
      });
      return;
    }
    void updateMcpEnabled(resource.server, enabled).then((updated) => {
      if (!updated) return;
      setDetail((current) =>
        current?.kind === "mcp" && current.server.name === resource.server.name
          ? { ...current, server: { ...current.server, enabled } }
          : current,
      );
    });
  };

  // Codex card overflow items: Try it now / Copy path / Uninstall (Moss-canonical
  // only). Non-canonical skills instead offer Disable via the detail toggle.
  const buildCardMenuItems = (resource: ResourceDetail, path: string): CardMenuItem[] => {
    const items: CardMenuItem[] = [];
    if (canTryResource(resource)) {
      items.push({
        key: "try",
        label: t("plugins.action.tryItNow"),
        icon: <MessageCircleIcon className="size-4" />,
        onSelect: () => handleTryInChat(resource),
      });
    }
    items.push({
      key: "copy",
      label: t("plugins.action.copyPath"),
      icon: <CopyIcon className="size-4" />,
      onSelect: () => handleCopyPath(t("plugins.detail.label.path"), path),
    });
    if (canUninstallResource(resource)) {
      items.push({
        key: "uninstall",
        label: t("plugins.action.uninstall"),
        icon: <Trash2 className="size-4" />,
        danger: true,
        onSelect: () => setConfirmUninstall(resource),
      });
    }
    return items;
  };

  const handleRefreshSkills = () => {
    void queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all });
  };

  const refetchPlugins = () => {
    // Without capabilities the listing is never asked; asking for them again is the retry.
    if (awaitingSelectedCapabilities && selectedCapabilitiesQuery) {
      void selectedCapabilitiesQuery.refetch();
      return;
    }
    // A failed read shows on the page through the query's own error state.
    void reReadPlugins().catch(() => undefined);
  };
  const refetchSkills = () => {
    if (awaitingSelectedCapabilities && selectedCapabilitiesQuery) {
      void selectedCapabilitiesQuery.refetch();
      return;
    }
    void skillsQuery.refetch();
  };

  const handleLibraryRefresh = useCallback(() => {
    if (showManagement || selectedTab === "plugins") {
      refetchPlugins();
      // Moss Apps join the plugin directory, so this one control also retries them.
      void mossAppsStatusQuery.refetch();
      if (mossAppsReady) void mossAppCatalogQuery.refetch();
      return;
    }
    if (selectedTab === "mcp") {
      void mcpQuery.refetch();
      return;
    }
    handleRefreshSkills();
  }, [
    handleRefreshSkills,
    mcpQuery,
    mossAppCatalogQuery,
    mossAppsReady,
    mossAppsStatusQuery,
    refetchPlugins,
    selectedTab,
    showManagement,
  ]);

  const handleAddMarketplace = async (
    params: PluginMarketplaceAddParams,
  ): Promise<ProviderAddMarketplaceResult> => {
    const input: ProviderAddMarketplaceInput = {
      provider: selectedProvider,
      instanceId: selectedProviderInstanceId,
      ...(discoveryCwd ? { cwd: discoveryCwd } : {}),
      ...(providerThreadId ? { threadId: providerThreadId } : {}),
      source: params.source,
      refName: params.refName,
      sparsePaths: params.sparsePaths ? [...params.sparsePaths] : null,
    };
    const result = await runPluginMutationWithAuthoritativeRead({
      mutate: () => ensureNativeApi().provider.addMarketplace(input),
      reRead: reReadPlugins,
      isSettled: (snapshot, nativeResult) =>
        isMarketplaceAddSettled(snapshot, nativeResult.marketplaceName, nativeResult.installedRoot),
      failureMessage: t("plugins.toast.notSettled"),
    });
    toastManager.add({
      type: "success",
      title: result.alreadyAdded
        ? format("plugins.marketplace.alreadyAdded", { name: result.marketplaceName })
        : format("plugins.marketplace.added", { name: result.marketplaceName }),
    });
    return result;
  };

  const handleSetAppEnabled = (app: ProviderAppInfo, enabled: boolean) => {
    if (updatingAppId !== null) return;
    setUpdatingAppId(app.id);
    void runPluginMutationWithAuthoritativeRead({
      mutate: () =>
        ensureNativeApi().provider.setAppEnabled({
          provider: selectedProvider,
          instanceId: selectedProviderInstanceId,
          ...(discoveryCwd ? { cwd: discoveryCwd } : {}),
          ...(providerThreadId ? { threadId: providerThreadId } : {}),
          appId: app.id,
          enabled,
        }),
      reRead: reReadApps,
      isSettled: (apps) =>
        apps.some(
          (candidate) =>
            candidate.id === app.id && candidate.isAccessible && candidate.isEnabled === enabled,
        ),
      failureMessage: t("plugins.toast.notSettled"),
    })
      .then(() => {
        toastManager.add({
          type: "success",
          title: `${app.name} app ${enabled ? "enabled" : "disabled"}`,
        });
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: "Failed to update app",
          description: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => setUpdatingAppId(null));
  };

  const handleRemoveMarketplace = (marketplace: ManagedMarketplace) => {
    if (pendingRemoveMarketplaceName !== null) return;
    setPendingRemoveMarketplaceName(marketplace.name);
    void runPluginMutationWithAuthoritativeRead({
      mutate: () =>
        ensureNativeApi().provider.removeMarketplace({
          provider: selectedProvider,
          instanceId: selectedProviderInstanceId,
          ...(discoveryCwd ? { cwd: discoveryCwd } : {}),
          ...(providerThreadId ? { threadId: providerThreadId } : {}),
          marketplaceName: marketplace.name,
        }),
      reRead: reReadPlugins,
      isSettled: (snapshot, result) =>
        result.marketplaceName === marketplace.name &&
        snapshot.successfulReads > 0 &&
        snapshot.marketplaces.every((candidate) => candidate.name !== marketplace.name),
      failureMessage: t("plugins.toast.notSettled"),
    })
      .then(() => {
        toastManager.add({
          type: "success",
          title: `Removed ${marketplace.displayName}`,
        });
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: `Could not remove ${marketplace.displayName}`,
          description: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => setPendingRemoveMarketplaceName(null));
  };

  const handleUpgradeMarketplace = (marketplace: ManagedMarketplace) => {
    if (pendingUpgradeMarketplaceName !== null || upgradingAllMarketplaces) return;
    setPendingUpgradeMarketplaceName(marketplace.name);
    void runPluginMutationWithAuthoritativeRead({
      mutate: () =>
        ensureNativeApi().provider.upgradeMarketplace({
          provider: selectedProvider,
          instanceId: selectedProviderInstanceId,
          ...(discoveryCwd ? { cwd: discoveryCwd } : {}),
          ...(providerThreadId ? { threadId: providerThreadId } : {}),
          marketplaceName: marketplace.name,
        }),
      reRead: reReadPlugins,
      isSettled: (snapshot, result) =>
        snapshot.successfulReads > 0 &&
        result.selectedMarketplaces.includes(marketplace.name) &&
        !result.errors.some((error) => error.marketplaceName === marketplace.name) &&
        snapshot.marketplaces.some((candidate) => candidate.name === marketplace.name),
      failureMessage: t("plugins.toast.notSettled"),
    })
      .then(() => {
        toastManager.add({ type: "success", title: `Upgraded ${marketplace.displayName}` });
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: `Could not upgrade ${marketplace.displayName}`,
          description: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => setPendingUpgradeMarketplaceName(null));
  };

  const handleUpgradeAllMarketplaces = () => {
    if (upgradingAllMarketplaces || pendingUpgradeMarketplaceName !== null) return;
    setUpgradingAllMarketplaces(true);
    void runPluginMutationWithAuthoritativeRead({
      mutate: () =>
        ensureNativeApi().provider.upgradeMarketplace({
          provider: selectedProvider,
          instanceId: selectedProviderInstanceId,
          ...(discoveryCwd ? { cwd: discoveryCwd } : {}),
          ...(providerThreadId ? { threadId: providerThreadId } : {}),
          marketplaceName: null,
        }),
      reRead: reReadPlugins,
      isSettled: (snapshot, result) =>
        snapshot.successfulReads > 0 &&
        result.errors.length === 0 &&
        result.selectedMarketplaces.every((name) =>
          snapshot.marketplaces.some((candidate) => candidate.name === name),
        ),
      failureMessage: t("plugins.toast.notSettled"),
    })
      .then(() => toastManager.add({ type: "success", title: "Marketplaces upgraded" }))
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: "Could not upgrade marketplaces",
          description: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => setUpgradingAllMarketplaces(false));
  };

  const builtInApps = useMemo(
    () => mossBuiltInAppViews(serverSettingsQuery.data?.apps.disabled),
    [serverSettingsQuery.data?.apps.disabled],
  );
  // Same optimistic write as the skill switches: the gateway reads the saved
  // list on every listing, so the next turn already sees the change.
  const setBuiltInAppEnabled = (appId: MossBuiltInAppId, enabled: boolean) => {
    const latestSettings = queryClient.getQueryData<ServerSettings>(serverQueryKeys.settings());
    const next = new Set(latestSettings?.apps.disabled ?? serverSettingsQuery.data?.apps.disabled);
    if (enabled) next.delete(appId);
    else next.add(appId);
    const disabled = [...next].toSorted();
    if (latestSettings) {
      queryClient.setQueryData(serverQueryKeys.settings(), {
        ...latestSettings,
        apps: { disabled },
      });
    }
    void ensureNativeApi()
      .server.updateSettings({ apps: { disabled } })
      .then((nextSettings) => {
        queryClient.setQueryData(serverQueryKeys.settings(), nextSettings);
      })
      .catch(() => {
        void queryClient.invalidateQueries({ queryKey: serverQueryKeys.settings() });
      });
  };
  const startAppPrompt = (prompt: string) => {
    closeSettings();
    void resourceActions.startChatWithPrompt(prompt).then((started) => {
      if (!started) {
        toastManager.add({
          type: "error",
          title: t("plugins.toast.noWorkspaceTitle"),
          description: t("plugins.toast.noWorkspaceDescription"),
        });
      }
    });
  };

  const setSkillEnabled = (skillName: string, enabled: boolean) => {
    const latestSettings = queryClient.getQueryData<ServerSettings>(serverQueryKeys.settings());
    const currentDisabled = latestSettings?.skills.disabled ?? [...disabledSkillNames];
    const key = settingsSkillNameKey(skillName);
    const next = new Set(currentDisabled.map((name) => settingsSkillNameKey(name)));
    if (enabled) next.delete(key);
    else next.add(key);
    const disabled = [...next].toSorted();
    if (latestSettings) {
      queryClient.setQueryData(serverQueryKeys.settings(), {
        ...latestSettings,
        skills: { disabled },
      });
    }
    void ensureNativeApi()
      .server.updateSettings({ skills: { disabled } })
      .then((nextSettings) => {
        queryClient.setQueryData(serverQueryKeys.settings(), nextSettings);
        void queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all });
      })
      .catch(() => {
        void queryClient.invalidateQueries({ queryKey: serverQueryKeys.settings() });
      });
  };

  const searchValue =
    selectedTab === "plugins" ? pluginSearch : selectedTab === "mcp" ? mcpSearch : skillSearch;
  const onSearchChange = (value: string) => {
    if (selectedTab === "plugins") setPluginSearch(value);
    else if (selectedTab === "mcp") setMcpSearch(value);
    else setSkillSearch(value);
  };
  const searchResultIds =
    selectedTab === "plugins"
      ? pluginSearchResults.map((result) => result.id)
      : selectedTab === "mcp"
        ? mcpSearchResults.map((result) => result.id)
        : skillSearchResults.map((result) => result.id);
  const activateSearchResult = (id: string) => {
    if (selectedTab === "plugins") {
      const result = pluginSearchResults.find((candidate) => candidate.id === id);
      if (result) {
        openDetail({
          kind: "plugin",
          plugin: result.entry.plugin,
          marketplaceName: result.entry.marketplaceName,
          marketplacePath: result.entry.marketplacePath,
          remoteMarketplaceName: result.entry.remoteMarketplaceName,
        });
      }
      return;
    }
    if (selectedTab === "mcp") {
      const result = mcpSearchResults.find((candidate) => candidate.id === id);
      if (result) openDetail({ kind: "mcp", server: result.server });
      return;
    }
    const result = skillSearchResults.find((candidate) => candidate.id === id);
    if (result) openDetail({ kind: "skill", skill: result.skill });
  };

  useEffect(() => {
    if (activeSearchResultId === null) return;
    document.getElementById(activeSearchResultId)?.scrollIntoView({ block: "nearest" });
  }, [activeSearchResultId]);

  // The Customize rail lists installed plugins on both the Plugins and Skills
  // pages, as Codex's sidebar does; only the MCP view lists its servers.
  const installedItems =
    selectedTab !== "mcp"
      ? installedPluginEntries.map((entry) => {
          const label = entry.plugin.interface?.displayName ?? entry.plugin.name;
          return {
            key: pluginEntryKey(entry),
            label,
            glyph: (
              <PluginGlyph plugin={entry.plugin} installed artworkCwd={discoveryCwd ?? undefined} />
            ),
            onOpen: (trigger: HTMLButtonElement) =>
              openDetail(
                {
                  kind: "plugin",
                  plugin: entry.plugin,
                  marketplaceName: entry.marketplaceName,
                  marketplacePath: entry.marketplacePath,
                  remoteMarketplaceName: entry.remoteMarketplaceName,
                },
                trigger,
              ),
          };
        })
      : mcpServers.map((server) => ({
          key: server.name,
          label: server.name,
          glyph: <McpGlyph server={server} />,
          onOpen: () => openDetail({ kind: "mcp", server }),
        }));
  const installedRowsSignature = `${selectedTab}\u0002${installedItems
    .map((item) => `${item.key}\u0000${item.label}`)
    .join("\u0001")}`;
  const reportedInstalledRowsSignatureRef = useRef<string | null>(null);
  // A plugin page or manage view below the Customize shell reports to its rail too.
  const shellInstalledRowsChange = useContext(MossCustomizeInstalledRowsContext);
  const reportInstalledRows = onInstalledRowsChange ?? shellInstalledRowsChange;
  useEffect(() => {
    if (
      !reportInstalledRows ||
      reportedInstalledRowsSignatureRef.current === installedRowsSignature
    ) {
      return;
    }
    reportedInstalledRowsSignatureRef.current = installedRowsSignature;
    reportInstalledRows(
      installedItems.map((item) => ({
        id: item.key,
        name: item.label,
        glyph: item.glyph,
        onOpen: item.onOpen,
      })),
    );
  }, [installedItems, installedRowsSignature, reportInstalledRows]);
  const pluginAuthRawLogo = pluginAuthSetup
    ? resolvePluginLogo(pluginAuthSetup.resource.plugin)
    : undefined;
  const pluginAuthLogoUrl = pluginAuthRawLogo
    ? resolvePluginArtworkUrl({
        src: pluginAuthRawLogo,
        cwd: discoveryCwd ?? undefined,
      })
    : null;

  // ── Render ───────────────────────────────────────────────────────────────

  // Settings › Plugins is a settings page: the settings frame, not the library's surface.
  const PageSurface = embeddedInSettings
    ? EmbeddedSettingsSurface
    : showSettingsManagement
      ? SettingsPageFrame
      : RouteInsetSurface;
  return (
    <PageSurface>
      <div className="flex h-full flex-col">
        {detailOpen && detail?.kind === "plugin" ? (
          <PluginResourceDetailPage
            detail={detail}
            scrollContainerRef={detailScrollRef}
            onBack={() => {
              setDetailOpen(false);
              setDetail(null);
              returnFromPluginDetail();
            }}
            canToggle={canToggleDetailResource(detail)}
            onToggleEnabled={(enabled) => {
              handleToggleDetailEnabled(detail, enabled);
            }}
            onTryInChat={
              canTryResource(detail) ? (prompt) => handleTryInChat(detail, prompt) : undefined
            }
            onInstall={
              canInstallPluginResource(detail) ? () => handleInstallPlugin(detail) : undefined
            }
            onUninstall={
              canUninstallResource(detail) ? () => setConfirmUninstall(detail) : undefined
            }
            onManage={() => {
              setDetailOpen(false);
              setDetail(null);
              openSettingsManagement({ kind: "key", value: "detail:more-actions" });
            }}
            pluginDetail={activePluginDetail}
            pluginDetailLoading={activePluginDetailLoading}
            pluginDetailError={mossAppDetail ? null : pluginDetailQuery.error}
            onRetryPluginDetail={
              mossAppDetail
                ? undefined
                : () => {
                    void pluginDetailQuery.refetch();
                  }
            }
            artworkCwd={discoveryCwd ?? undefined}
            loadSkillContent={loadSkillContent}
          />
        ) : (
          <>
            {/* ── Top nav ───────────────────────────────────────────────────── */}
            {embedded || showSettingsManagement ? null : (
              <div
                className={cn(
                  "app-top-bar drag-region relative flex shrink-0 items-center gap-3 px-4 sm:px-6",
                  CHAT_SURFACE_HEADER_HEIGHT_CLASS,
                  desktopTopBarTrafficLightGutterClassName,
                  desktopTopBarWindowControlsGutterClassName,
                )}
              >
                <div className="app-rail-header-divider" aria-hidden="true" />
                <PluginLibraryHeader
                  mode={showManagement ? "manage" : "browse"}
                  leading={
                    <>
                      <SidebarHeaderNavigationControls />
                      {selectedPluginSection && !showManagement ? (
                        <PluginLibraryBreadcrumb
                          rootLabel={t("plugins.tabs.plugins")}
                          title={pluginSectionLabel(selectedPluginSection, t)}
                          onBack={() => setSelectedSectionId(null)}
                        />
                      ) : null}
                    </>
                  }
                  selectedTab={
                    (selectedTab === "skills"
                      ? "skills"
                      : "plugins") satisfies PluginLibraryBrowseTab
                  }
                  labels={headerLabels}
                  hideBrowseTabs={hideBrowseTabs}
                  refreshing={
                    pluginsFetching ||
                    mcpQuery.isFetching ||
                    skillsQuery.isFetching ||
                    mossAppsStatusQuery.isFetching
                  }
                  onTabChange={(tab) => {
                    setSelectedTab(tab);
                    onBrowseTabChange?.(tab);
                    if (showManagement) void navigate({ to: "/skills" });
                  }}
                  onManage={() => {
                    openSettingsManagement();
                  }}
                  onExitManage={() => {
                    exitPluginSettingsManagement();
                  }}
                  onRefresh={handleLibraryRefresh}
                  createTriggerRef={importTriggerRef}
                  {...headerCreateCallbacks}
                  hideActions
                />
              </div>
            )}

            {/* ── Scrollable body ───────────────────────────────────────────── */}
            {routePluginId !== null ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-6">
                <div className="mx-auto w-full max-w-3xl">
                  {routePluginViewState === "loading" || routePluginViewState === "detail" ? (
                    <RowSkeletons count={6} label={t("plugins.loading.plugins")} />
                  ) : routePluginViewState === "error" ? (
                    <QueryErrorPanel
                      title={t("plugins.manage.loadFailed")}
                      error={pluginsError}
                      retrying={pluginsFetching}
                      onRetry={refetchPlugins}
                    />
                  ) : (
                    <div data-testid="plugin-library-route-not-found">
                      <EmptyPanel title={t("plugins.empty.pluginNotFoundTitle")} />
                    </div>
                  )}
                </div>
              </div>
            ) : showManagement ? (
              <div
                ref={manageScrollRef}
                data-testid="plugin-manage-scroll-container"
                className={cn("min-h-0 flex-1", !embeddedInSettings && "overflow-y-auto")}
                onScroll={(event) => {
                  const nextManageSnapshot = {
                    ...manageViewState,
                    scrollTop: event.currentTarget.scrollTop,
                  };
                  setManageViewState(nextManageSnapshot);
                  replaceCurrentPluginLibraryHistoryState({
                    manageSnapshot: nextManageSnapshot,
                    focusAnchor: nextManageSnapshot.focusAnchor,
                  });
                }}
              >
                {pluginRemoteSyncErrors.length > 0 ? (
                  <div className="mx-auto w-full max-w-3xl px-5 pt-5">
                    <InlineWarning title={pluginRemoteSyncDetails}>
                      {[...new Set(pluginRemoteSyncErrors)].join(" • ")}
                    </InlineWarning>
                  </div>
                ) : null}
                <PluginManagementPanel
                  settingsPage={showSettingsManagement}
                  onSignIn={
                    signedOutOfMoss
                      ? () => {
                          if (embeddedInSettings) closeSettings();
                          void navigate({ to: "/login" });
                        }
                      : undefined
                  }
                  mcpFooter={embeddedInSettings ? <ExternalMcpSettingsPanel active /> : undefined}
                  viewState={manageViewState}
                  onViewStateChange={handleManageViewStateChange}
                  artworkCwd={discoveryCwd ?? undefined}
                  headerActions={
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-8 rounded-lg px-3 text-ui-lg sm:h-8"
                        data-testid="plugin-manage-browse-catalog"
                        onClick={exitPluginSettingsManagement}
                      >
                        {t("plugins.manage.browseCatalog")}
                      </Button>
                      <PluginLibraryAddMenu
                        mode="manage"
                        selectedTab="plugins"
                        labels={headerLabels}
                        triggerRef={importTriggerRef}
                        {...headerCreateCallbacks}
                      />
                    </>
                  }
                  onOpenSkill={(skill) => openDetail({ kind: "skill", skill })}
                  mossApps={connectedMossApps}
                  builtInApps={builtInApps}
                  onSetBuiltInAppEnabled={setBuiltInAppEnabled}
                  onOpenBuiltInAppPanel={(panel) =>
                    openMossBuiltInAppPanel(panel, (to) => void navigate({ to }))
                  }
                  onStartAppPrompt={startAppPrompt}
                  // 创建应用 is the Add menu's Create app (plugin creator in a new chat). Without
                  // a creator installed it still opens a chat seeded with the same request.
                  onCreateApp={
                    headerCreateCallbacks.onCreateApp ??
                    (() => startAppPrompt(t("plugins.create.appCreatorPrompt")))
                  }
                  onOpenMossApp={(slug) => {
                    const resource = mossAppResource(slug);
                    if (resource) openDetail(resource);
                  }}
                  onDisconnectMossApp={(slug) => {
                    const resource = mossAppResource(slug);
                    if (resource) setConfirmUninstall(resource);
                  }}
                  plugins={installedPluginEntries.map<ManagedPlugin>((entry) => ({
                    plugin: entry.plugin,
                    marketplaceName: entry.marketplaceName,
                    marketplacePath: entry.marketplacePath,
                    remoteMarketplaceName: entry.remoteMarketplaceName,
                  }))}
                  apps={managedApps}
                  appsLoading={appsQuery.isLoading}
                  appsError={appsQuery.error}
                  appsRetrying={appsQuery.isFetching}
                  updatingAppId={updatingAppId}
                  onRetryApps={() => {
                    void reReadApps();
                  }}
                  onSetAppEnabled={handleSetAppEnabled}
                  onOpenAppUrl={openAppExternalUrl}
                  onOpenAppTools={(app) => setSelectedAppId(app.id)}
                  marketplaces={managedMarketplacesList}
                  marketplaceLoadErrors={pluginMarketplaceLoadErrors}
                  marketplacesLoading={pluginsLoading}
                  marketplacesError={pluginsError}
                  marketplacesRetrying={pluginsFetching}
                  pendingRemoveMarketplaceName={pendingRemoveMarketplaceName}
                  pendingUpgradeMarketplaceName={pendingUpgradeMarketplaceName}
                  upgradingAllMarketplaces={upgradingAllMarketplaces}
                  onRetryMarketplaces={refetchPlugins}
                  onRemoveMarketplace={handleRemoveMarketplace}
                  onUpgradeMarketplace={handleUpgradeMarketplace}
                  onUpgradeAllMarketplaces={handleUpgradeAllMarketplaces}
                  onCopyMarketplacePath={(path) =>
                    handleCopyPath(t("plugins.detail.label.path"), path)
                  }
                  mcpServers={mcpServers}
                  mcpLoading={mcpQuery.isLoading || mcpQuery.isPlaceholderData}
                  skillsLoading={skillsLoading}
                  skillsError={skillsError}
                  skillsRetrying={skillsQuery.isFetching || capabilitiesLoading}
                  onRetrySkills={refetchSkills}
                  // Other CLIs' skills are imported from Add › 从其他 CLI 导入…, so the
                  // Skills list stays clean (owner feedback 2026-11-11).
                  renderTabLead={(tab, query) =>
                    tab === "mcps" ? (
                      <MossDetectedResourcesSettingsList
                        workspace={importWorkspace}
                        search={query}
                        kind="mcp"
                      />
                    ) : null
                  }
                  skills={manageableSkills}
                  disabledSkillNames={disabledSkillNames}
                  onTogglePlugin={handleTogglePlugin}
                  onToggleMcp={handleToggleMcp}
                  onToggleSkill={setSkillEnabled}
                  onOpenPlugin={(entry, trigger) =>
                    openDetail(
                      {
                        kind: "plugin",
                        plugin: entry.plugin,
                        marketplaceName: entry.marketplaceName,
                        marketplacePath: entry.marketplacePath,
                        remoteMarketplaceName: entry.remoteMarketplaceName,
                      },
                      trigger,
                    )
                  }
                />
              </div>
            ) : (
              <div
                ref={browseScrollRef}
                data-testid="plugin-library-scroll-container"
                className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]"
              >
                <div className="flex min-h-full w-full flex-col">
                  <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col px-6 pt-6 pb-12">
                    <div className="flex min-h-0 flex-1 flex-col gap-6">
                      <div className="flex flex-col gap-5">
                        <PluginLibraryPageHeader
                          title={
                            selectedPluginSection
                              ? pluginSectionLabel(selectedPluginSection, t)
                              : selectedTab === "plugins"
                                ? t("plugins.hero.plugins")
                                : selectedTab === "mcp"
                                  ? t("plugins.hero.mcpServers")
                                  : t("plugins.hero.skills")
                          }
                          subtitle={
                            selectedPluginSection
                              ? format(
                                  selectedPluginSection.kind === "apps"
                                    ? "plugins.section.appsCount"
                                    : "plugins.category.count",
                                  { count: selectedPluginSection.entries.length },
                                )
                              : undefined
                          }
                          actions={
                            <PluginLibraryHeaderActions
                              mode="browse"
                              selectedTab={
                                (selectedTab === "skills"
                                  ? "skills"
                                  : "plugins") satisfies PluginLibraryBrowseTab
                              }
                              labels={headerLabels}
                              refreshing={
                                pluginsFetching ||
                                mcpQuery.isFetching ||
                                skillsQuery.isFetching ||
                                mossAppsStatusQuery.isFetching
                              }
                              search={
                                <PluginLibrarySearchInput
                                  value={searchValue}
                                  onChange={onSearchChange}
                                  placeholder={
                                    selectedTab === "plugins"
                                      ? t("plugins.search.plugins")
                                      : selectedTab === "mcp"
                                        ? t("plugins.search.mcpServers")
                                        : t("plugins.search.skills")
                                  }
                                  resultIds={searchResultIds}
                                  className="w-60 min-w-0 max-sm:w-44"
                                  onActivateResult={activateSearchResult}
                                  onActiveResultChange={setActiveSearchResultId}
                                />
                              }
                              onManage={() => openSettingsManagement()}
                              onRefresh={handleLibraryRefresh}
                              hideRefresh={mossAppsOfflineLineShown}
                              createTriggerRef={importTriggerRef}
                              {...headerCreateCallbacks}
                            />
                          }
                        />

                        {showMossAppsNotice ? (
                          <MossAppsAccountNotice
                            availability={mossAppsStatusQuery.data?.availability ?? "unavailable"}
                            onAction={() => {
                              const availability = mossAppsStatusQuery.data?.availability;
                              if (availability === "authentication-required")
                                void navigate({ to: "/login" });
                              else if (availability === "login-account-required")
                                void navigate({ to: "/account" });
                              else void mossAppsStatusQuery.refetch();
                            }}
                          />
                        ) : null}

                        {/* Codex directory tabs: Public · Workspace · Personal, shown
                            when there is more than one to choose. A category page
                            drops them; its breadcrumb leads back to the directory. */}
                        {selectedTab === "plugins" &&
                        !selectedPluginSection &&
                        availableBuckets.size > 1 ? (
                          <PluginLibraryPillTabs
                            ariaLabel={t("plugins.directoryAria")}
                            testId="plugin-directory-tabs"
                            tabs={LIBRARY_BUCKETS.filter((bucket) =>
                              availableBuckets.has(bucket.id),
                            ).map((bucket) => ({
                              id: bucket.id,
                              label:
                                bucket.id === "moss"
                                  ? t("plugins.source.moss")
                                  : bucket.id === "workspace"
                                    ? t("plugins.source.workspace")
                                    : t("plugins.source.personal"),
                            }))}
                            selected={activeBucket}
                            onSelect={(bucket) => {
                              setActiveBucket(bucket);
                              setSelectedSectionId(null);
                            }}
                          />
                        ) : null}
                        {/* Categories, as in Claude's and Codex's directories: All,
                            then each section of this directory, one tap away. */}
                        {selectedTab === "plugins" && pluginCategoryTabs.length > 2 ? (
                          <PluginLibraryPillTabs
                            ariaLabel={t("plugins.categoriesAria")}
                            testId="plugin-category-tabs"
                            tabs={pluginCategoryTabs}
                            selected={selectedSectionId ?? PLUGIN_CATEGORY_ALL}
                            onSelect={(sectionId) => {
                              setSelectedSectionId(
                                sectionId === PLUGIN_CATEGORY_ALL ? null : sectionId,
                              );
                              browseScrollRef.current?.scrollTo({ top: 0 });
                            }}
                          />
                        ) : null}
                      </div>

                      {/* Warnings */}
                      {!discoveryCwd && selectedTab === "skills" ? (
                        <InlineWarning>{t("plugins.sourceWarning.skills")}</InlineWarning>
                      ) : null}
                      {selectedTab === "plugins" && pluginRemoteSyncErrors.length > 0 ? (
                        <InlineWarning title={pluginRemoteSyncDetails}>
                          {[...new Set(pluginRemoteSyncErrors)].join(" • ")}
                        </InlineWarning>
                      ) : null}
                      {selectedTab === "plugins" && pluginSourcesNotice ? (
                        <PluginSourcesNotice
                          state={pluginSourcesNotice}
                          retrying={primaryPluginsQuery.isFetching}
                          onRetry={refetchPlugins}
                        />
                      ) : null}
                      {selectedTab === "plugins" && pluginMarketplaceLoadErrors.length > 0 ? (
                        <InlineWarning>
                          {pluginMarketplaceLoadErrors
                            .map(
                              (err) =>
                                `${sectionTitle(err.marketplacePath, t("plugins.unknown"))}: ${err.message}`,
                            )
                            .join(" • ")}
                        </InlineWarning>
                      ) : null}

                      {/* Grid content */}
                      <div
                        id="plugins-page-results"
                        role="tabpanel"
                        aria-labelledby={`plugins-tab-${selectedTab === "skills" ? "skills" : "plugins"}`}
                        tabIndex={-1}
                        className="flex flex-col gap-8"
                      >
                        {selectedTab !== "mcp" &&
                        !selectedProviderDisabled &&
                        selectedCapabilitiesQuery?.isPending ? (
                          <RowSkeletons
                            count={6}
                            label={t(
                              selectedTab === "plugins"
                                ? "plugins.loading.plugins"
                                : "plugins.loading.skills",
                            )}
                          />
                        ) : selectedTab !== "mcp" &&
                          !selectedProviderDisabled &&
                          awaitingSelectedCapabilities &&
                          selectedCapabilitiesQuery?.error ? (
                          <QueryErrorPanel
                            title={t(
                              selectedTab === "plugins"
                                ? "plugins.error.pluginsTitle"
                                : "plugins.error.skillsTitle",
                            )}
                            error={selectedCapabilitiesQuery.error}
                            retrying={selectedCapabilitiesQuery.isFetching}
                            onRetry={() => {
                              void selectedCapabilitiesQuery.refetch();
                            }}
                          />
                        ) : selectedTab === "plugins" ? (
                          <PluginsGrid
                            artworkCwd={discoveryCwd ?? undefined}
                            canListPlugins
                            providerLabel={providerLabel}
                            isLoading={pluginsLoading}
                            error={pluginsError}
                            queryItemCount={pluginEntries.length}
                            retrying={pluginsFetching}
                            onRetry={refetchPlugins}
                            sections={visiblePluginDirectorySections}
                            hasAny={filteredPluginEntries.length > 0}
                            onSignIn={
                              showSignedOutPluginsState
                                ? () => void navigate({ to: "/login" })
                                : undefined
                            }
                            activeSearchResultId={activeSearchResultId}
                            onOpen={(entry, trigger) =>
                              openDetail(
                                {
                                  kind: "plugin",
                                  plugin: entry.plugin,
                                  marketplaceName: entry.marketplaceName,
                                  marketplacePath: entry.marketplacePath,
                                  remoteMarketplaceName: entry.remoteMarketplaceName,
                                },
                                trigger,
                              )
                            }
                            onEnable={(entry) => handleTogglePlugin(entry, true)}
                            onInstall={(entry) =>
                              handleInstallPlugin({
                                kind: "plugin",
                                plugin: entry.plugin,
                                marketplaceName: entry.marketplaceName,
                                marketplacePath: entry.marketplacePath,
                                remoteMarketplaceName: entry.remoteMarketplaceName,
                              })
                            }
                            installingPluginKeys={installingPluginKeys}
                            categoryPage={selectedPluginSection !== null}
                            capSections={
                              selectedPluginSection === null &&
                              normalizeProviderDiscoveryText(deferredPluginSearch).length === 0
                            }
                            onSelectSection={(sectionId) => {
                              setSelectedSectionId(sectionId);
                              browseScrollRef.current?.scrollTo({ top: 0 });
                            }}
                            menuItemsFor={(entry) =>
                              buildCardMenuItems(
                                {
                                  kind: "plugin",
                                  plugin: entry.plugin,
                                  marketplaceName: entry.marketplaceName,
                                  marketplacePath: entry.marketplacePath,
                                  remoteMarketplaceName: entry.remoteMarketplaceName,
                                },
                                providerPluginSourceLabel(entry.plugin.source),
                              )
                            }
                          />
                        ) : selectedTab === "mcp" ? (
                          <McpGrid
                            isLoading={mcpQuery.isLoading}
                            error={mcpQuery.error}
                            queryItemCount={mcpServers.length}
                            retrying={mcpQuery.isFetching}
                            onRetry={() => {
                              void mcpQuery.refetch();
                            }}
                            servers={filteredMcpServers}
                            activeSearchResultId={activeSearchResultId}
                            onOpen={(server) => openDetail({ kind: "mcp", server })}
                            menuItemsFor={(server) =>
                              buildCardMenuItems(
                                { kind: "mcp", server },
                                server.path ?? server.name,
                              )
                            }
                          />
                        ) : (
                          <div className="flex flex-col gap-8">
                            <MossDetectedResourcesSection
                              workspace={importWorkspace}
                              search={searchValue}
                            />
                            <SkillsGrid
                              canListSkills={canListSkills}
                              providerLabel={providerLabel}
                              isLoading={skillsLoading}
                              error={skillsError}
                              queryItemCount={discoveredSkills.length}
                              retrying={skillsQuery.isFetching}
                              onRetry={refetchSkills}
                              installedSkills={filteredSkills}
                              skills={scopedSkills}
                              artworkCwd={discoveryCwd ?? undefined}
                              skillScope={skillScope}
                              onSkillScopeChange={setSkillScope}
                              activeSearchResultId={activeSearchResultId}
                              disabledSkillNames={disabledSkillNames}
                              onOpen={(skill) => openDetail({ kind: "skill", skill })}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <MossAppConnectDialog
        target={mossAppConnectTarget}
        onOpenChange={(open) => {
          if (!open) setMossAppConnectTarget(null);
        }}
        onAccountRequired={(action) => {
          setMossAppConnectTarget(null);
          void navigate({ to: action === "login" ? "/login" : "/account" });
        }}
      />

      <McpConnectorConnectDialog
        target={connectorConnectTarget}
        onOpenChange={(open) => {
          if (!open) setConnectorConnectTarget(null);
        }}
        onConnected={(connector) => {
          setConnectorConnectTarget(null);
          void refreshServicePlugins();
          toastManager.add({
            type: "success",
            title: format("plugins.install.success", { pluginName: connector.name }),
          });
        }}
      />

      <ImportSkillsFromOtherClisDialog
        open={cliSkillImportOpen}
        onOpenChange={setCliSkillImportOpen}
        onImported={() => void skillsQuery.refetch()}
      />

      <PluginMarketplaceDialog
        open={addMarketplaceOpen}
        onOpenChange={setAddMarketplaceOpen}
        onAdd={handleAddMarketplace}
      />

      <PluginLibraryImportDialog
        open={importPluginsAndSkillsOpen}
        initialKind={importKind}
        cwd={discoveryCwd}
        returnFocusRef={importTriggerRef}
        onOpenChange={setImportPluginsAndSkillsOpen}
        onImported={() => {
          void queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all });
        }}
      />

      <AppToolsDialog
        app={selectedApp}
        open={selectedApp !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setSelectedAppId(null);
        }}
        loadTools={loadAppTools}
        updatingAppId={updatingAppId}
        onSetAppEnabled={handleSetAppEnabled}
        onOpenAppUrl={openAppExternalUrl}
        onTryNow={(app) => {
          void resourceActions.tryAppInChat(app).then((started) => {
            if (!started) {
              toastManager.add({
                type: "error",
                title: t("plugins.toast.noWorkspaceTitle"),
                description: t("plugins.toast.noWorkspaceDescription"),
              });
            }
          });
        }}
      />

      <AppConnectDialog
        app={connectTarget}
        open={connectTarget !== null}
        onOpenChange={handleAppConnectDialogOpenChange}
        readConnector={readAppConnector}
        readTerms={readAppConnectorTerms}
        startConnection={startAppConnection}
        onOpenAppUrl={openAppExternalUrl}
        onConnected={handleAppConnected}
        onConnectionOpened={handleAppConnectionOpened}
      />

      <PluginRequiredAppsDialog
        open={pluginAuthSetup?.mode === "multiple" && connectTarget === null}
        pluginName={pluginAuthSetup ? resourceActions.resourceName(pluginAuthSetup.resource) : ""}
        pluginLogoUrl={pluginAuthLogoUrl}
        apps={pluginAuthSetup?.apps ?? []}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setRetainedPluginAuthSession(null);
            setPluginAuthSetup(null);
          }
        }}
        onConnect={openRequiredAppConnection}
        onViewDetails={() => {
          if (!pluginAuthSetup) return;
          const resource = pluginAuthSetup.resource;
          setRetainedPluginAuthSession(null);
          setPluginAuthSetup(null);
          openDetail(resource);
        }}
        onTryNow={() => {
          if (!pluginAuthSetup) return;
          const resource = pluginAuthSetup.resource;
          setRetainedPluginAuthSession(null);
          setPluginAuthSetup(null);
          handleTryInChat(resource);
        }}
      />

      <PluginResourceDetailDialog
        detail={detail}
        loadSkillContent={loadSkillContent}
        open={detailOpen && detail?.kind !== "plugin"}
        onOpenChange={setDetailOpen}
        canToggle={detail ? canToggleDetailResource(detail) : false}
        onToggleEnabled={
          detail
            ? (enabled) => {
                handleToggleDetailEnabled(detail, enabled);
              }
            : undefined
        }
        onTryInChat={detail && canTryResource(detail) ? () => handleTryInChat(detail) : undefined}
        onInstall={
          detail && canInstallPluginResource(detail) ? () => handleInstallPlugin(detail) : undefined
        }
        onUninstall={
          detail && canUninstallResource(detail) ? () => setConfirmUninstall(detail) : undefined
        }
        pluginDetail={detail?.kind === "plugin" ? activePluginDetail : undefined}
        pluginDetailLoading={activePluginDetailLoading}
        pluginDetailError={mossAppDetail ? null : pluginDetailQuery.error}
        onRetryPluginDetail={
          mossAppDetail
            ? undefined
            : () => {
                void pluginDetailQuery.refetch();
              }
        }
      />

      <AlertDialog
        open={confirmUninstall !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmUninstall(null);
        }}
      >
        <AlertDialogContent className="max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {format("plugins.confirmUninstall.title", {
                name: confirmUninstall ? resourceActions.resourceName(confirmUninstall) : "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("plugins.confirmUninstall.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmUninstall(null)}>
              {t("plugins.action.cancel")}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={uninstalling}
              onClick={handleUninstallConfirmed}
            >
              {uninstalling ? t("plugins.action.uninstalling") : t("plugins.action.uninstall")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageSurface>
  );
}

// ── Grids (kept below the orchestrator to keep the file scannable) ───────────

export function PluginsGrid({
  artworkCwd,
  canListPlugins,
  providerLabel,
  isLoading,
  error,
  queryItemCount,
  retrying,
  onRetry,
  sections,
  hasAny,
  activeSearchResultId,
  onOpen,
  onEnable,
  onInstall,
  installingPluginKeys,
  menuItemsFor,
  onSelectSection,
  capSections = false,
  categoryPage = false,
  onSignIn,
}: {
  artworkCwd?: string | undefined;
  canListPlugins: boolean;
  providerLabel: string;
  isLoading: boolean;
  error: unknown;
  queryItemCount: number;
  retrying: boolean;
  onRetry: () => void;
  sections: ReadonlyArray<CodexPluginDirectorySection<PluginEntry>>;
  hasAny: boolean;
  activeSearchResultId: string | null;
  onOpen: (entry: PluginEntry, trigger: HTMLButtonElement) => void;
  onEnable: (entry: PluginEntry) => void;
  onInstall: (entry: PluginEntry) => void;
  installingPluginKeys: ReadonlySet<string>;
  menuItemsFor: (entry: PluginEntry) => CardMenuItem[];
  onSelectSection?: ((sectionId: string) => void) | undefined;
  /** Directory overview: category sections preview six plugins and link to their page. */
  capSections?: boolean;
  /** A category page already titles itself; its one section drops the heading. */
  categoryPage?: boolean;
  /** Signed out of Moss: an empty directory asks for a sign-in instead of "no plugins". */
  onSignIn?: (() => void) | undefined;
}) {
  const { format, t } = useTranslation();
  if (!canListPlugins && !hasAny && queryItemCount === 0) {
    return (
      <EmptyPanel
        title={format("plugins.empty.pluginsUnavailableTitle", { provider: providerLabel })}
      />
    );
  }
  const queryState = resolvePluginLibraryQueryState({
    isLoading,
    error,
    itemCount: queryItemCount,
  });
  if (queryState === "loading") {
    return <RowSkeletons count={6} label={t("plugins.loading.plugins")} />;
  }
  if (queryState === "error") {
    return (
      <QueryErrorPanel
        title={t("plugins.error.pluginsTitle")}
        error={error}
        retrying={retrying}
        onRetry={onRetry}
      />
    );
  }
  if (!hasAny) {
    return <PluginBrowseEmptyState onSignIn={onSignIn} />;
  }
  return (
    <>
      {sections.map((section) => (
        <PluginDirectorySection
          key={section.id}
          artworkCwd={artworkCwd}
          section={section}
          activeSearchResultId={activeSearchResultId}
          onOpen={onOpen}
          onEnable={onEnable}
          onInstall={onInstall}
          installingPluginKeys={installingPluginKeys}
          menuItemsFor={menuItemsFor}
          onSelectSection={capSections ? onSelectSection : undefined}
          capped={capSections}
          showTitle={!categoryPage}
        />
      ))}
    </>
  );
}

/** Codex previews six plugins (three rows of two) per category on the directory. */
const DIRECTORY_SECTION_PREVIEW_COUNT = 6;
/** A category page renders this many more each time its end scrolls into view. */
const CATEGORY_PAGE_BATCH_SIZE = 60;

/** Codex's "Loading plugins…" row at the end of a category page that has more. */
function LoadMorePluginsRow({ onVisible }: { readonly onVisible: () => void }) {
  const { t } = useTranslation();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const onVisibleRef = useRef(onVisible);
  onVisibleRef.current = onVisible;
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) onVisibleRef.current();
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={rowRef}
      role="status"
      data-testid="plugin-category-load-more"
      className="flex items-center justify-center gap-2 py-4 text-ui text-muted-foreground"
    >
      <Spinner className="size-4" />
      {t("plugins.loading.plugins")}
    </div>
  );
}

function PluginDirectorySection({
  artworkCwd,
  section,
  activeSearchResultId,
  onOpen,
  onEnable,
  onInstall,
  installingPluginKeys,
  menuItemsFor,
  onSelectSection,
  capped,
  showTitle,
}: {
  artworkCwd?: string | undefined;
  section: CodexPluginDirectorySection<PluginEntry>;
  activeSearchResultId: string | null;
  onOpen: (entry: PluginEntry, trigger: HTMLButtonElement) => void;
  onEnable: (entry: PluginEntry) => void;
  onInstall: (entry: PluginEntry) => void;
  installingPluginKeys: ReadonlySet<string>;
  menuItemsFor: (entry: PluginEntry) => CardMenuItem[];
  onSelectSection?: ((sectionId: string) => void) | undefined;
  capped: boolean;
  showTitle: boolean;
}) {
  const { t } = useTranslation();
  const [pageLimit, setPageLimit] = useState(CATEGORY_PAGE_BATCH_SIZE);
  if (section.title === null) return null;
  const browsable = isBrowsablePluginDirectorySection(section);
  const entries =
    capped && browsable
      ? section.entries.slice(0, DIRECTORY_SECTION_PREVIEW_COUNT)
      : section.entries.slice(0, pageLimit);
  const hasMore = !capped && section.entries.length > entries.length;
  return (
    <section className="flex flex-col gap-3" id={section.id}>
      {showTitle ? (
        <PluginLibrarySectionHeader
          title={pluginSectionLabel(section, t)}
          onOpen={browsable && onSelectSection ? () => onSelectSection(section.id) : undefined}
          testId={`plugin-directory-section-${section.id}`}
        />
      ) : null}
      <PluginLibraryTwoColumnGrid>
        {entries.map((entry) => {
          const resultId = pluginSearchResultId(section.id, entry);
          const installed = isPluginInstalledForDirectory(entry.plugin);
          return (
            <PluginLibraryRow
              key={pluginEntryKey(entry)}
              domId={resultId}
              focusKey={resultId}
              active={activeSearchResultId === resultId}
              glyph={<PluginGlyph plugin={entry.plugin} artworkCwd={artworkCwd} />}
              title={entry.plugin.interface?.displayName ?? entry.plugin.name}
              titleAccessory={<PluginOriginBadge entry={entry} />}
              action={
                <PluginRowAction
                  plugin={entry.plugin}
                  onEnable={() => onEnable(entry)}
                  onInstall={() => onInstall(entry)}
                  canEnable={canTogglePluginResource(entry.plugin)}
                  installing={installingPluginKeys.has(pluginEntryKey(entry))}
                />
              }
              // Codex: "+" before install, the "…" menu once installed — never both.
              overflow={installed ? <CardOverflowMenu items={menuItemsFor(entry)} /> : null}
              onOpen={(trigger) => onOpen(entry, trigger)}
            />
          );
        })}
      </PluginLibraryTwoColumnGrid>
      {hasMore ? (
        <LoadMorePluginsRow
          onVisible={() => setPageLimit((limit) => limit + CATEGORY_PAGE_BATCH_SIZE)}
        />
      ) : null}
    </section>
  );
}

/** Row-shaped skeletons for the borderless plugin list. */
function RowSkeletons({ count, label }: { count: number; label?: string }) {
  return (
    <PluginLibraryTwoColumnGrid>
      {label ? (
        <span role="status" className="sr-only">
          {label}
        </span>
      ) : null}
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex min-h-[68px] items-center gap-3">
          <Skeleton className="size-9 shrink-0 rounded-[10px]" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-1/3 rounded" />
            <Skeleton className="h-3 w-2/3 rounded" />
          </div>
        </div>
      ))}
    </PluginLibraryTwoColumnGrid>
  );
}

function McpGrid({
  isLoading,
  error,
  queryItemCount,
  retrying,
  onRetry,
  servers,
  activeSearchResultId,
  onOpen,
  menuItemsFor,
}: {
  isLoading: boolean;
  error: unknown;
  queryItemCount: number;
  retrying: boolean;
  onRetry: () => void;
  servers: ReadonlyArray<ProviderMcpServerDescriptor>;
  activeSearchResultId: string | null;
  onOpen: (server: ProviderMcpServerDescriptor) => void;
  menuItemsFor: (server: ProviderMcpServerDescriptor) => CardMenuItem[];
}) {
  const { t } = useTranslation();
  const queryState = resolvePluginLibraryQueryState({
    isLoading,
    error,
    itemCount: queryItemCount,
  });
  if (queryState === "loading") {
    return <CardSkeletons count={4} label={t("plugins.loading.mcpServers")} />;
  }
  if (queryState === "error") {
    return (
      <QueryErrorPanel
        title={t("plugins.error.mcpServersTitle")}
        error={error}
        retrying={retrying}
        onRetry={onRetry}
      />
    );
  }
  if (servers.length === 0) {
    return <EmptyPanel title={t("plugins.empty.noMcpServersTitle")} />;
  }
  return (
    <Section title={t("plugins.section.mcpServers")}>
      <CardGrid>
        {servers.map((server) => (
          <ResourceCard
            key={`${server.origin}::${server.name}`}
            domId={mcpSearchResultId(server)}
            active={activeSearchResultId === mcpSearchResultId(server)}
            glyph={<McpGlyph server={server} />}
            title={server.name}
            description={server.command ?? server.url ?? mcpTransportLabel(server.transport)}
            badge={<SourceBadge label={originLabel(server.origin)} />}
            meta={mcpTransportLabel(server.transport)}
            overflow={<CardOverflowMenu items={menuItemsFor(server)} />}
            onOpen={() => onOpen(server)}
          />
        ))}
      </CardGrid>
    </Section>
  );
}

function SkillsGrid({
  canListSkills,
  providerLabel,
  isLoading,
  error,
  queryItemCount,
  retrying,
  onRetry,
  installedSkills,
  skills,
  skillScope,
  onSkillScopeChange,
  activeSearchResultId,
  disabledSkillNames,
  onOpen,
  artworkCwd,
}: {
  canListSkills: boolean;
  providerLabel: string;
  isLoading: boolean;
  error: unknown;
  queryItemCount: number;
  retrying: boolean;
  onRetry: () => void;
  installedSkills: ReadonlyArray<ProviderSkillDescriptor>;
  skills: ReadonlyArray<ProviderSkillDescriptor>;
  skillScope: SkillScopeGroup;
  onSkillScopeChange: (scope: SkillScopeGroup) => void;
  activeSearchResultId: string | null;
  disabledSkillNames: ReadonlySet<string>;
  onOpen: (skill: ProviderSkillDescriptor) => void;
  artworkCwd?: string | undefined;
}) {
  const { format, t } = useTranslation();
  if (!canListSkills) {
    return (
      <EmptyPanel
        title={format("plugins.empty.skillsUnavailableTitle", { provider: providerLabel })}
      />
    );
  }
  const queryState = resolvePluginLibraryQueryState({
    isLoading,
    error,
    itemCount: queryItemCount,
  });
  if (queryState === "loading") {
    return <CardSkeletons count={6} label={t("plugins.loading.skills")} />;
  }
  if (queryState === "error") {
    return (
      <QueryErrorPanel
        title={t("plugins.error.skillsTitle")}
        error={error}
        retrying={retrying}
        onRetry={onRetry}
      />
    );
  }
  if (installedSkills.length === 0) {
    return (
      <EmptyPanel
        title={t("plugins.empty.noSkillsTitle")}
        description={t("plugins.empty.noSkillsDescription")}
      />
    );
  }
  const renderSkillRow = (skill: ProviderSkillDescriptor) => {
    const enabled = !disabledSkillNames.has(settingsSkillNameKey(skill.name));
    return (
      <PluginLibraryRow
        key={skill.path}
        domId={skillSearchResultId(skill)}
        active={activeSearchResultId === skillSearchResultId(skill)}
        glyph={<SkillGlyph skill={skill} artworkCwd={artworkCwd} />}
        title={skill.interface?.displayName ?? skill.name}
        description={
          skill.interface?.shortDescription ?? skill.description ?? t("plugins.empty.noDescription")
        }
        dimmed={!enabled}
        action={<InstalledStatus installed={enabled} />}
        onOpen={() => onOpen(skill)}
      />
    );
  };
  const scopeTabs: ReadonlyArray<{ id: SkillScopeGroup; label: string }> = [
    { id: "personal", label: t("plugins.source.personal") },
    { id: "system", label: t("plugins.scope.system") },
  ];
  return (
    <>
      {/* Codex skills browse: every installed skill under a hairline heading,
          then Personal · System scope pills over the matching list. Both lists
          preview a few rows and expand in place. */}
      <section className="flex flex-col gap-3" data-testid="skills-installed-grid">
        <PluginLibrarySectionHeader title={t("plugins.action.installed")} divided />
        <CappedSkillGrid skills={installedSkills} renderRow={renderSkillRow} resetKey="installed" />
      </section>
      <section className="flex flex-col gap-3">
        <PluginLibraryPillTabs
          ariaLabel={t("plugins.sourceAria")}
          testId="skills-scope-tabs"
          tabs={scopeTabs}
          selected={skillScope}
          onSelect={onSkillScopeChange}
        />
        {skills.length > 0 ? (
          <div data-testid="skills-scoped-grid">
            <CappedSkillGrid skills={skills} renderRow={renderSkillRow} resetKey={skillScope} />
          </div>
        ) : (
          <p className="text-ui-lg leading-5 text-muted-foreground">
            {t("plugins.empty.noSkillsInScope")}
          </p>
        )}
      </section>
    </>
  );
}

/** Codex shows four rows of skills before its "See …, and N more" expander. */
/** Codex previews six skills (three rows of two) per list. */
const SKILL_LIST_PREVIEW_COUNT = 6;

function CappedSkillGrid({
  skills,
  renderRow,
  resetKey,
}: {
  skills: ReadonlyArray<ProviderSkillDescriptor>;
  renderRow: (skill: ProviderSkillDescriptor) => ReactNode;
  resetKey: string;
}) {
  const { format, t } = useTranslation();
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const expanded = expandedKey === resetKey;
  const hidden = skills.slice(SKILL_LIST_PREVIEW_COUNT);
  const visible = expanded ? skills : skills.slice(0, SKILL_LIST_PREVIEW_COUNT);
  const hiddenNames = hidden
    .slice(0, 2)
    .map((skill) => skill.interface?.displayName ?? skill.name)
    .join(", ");
  return (
    <div className="flex flex-col">
      <PluginLibraryTwoColumnGrid>{visible.map(renderRow)}</PluginLibraryTwoColumnGrid>
      {hidden.length > 0 ? (
        <PluginLibraryExpandRow
          expanded={expanded}
          collapsedLabel={
            hidden.length > 2
              ? format("plugins.section.seeMoreCount", {
                  names: hiddenNames,
                  count: hidden.length - 2,
                })
              : format("plugins.section.seeMore", { names: hiddenNames })
          }
          expandedLabel={t("plugins.section.showLess")}
          onToggle={() => setExpandedKey(expanded ? null : resetKey)}
        />
      ) : null}
    </div>
  );
}

/** Loading skeletons shaped like the 112px cards, in the same responsive grid. */
function CardSkeletons({ count, label }: { count: number; label?: string }) {
  return (
    <CardGrid>
      {label ? (
        <span role="status" className="sr-only">
          {label}
        </span>
      ) : null}
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-[112px] w-full rounded-lg" />
      ))}
    </CardGrid>
  );
}
