// FILE: PluginLibraryPrimitives.tsx
// Purpose: Reusable Codex Plugins/Skills page chrome — the page header with its
//          search/refresh/manage/Add toolbar, pill tabs, section headers, the
//          two-column directory grid and rows, and the expand/collapse row.
// Layer: Web UI primitives
// Exports: PluginLibraryHeader, PluginLibraryHeaderActions, PluginLibraryPageHeader,
//          PluginLibraryPillTabs, PluginLibrarySectionHeader, PluginLibrarySearchInput,
//          geometry primitives, PluginLibraryTwoColumnGrid, PluginLibraryRow,
//          PluginLibraryExpandRow

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { ProviderPluginDescriptor } from "@moss/contracts";
import {
  type BrandArtwork,
  KNOWN_BRAND_ARTWORK,
  normalizeBrandKey,
  readableBrandColor,
} from "~/lib/brandIcons";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import { resolvePluginArtworkUrl } from "~/lib/localImageUrls";
import { isMossOfficialPlugin } from "~/lib/mossGuidePluginPresentation";
import { resolveResourceIcon } from "~/lib/resourceIcon";

import {
  AppsIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileAddIcon,
  ListChecksIcon,
  McpIcon,
  PlusIcon,
  PluginIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
} from "~/lib/icons";
import { useTranslation } from "~/localization";
import { cn } from "~/lib/utils";
import { ComposerPickerMenuPopup } from "./chat/ComposerPickerMenuPopup";
import { MossLogo } from "./MossLogo";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";
import { ListRow } from "./ui/list-row";
import { SectionLabel } from "./ui/section-label";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "./ui/menu";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "./ui/input-group";
import { PageHeader } from "./ui/page-header";
import { Tabs } from "./ui/tabs";

export type PluginLibraryBrowseTab = "plugins" | "skills";
export type PluginLibraryHeaderMode = "browse" | "manage";

export interface PluginRequestActionGate {
  readonly authMethod: string | null;
  readonly featureFlagEnabled: boolean;
}

const BROWSE_TABS: readonly PluginLibraryBrowseTab[] = ["plugins", "skills"];

export function canShowPluginRequestAction(input: PluginRequestActionGate): boolean {
  return input.authMethod === "chatgpt" && input.featureFlagEnabled;
}

export interface PluginLibraryHeaderLabels {
  readonly browseAria: string;
  readonly plugins: string;
  readonly skills: string;
  readonly manage: string;
  readonly refresh: string;
  readonly create: string;
  readonly createPlugin: string;
  readonly importPluginsAndSkills?: string;
  readonly uploadPluginArchive?: string;
  readonly addCustomMcpServer?: string;
  readonly addMcpServer?: string;
  readonly createSkill: string;
  readonly createApp?: string;
  readonly recordSkill: string;
  readonly addMarketplace: string;
  readonly requestPlugin: string;
}

const DEFAULT_HEADER_LABELS: PluginLibraryHeaderLabels = {
  browseAria: "Browse plugins or skills",
  plugins: "Plugins",
  skills: "Skills",
  manage: "Manage",
  refresh: "Refresh",
  create: "Create",
  createPlugin: "Create plugin",
  importPluginsAndSkills: "Import plugins, skills, and MCP",
  uploadPluginArchive: "Upload plugin archive",
  addCustomMcpServer: "Add custom MCP server",
  addMcpServer: "Add MCP server",
  createSkill: "Create skill",
  createApp: "Create app",
  recordSkill: "Record a skill",
  addMarketplace: "Add marketplace",
  requestPlugin: "Request a plugin",
};

interface HeaderAction {
  readonly key: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly onSelect?: (() => void) | undefined;
}

const ADD_BUTTON_CLASS_NAME = "h-8 gap-1 rounded-full px-3 text-ui-lg font-medium sm:h-8";

/**
 * Codex's "Add" control: a solid pill. With one action it runs that action
 * directly (Skills: Create skill); with more it opens the menu (Add ⌄).
 */
function HeaderCreateMenu({
  actions,
  label,
  triggerRef,
}: {
  readonly actions: readonly HeaderAction[];
  readonly label: string;
  readonly triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
}) {
  if (actions.length === 0) return null;
  const [onlyAction] = actions;
  if (onlyAction && actions.length === 1) {
    return (
      <Button
        ref={triggerRef}
        variant="default"
        size="sm"
        disabled={!onlyAction.onSelect}
        onClick={onlyAction.onSelect}
        className={ADD_BUTTON_CLASS_NAME}
        data-testid="plugin-library-add-menu"
      >
        {label}
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            ref={triggerRef}
            variant="default"
            size="sm"
            aria-label={label}
            className={ADD_BUTTON_CLASS_NAME}
            data-testid="plugin-library-add-menu"
          >
            <span>{label}</span>
            <ChevronDownIcon aria-hidden="true" className="size-3" />
          </Button>
        }
      />
      <ComposerPickerMenuPopup align="end" className="w-60 min-w-60">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.key}
            disabled={!action.onSelect}
            onClick={action.onSelect}
            className="gap-2.5 text-ui-lg"
          >
            {action.icon}
            {action.label}
          </DropdownMenuItem>
        ))}
      </ComposerPickerMenuPopup>
    </DropdownMenu>
  );
}

interface PluginLibraryCreateCallbacks {
  readonly onCreatePlugin?: (() => void) | undefined;
  /** Settings › Plugins: start a chat that builds an app (a plugin that connects a service). */
  readonly onCreateApp?: (() => void) | undefined;
  /**
   * Settings › Plugins lists every creator (plugin, app, skill), disabled when one is
   * unavailable. Elsewhere manage keeps Codex's single Create plugin action.
   */
  readonly offerAllCreators?: boolean | undefined;
  /** Legacy entry kept for hosts that still offer one combined import. */
  readonly onImportPluginsAndSkills?: (() => void) | undefined;
  readonly onUploadPluginArchive?: (() => void) | undefined;
  readonly onAddCustomMcpServer?: (() => void) | undefined;
  readonly onCreateSkill?: (() => void) | undefined;
  /** Settings › Plugins: import the skills the user's other CLIs have. */
  readonly onImportSkillsFromOtherClis?: (() => void) | undefined;
  readonly onRecordSkill?: (() => void) | undefined;
  readonly onAddMarketplace?: (() => void) | undefined;
  readonly onRequestPlugin?: (() => void) | undefined;
  readonly requestPluginGate?: PluginRequestActionGate | undefined;
}

export interface PluginLibraryHeaderProps extends PluginLibraryCreateCallbacks {
  readonly mode: PluginLibraryHeaderMode;
  readonly selectedTab: PluginLibraryBrowseTab;
  readonly labels?: PluginLibraryHeaderLabels | undefined;
  readonly refreshing?: boolean | undefined;
  readonly onTabChange: (tab: PluginLibraryBrowseTab) => void;
  readonly onManage?: (() => void) | undefined;
  readonly onExitManage?: (() => void) | undefined;
  readonly onRefresh: () => void;
  readonly createTriggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  readonly leading?: ReactNode;
  /** Hide the browse tabs when a destination shell already owns them. */
  readonly hideBrowseTabs?: boolean;
  /** Keep the global top chrome to navigation only and render actions in the page toolbar. */
  readonly hideActions?: boolean;
}

export interface PluginLibraryHeaderActionsProps extends PluginLibraryCreateCallbacks {
  readonly mode: PluginLibraryHeaderMode;
  readonly selectedTab: PluginLibraryBrowseTab;
  readonly labels?: PluginLibraryHeaderLabels | undefined;
  readonly refreshing?: boolean | undefined;
  readonly onManage?: (() => void) | undefined;
  readonly onRefresh: () => void;
  /** Leaves the refresh out while the page shows a line with its own retry. */
  readonly hideRefresh?: boolean | undefined;
  readonly createTriggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  /** Codex keeps the page search pill in the same toolbar, before the icon actions. */
  readonly search?: ReactNode;
}

const MENU_ICON_CLASS_NAME = "size-4 text-muted-foreground";

/**
 * Codex's Add menu. Plugins: Create plugin, Add a marketplace, then the
 * archive upload and custom MCP server this host supports. Skills: Create
 * skill (with Record a skill where offered). Settings › Plugins: Create
 * plugin, Add a marketplace, Add MCP server.
 */
function usePluginLibraryHeaderActions({
  mode,
  selectedTab,
  labels,
  onCreatePlugin,
  onCreateApp,
  offerAllCreators,
  onImportPluginsAndSkills,
  onUploadPluginArchive,
  onAddCustomMcpServer,
  onCreateSkill,
  onImportSkillsFromOtherClis,
  onRecordSkill,
  onAddMarketplace,
  onRequestPlugin,
  requestPluginGate,
}: PluginLibraryCreateCallbacks & {
  readonly mode: PluginLibraryHeaderMode;
  readonly selectedTab: PluginLibraryBrowseTab;
  readonly labels: PluginLibraryHeaderLabels;
}) {
  const { t } = useTranslation();
  return useMemo<HeaderAction[]>(() => {
    const next: HeaderAction[] = [];
    if (mode === "browse" && selectedTab === "skills") {
      next.push({
        key: "create-skill",
        label: labels.createSkill,
        icon: <ListChecksIcon className={MENU_ICON_CLASS_NAME} />,
        onSelect: onCreateSkill,
      });
      if (onRecordSkill) {
        next.push({
          key: "record-skill",
          label: labels.recordSkill,
          icon: <ListChecksIcon className={MENU_ICON_CLASS_NAME} />,
          onSelect: onRecordSkill,
        });
      }
      return next;
    }
    next.push({
      key: "create-plugin",
      label: labels.createPlugin,
      icon: <PluginIcon className={MENU_ICON_CLASS_NAME} />,
      onSelect: onCreatePlugin,
    });
    // Settings › Plugins also creates apps and skills, each in a new chat (as in Codex).
    // Like Create plugin, they stay listed (disabled) when their creator is unavailable.
    if (mode === "manage" && offerAllCreators) {
      next.push({
        key: "create-app",
        label: labels.createApp ?? t("plugins.action.createApp"),
        icon: <AppsIcon className={MENU_ICON_CLASS_NAME} />,
        onSelect: onCreateApp,
      });
      next.push({
        key: "create-skill",
        label: labels.createSkill,
        icon: <ListChecksIcon className={MENU_ICON_CLASS_NAME} />,
        onSelect: onCreateSkill,
      });
      if (onImportSkillsFromOtherClis) {
        next.push({
          key: "import-cli-skills",
          label: t("plugins.action.importCliSkills"),
          icon: <DownloadIcon className={MENU_ICON_CLASS_NAME} />,
          onSelect: onImportSkillsFromOtherClis,
        });
      }
    }
    if (onAddMarketplace) {
      next.push({
        key: "add-marketplace",
        label: labels.addMarketplace,
        icon: <PlusIcon className={MENU_ICON_CLASS_NAME} />,
        onSelect: onAddMarketplace,
      });
    }
    const uploadArchive =
      mode === "browse" ? (onUploadPluginArchive ?? onImportPluginsAndSkills) : undefined;
    if (uploadArchive) {
      next.push({
        key: "upload-plugin-archive",
        label: onUploadPluginArchive
          ? (labels.uploadPluginArchive ?? t("plugins.action.uploadPluginArchive"))
          : (labels.importPluginsAndSkills ?? t("plugins.action.importPluginsAndSkills")),
        icon: <FileAddIcon className={MENU_ICON_CLASS_NAME} />,
        onSelect: uploadArchive,
      });
    }
    if (onAddCustomMcpServer) {
      next.push(
        mode === "manage"
          ? {
              key: "add-mcp-server",
              label: labels.addMcpServer ?? t("plugins.action.addMcpServer"),
              icon: <McpIcon className={MENU_ICON_CLASS_NAME} />,
              onSelect: onAddCustomMcpServer,
            }
          : {
              key: "add-custom-mcp-server",
              label: labels.addCustomMcpServer ?? t("plugins.action.addCustomMcpServer"),
              icon: <McpIcon className={MENU_ICON_CLASS_NAME} />,
              onSelect: onAddCustomMcpServer,
            },
      );
    }
    if (
      mode === "browse" &&
      selectedTab === "plugins" &&
      onRequestPlugin &&
      requestPluginGate &&
      canShowPluginRequestAction(requestPluginGate)
    ) {
      next.push({
        key: "request-plugin",
        label: labels.requestPlugin,
        icon: <PluginIcon className={MENU_ICON_CLASS_NAME} />,
        onSelect: onRequestPlugin,
      });
    }
    return next;
  }, [
    labels,
    mode,
    onAddCustomMcpServer,
    onAddMarketplace,
    onCreateApp,
    offerAllCreators,
    onCreatePlugin,
    onImportPluginsAndSkills,
    onCreateSkill,
    onImportSkillsFromOtherClis,
    onRecordSkill,
    onRequestPlugin,
    onUploadPluginArchive,
    requestPluginGate,
    selectedTab,
    t,
  ]);
}

/** The Add menu alone, for pages that lay out their own toolbar (Settings › Plugins). */
export function PluginLibraryAddMenu({
  mode,
  selectedTab,
  labels = DEFAULT_HEADER_LABELS,
  triggerRef,
  ...createCallbacks
}: PluginLibraryCreateCallbacks & {
  readonly mode: PluginLibraryHeaderMode;
  readonly selectedTab: PluginLibraryBrowseTab;
  readonly labels?: PluginLibraryHeaderLabels | undefined;
  readonly triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
}) {
  const actions = usePluginLibraryHeaderActions({
    mode,
    selectedTab,
    labels,
    ...createCallbacks,
  });
  return <HeaderCreateMenu actions={actions} label={labels.create} triggerRef={triggerRef} />;
}

export function PluginLibraryHeaderActions({
  mode,
  selectedTab,
  labels = DEFAULT_HEADER_LABELS,
  refreshing = false,
  onManage,
  onRefresh,
  hideRefresh = false,
  createTriggerRef,
  search,
  ...createCallbacks
}: PluginLibraryHeaderActionsProps) {
  const actions = usePluginLibraryHeaderActions({
    mode,
    selectedTab,
    labels,
    ...createCallbacks,
  });
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2">
      {search}
      <div className="flex items-center">
        {hideRefresh ? null : (
          <IconButton
            variant="ghost"
            size="icon"
            label={labels.refresh}
            tooltip={labels.refresh}
            tooltipSide="bottom"
            aria-busy={refreshing || undefined}
            disabled={refreshing}
            onClick={onRefresh}
            className="sm:size-8"
          >
            <RefreshCwIcon
              className={cn("size-4", refreshing && "animate-spin motion-reduce:animate-none")}
            />
          </IconButton>
        )}
        {mode === "browse" && onManage ? (
          <IconButton
            variant="ghost"
            size="icon"
            label={labels.manage}
            tooltip={labels.manage}
            tooltipSide="bottom"
            data-plugin-library-focus-key="header:manage"
            onClick={() => onManage()}
            className="sm:size-8"
          >
            <SettingsIcon className="size-4" />
          </IconButton>
        ) : null}
      </div>
      {/* Codex hides Add on Skills while Create skill is unavailable. */}
      {mode === "browse" && selectedTab === "skills" && actions.every((a) => !a.onSelect) ? null : (
        <HeaderCreateMenu actions={actions} label={labels.create} triggerRef={createTriggerRef} />
      )}
    </div>
  );
}

export function PluginLibraryHeader({
  mode,
  selectedTab,
  labels = DEFAULT_HEADER_LABELS,
  refreshing = false,
  onTabChange,
  onManage,
  onExitManage,
  onRefresh,
  createTriggerRef,
  leading,
  hideBrowseTabs = false,
  hideActions = false,
  ...createCallbacks
}: PluginLibraryHeaderProps) {
  return (
    <div
      className="plugin-library-header flex w-full shrink-0 items-center gap-3"
      data-testid="plugin-library-header"
    >
      {leading}
      {mode === "browse" ? (
        hideBrowseTabs ? null : (
          <Tabs
            ariaLabel={labels.browseAria}
            selected={selectedTab}
            onSelect={onTabChange}
            tabs={BROWSE_TABS.map((tab) => ({
              id: tab,
              label: tab === "plugins" ? labels.plugins : labels.skills,
              domId: `plugins-tab-${tab}`,
              controls: "plugins-page-results",
            }))}
          />
        )
      ) : (
        <nav aria-label={labels.manage} className="flex min-w-0 items-center gap-1 text-ui">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="transition-colors plugin-library-motion"
            onClick={onExitManage}
          >
            {labels.plugins}
          </Button>
          <span aria-hidden="true" className="text-muted-foreground/50">
            /
          </span>
          <span aria-current="page" className="truncate px-1.5 py-1 font-medium text-foreground">
            {labels.manage}
          </span>
        </nav>
      )}
      <div className="flex-1" />
      {hideActions ? null : (
        <PluginLibraryHeaderActions
          mode={mode}
          selectedTab={selectedTab}
          labels={labels}
          refreshing={refreshing}
          onManage={onManage}
          onRefresh={onRefresh}
          createTriggerRef={createTriggerRef}
          {...createCallbacks}
        />
      )}
    </div>
  );
}

/**
 * Codex page header: a 24px title with the search/refresh/manage/Add toolbar on
 * the same row, and a one-line subtitle under it.
 */
export function PluginLibraryPageHeader({
  title,
  subtitle,
  actions,
}: {
  readonly title: ReactNode;
  readonly subtitle?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-2" data-testid="plugin-library-page-header">
      <PageHeader title={title} actions={actions} className="pt-0 pb-0" />
      {subtitle ? <p className="text-ui-lg leading-5 text-muted-foreground">{subtitle}</p> : null}
    </header>
  );
}

export {
  PillTabs as PluginLibraryPillTabs,
  type PillTab as PluginLibraryPillTab,
} from "./ui/pill-tabs";

/**
 * Codex section heading. A category heading is a link ("Popular ›") that opens
 * the category page; Installed-style headings sit on a hairline instead.
 */
export function PluginLibrarySectionHeader({
  title,
  count,
  onOpen,
  divided = false,
  trailing,
  testId,
}: {
  readonly title: string;
  readonly count?: number | undefined;
  readonly onOpen?: (() => void) | undefined;
  readonly divided?: boolean;
  readonly trailing?: ReactNode;
  readonly testId?: string;
}) {
  const label = (
    <SectionLabel action={trailing} className="flex min-w-0 items-center gap-1.5">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          data-testid={testId}
          className="group/section-link flex min-w-0 items-center gap-0.5 rounded-row text-left outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{title}</span>
          <ChevronRightIcon
            aria-hidden="true"
            className="size-4 shrink-0 transition-transform plugin-library-motion group-hover/section-link:translate-x-0.5"
          />
        </button>
      ) : (
        <span className="truncate" data-testid={testId}>
          {title}
        </span>
      )}
      {count === undefined ? null : <span className="tabular-nums">{count}</span>}
    </SectionLabel>
  );
  return divided ? <div className="border-b border-border/60 pb-3">{label}</div> : label;
}

/** What a plugin's mark is drawn from. */
type PluginMarkSource = Pick<ProviderPluginDescriptor, "id" | "name" | "interface">;

export function resolvePluginLogo(plugin: PluginMarkSource): string | undefined {
  return (
    plugin.interface?.logoUrl?.trim() ||
    plugin.interface?.logo?.trim() ||
    plugin.interface?.logoUrlDark?.trim() ||
    plugin.interface?.logoDark?.trim() ||
    undefined
  );
}

function resolvePluginBrand(plugin: PluginMarkSource): BrandArtwork | undefined {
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

/** An artwork image that stays hidden until it loads, so a broken address never shows. */
export function PluginArtworkImage({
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

/**
 * A plugin's own mark, drawn the same in the catalog, the settings list and its page: the Moss
 * mark for Moss's plugins, else its logo, else its brand glyph, else a glyph for what it does,
 * and the generic puzzle only when nothing names it. The caller draws the box around it.
 */
export function PluginArtwork({
  plugin,
  artworkCwd,
  large = false,
}: {
  readonly plugin: PluginMarkSource;
  readonly artworkCwd?: string | undefined;
  /** The detail page's bigger box. */
  readonly large?: boolean | undefined;
}) {
  const rawLogo = resolvePluginLogo(plugin);
  const logo = rawLogo ? resolvePluginArtworkUrl({ src: rawLogo, cwd: artworkCwd }) : undefined;
  // Remembered per address: a plugin whose files just arrived swaps a missing
  // mirror icon for its own, which must get its chance to load.
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const [loadedLogo, setLoadedLogo] = useState<string | null>(null);
  const logoFailed = logo !== undefined && failedLogo === logo;
  const logoLoaded = logo !== undefined && loadedLogo === logo && !logoFailed;

  if (isMossOfficialPlugin(plugin)) {
    return <MossLogo className={large ? "size-8" : "size-6"} />;
  }
  const glyphClassName = large ? "size-8" : "size-5";
  const brand = resolvePluginBrand(plugin);
  let fallbackArtwork: ReactNode;
  if (brand) {
    const BrandIcon = brand.icon;
    fallbackArtwork = (
      <BrandIcon
        aria-hidden="true"
        className={glyphClassName}
        style={{ color: readableBrandColor(brand.color) ?? "var(--foreground)" }}
      />
    );
  } else {
    const Icon = resolveResourceIcon(
      plugin.interface?.displayName ?? plugin.name,
      plugin.interface?.shortDescription ?? plugin.interface?.longDescription,
      PluginIcon,
    );
    fallbackArtwork = (
      <Icon aria-hidden="true" className={cn(glyphClassName, "text-muted-foreground")} />
    );
  }
  return (
    <>
      {!logo || !logoLoaded ? fallbackArtwork : null}
      {logo && !logoFailed ? (
        <PluginArtworkImage
          src={logo}
          loaded={logoLoaded}
          onLoad={() => setLoadedLogo(logo)}
          onError={() => setFailedLogo(logo)}
        />
      ) : null}
    </>
  );
}

export function PluginLibraryCardIconBox({
  children,
  className,
  style,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly style?: React.CSSProperties | undefined;
}) {
  return (
    <span
      className={cn(
        "plugin-library-card-icon relative flex shrink-0 items-center justify-center overflow-hidden rounded-control bg-card ring-1 ring-border/70 ring-inset",
        className,
      )}
      data-testid="plugin-library-card-icon"
      style={style}
    >
      {children}
    </span>
  );
}

export function PluginLibraryDetailIconBox({
  children,
  bordered = true,
}: {
  readonly children: ReactNode;
  readonly bordered?: boolean | undefined;
}) {
  return (
    <span
      className={cn(
        "plugin-library-detail-icon relative flex shrink-0 items-center justify-center overflow-hidden rounded-card bg-card",
        bordered && "ring-1 ring-border/70 ring-inset",
      )}
      data-testid="plugin-library-detail-icon"
    >
      {children}
    </span>
  );
}

export function PluginLibraryOneLineDescription({ children }: { readonly children: ReactNode }) {
  return (
    <span className="plugin-library-one-line" data-testid="plugin-library-one-line">
      {children}
    </span>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export interface PluginLibrarySearchInputProps {
  readonly value: string;
  readonly placeholder: string;
  readonly resultIds: readonly string[];
  readonly onChange: (value: string) => void;
  readonly onActivateResult: (id: string) => void;
  readonly onActiveResultChange?: ((id: string | null) => void) | undefined;
  readonly className?: string | undefined;
}

export function PluginLibrarySearchInput({
  value,
  placeholder,
  resultIds,
  onChange,
  onActivateResult,
  onActiveResultChange,
  className,
}: PluginLibrarySearchInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [activeResultId, setActiveResultId] = useState<string | null>(null);

  const updateActiveResult = (id: string | null) => {
    setActiveResultId(id);
    onActiveResultChange?.(id);
  };

  useEffect(() => {
    if (activeResultId !== null && !resultIds.includes(activeResultId)) {
      setActiveResultId(null);
      onActiveResultChange?.(null);
    }
  }, [activeResultId, onActiveResultChange, resultIds]);

  useEffect(() => {
    inputRef.current = document.getElementById("plugins-page-search") as HTMLInputElement | null;
    return () => {
      inputRef.current = null;
    };
  }, []);

  useEffect(() => {
    const focusSearch = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f") return;
      if (isEditableTarget(event.target) && event.target !== inputRef.current) return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposingKeyEvent(event)) return;
    if (resultIds.length === 0) return;
    const currentIndex = activeResultId === null ? -1 : resultIds.indexOf(activeResultId);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const initialIndex = delta > 0 ? 0 : resultIds.length - 1;
      const nextIndex =
        currentIndex < 0
          ? initialIndex
          : (currentIndex + delta + resultIds.length) % resultIds.length;
      updateActiveResult(resultIds[nextIndex] ?? null);
      return;
    }
    if (event.key === "Enter" && activeResultId !== null) {
      event.preventDefault();
      onActivateResult(activeResultId);
    }
  };

  return (
    <InputGroup className={cn("h-8 rounded-full bg-background/70 shadow-xs", className)}>
      <InputGroupAddon>
        <InputGroupText>
          <SearchIcon className="size-4 text-muted-foreground/60" />
        </InputGroupText>
      </InputGroupAddon>
      <InputGroupInput
        id="plugins-page-search"
        role="combobox"
        aria-label={placeholder}
        aria-controls="plugins-page-results"
        aria-expanded={resultIds.length > 0}
        aria-activedescendant={activeResultId ?? undefined}
        value={value}
        placeholder={placeholder}
        className="text-ui-lg"
        onChange={(event) => {
          updateActiveResult(null);
          onChange(event.target.value);
        }}
        onKeyDown={handleKeyDown}
      />
    </InputGroup>
  );
}

export function PluginLibraryTwoColumnGrid({ children }: { readonly children: ReactNode }) {
  return (
    <div className="plugin-library-grid-container">
      <div className="plugin-library-plugin-grid" data-testid="plugin-library-grid">
        {children}
      </div>
    </div>
  );
}

/**
 * Codex directory row on the shared {@link ListRow} (`lg`, whole row opens the detail): a 36px
 * icon tile, name (with an optional origin badge) over a one-line description where one is
 * given, and one trailing control — "+" before install, "…" once installed, ✓ for skills. The
 * row's hover surface bleeds past the column so the icon stays on the page's text edge.
 */
export function PluginLibraryRow({
  glyph,
  title,
  titleAccessory,
  description,
  action,
  onOpen,
  overflow,
  domId,
  focusKey,
  active = false,
  dimmed = false,
}: {
  glyph: ReactNode;
  title: string;
  titleAccessory?: ReactNode;
  description?: string | undefined;
  action: ReactNode;
  onOpen: (trigger: HTMLButtonElement) => void;
  overflow?: ReactNode;
  domId?: string;
  focusKey?: string;
  active?: boolean;
  dimmed?: boolean;
}) {
  return (
    <ListRow
      id={domId}
      size="lg"
      selected={active}
      data-search-result-active={active || undefined}
      className="-mx-ui-pad-md"
      onClick={(event) => onOpen(event.currentTarget as HTMLButtonElement)}
      hitAreaProps={{ "aria-label": title, "data-plugin-library-focus-key": focusKey }}
      leading={<span className={cn(dimmed && "opacity-60")}>{glyph}</span>}
      title={
        <span className={cn("flex min-w-0 items-center gap-1.5", dimmed && "opacity-60")}>
          <span className="truncate">{title}</span>
          {titleAccessory}
        </span>
      }
      description={
        description ? (
          <span className={cn(dimmed && "opacity-60")}>
            <PluginLibraryOneLineDescription>
              <span data-translation-skip="true">{description}</span>
            </PluginLibraryOneLineDescription>
          </span>
        ) : undefined
      }
      actions={
        <>
          {action}
          {overflow}
        </>
      }
    />
  );
}

/**
 * Codex's section expander: under a capped list it previews what is hidden
 * ("See Gmail, Figma and 3 more"); expanded, the same row reads "Show less".
 */
export function PluginLibraryExpandRow({
  expanded,
  collapsedLabel,
  expandedLabel,
  icons,
  onToggle,
}: {
  readonly expanded: boolean;
  readonly collapsedLabel: string;
  readonly expandedLabel: string;
  readonly icons?: ReactNode;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      data-testid="plugin-library-expand-row"
      className="mt-1 flex min-h-9 w-full items-center gap-3 rounded-row py-1.5 text-left text-ui-lg leading-relaxed text-muted-foreground outline-none transition-colors plugin-library-motion hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {!expanded && icons ? <span className="flex shrink-0 -space-x-1.5">{icons}</span> : null}
      <span className="min-w-0 truncate">{expanded ? expandedLabel : collapsedLabel}</span>
    </button>
  );
}
