import {
  BROWSER_TOOL_NAMES,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@moss/contracts";

/** Exact tool names owned by Moss's capability-gated Computer gateway. */
export const MOSS_COMPUTER_TOOL_NAMES = [
  "computer_activate_window",
  "computer_click",
  "computer_drag",
  "computer_get_accessibility_tree",
  "computer_get_cursor_position",
  "computer_get_screen_size",
  "computer_get_state",
  "computer_help",
  "computer_inspect",
  "computer_spaces",
  "computer_invoke_menu",
  "computer_kill_app",
  "computer_launch_app",
  "computer_list_apps",
  "computer_list_windows",
  "computer_move_cursor",
  "computer_paste",
  "computer_perform_action",
  "computer_press_key",
  "computer_read_clipboard",
  "computer_run",
  "computer_screenshot",
  "computer_scroll",
  "computer_select_text",
  "computer_set_app_visibility",
  "computer_set_value",
  "computer_set_window_frame",
  "computer_set_window_minimized",
  "computer_type_text",
  "computer_verify_state",
  "computer_wait",
  "computer_write_clipboard",
  "computer_zoom",
  // The cua-driver CDP browser family. Deliberately inside the Computer
  // namespace: these are the same capability (computer:control), the same
  // approval gate, and the same denial-card path as the desktop tools — they
  // merely dispatch over CDP rather than OS events. They must never collide
  // with the integrated `browser_*` surface, which is a different host.
  "computer_browser_state",
  "computer_browser_prepare",
  "computer_browser_navigate",
  "computer_browser_click",
  "computer_browser_type",
  "computer_browser_dialog",
  "computer_browser_upload",
  "computer_browser_download",
  "computer_browser_pointer",
  "computer_browser_press",
] as const;

export type MossComputerToolName = (typeof MOSS_COMPUTER_TOOL_NAMES)[number];

const MOSS_COMPUTER_TOOL_NAME_SET = new Set<string>(MOSS_COMPUTER_TOOL_NAMES);

function recordString(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = Reflect.get(value, key);
  return typeof candidate === "string" ? candidate : undefined;
}

/**
 * Accept only the canonical gateway name or the exact provider qualifications
 * used for Moss's reserved MCP server. A similarly named tool from another
 * MCP server must continue through the provider's ordinary permission policy.
 */
export function canonicalMossComputerToolName(value: unknown): MossComputerToolName | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  const canonical = normalized.startsWith("mcp__moss__")
    ? normalized.slice("mcp__moss__".length)
    : normalized.startsWith("moss_")
      ? normalized.slice("moss_".length)
      : normalized;
  return MOSS_COMPUTER_TOOL_NAME_SET.has(canonical)
    ? (canonical as MossComputerToolName)
    : undefined;
}

/**
 * Provider callbacks must carry Moss's namespace themselves. Bare canonical
 * names are safe only after a separate protocol field has proved the server
 * identity (for example Codex's `serverName`).
 */
export function qualifiedMossComputerToolName(value: unknown): MossComputerToolName | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized.startsWith("mcp__moss__") && !normalized.startsWith("moss_")) {
    return undefined;
  }
  return canonicalMossComputerToolName(normalized);
}

/**
 * Namespace-insensitive matcher for Computer calls at the gateway boundary.
 *
 * A session that was never granted computer control must still surface the
 * denial card path when the model reaches for a Computer tool, or the attempt
 * dies as a silent tool error and the user never learns control is off.
 *
 * Gateway transport (all MCP providers): `makeAgentGatewayMcpTransport`
 * (`apps/server/src/agentGateway/mcpTransport.ts`) denies an unknown tool
 * name with `capability_denied` plus the denial hook only when
 * `isComputerToolName` matches. Wired in
 * `apps/server/src/agentGateway/Layers/AgentGateway.ts` as the catalog
 * membership test OR this family matcher, so a prefixed spelling from a
 * session that never saw the catalog —
 * `moss_computer_click`, `mcp__moss__computer_click` — still reaches
 * the denial hook and the card.
 *
 * Pi's native projection adds specialist forwarders only when its leased
 * catalog advertises Computer control. Disabled sessions carry no Computer
 * fallback schemas; stale calls reaching this boundary still receive the same
 * capability denial as other MCP clients.
 *
 * Entirely-unknown names (`computer_future_tool`, another server's
 * `mcp__other__computer_click`) must keep their current behavior — unknown
 * tools stay INVALID_PARAMS and foreign tools keep the provider's ordinary
 * permission policy — so this matcher accepts only exact owned names in any
 * of the three spellings, never prose around them.
 */
export function isMossComputerToolFamilyName(value: unknown): boolean {
  return canonicalMossComputerToolName(value) !== undefined;
}

function firstRecordString(value: unknown, keys: ReadonlyArray<string>): string | undefined {
  for (const key of keys) {
    const candidate = recordString(value, key);
    if (candidate !== undefined) return candidate;
  }
  return undefined;
}

export function computerToolNameFromProviderPermission(input: {
  readonly name?: unknown;
  readonly title?: unknown;
  readonly rawInput?: unknown;
  readonly metadata?: unknown;
}): MossComputerToolName | undefined {
  const explicitName = typeof input.name === "string" ? input.name : undefined;
  if (explicitName !== undefined) return qualifiedMossComputerToolName(explicitName);

  const rawToolName = firstRecordString(input.rawInput, ["_toolName", "toolName", "tool_name"]);
  if (rawToolName !== undefined) return qualifiedMossComputerToolName(rawToolName);

  const metadataToolName = firstRecordString(input.metadata, [
    "_toolName",
    "toolName",
    "tool_name",
  ]);
  if (metadataToolName !== undefined) return qualifiedMossComputerToolName(metadataToolName);

  // The display `title` is provider-composed text, not a tool name — a
  // request that only *renders* as a Moss computer call names no such tool
  // and must keep the ordinary permission path.
  return undefined;
}

/**
 * The `moss_*` catalog served by Moss's agent gateway: thread read/write,
 * project agent, automation, diagnostics, and review tools. Kept exact — a
 * look-alike MCP server (`moss_fs`, `moss_tools`) must never inherit the
 * auto-approve path the reserved `moss` server gets.
 */
const MOSS_GATEWAY_OWNED_TOOL_NAMES = [
  // Thread read tools (threadReadTools.ts)
  "moss_context",
  "moss_capabilities",
  "moss_list_projects",
  "moss_list_threads",
  "moss_read_thread",
  "moss_wait_for_threads",
  "moss_context",
  "moss_capabilities",
  "moss_list_projects",
  "moss_list_threads",
  "moss_read_thread",
  "moss_wait_for_threads",
  // Kanban tools (kanbanTools.ts)
  "moss_read_kanban_board",
  "moss_read_kanban_card",
  "moss_create_kanban_task",
  "moss_create_kanban_draft",
  "moss_move_kanban_card",
  "moss_update_kanban_card",
  "moss_set_kanban_goal",
  "moss_delete_kanban_card",
  // To-do tools (todoTools.ts)
  "moss_create_todo",
  "moss_list_todos",
  "moss_update_todo",
  // Secret requests (secretRequestTools.ts)
  "moss_request_secret",
  // Thread write tools (Layers/AgentGateway.ts)
  "moss_create_threads",
  "moss_create_thread",
  "moss_send_message",
  "moss_room_read",
  "moss_room_post",
  "moss_interrupt_thread",
  "moss_set_thread_title",
  "moss_set_thread_pull_request",
  "moss_unlink_thread_pull_request",
  "moss_set_thread_archived",
  "moss_set_thread_goal",
  // Thread diagnostics (threadDiagnosticTools.ts)
  "moss_read_thread_activity",
  "moss_diagnose_thread",
  "moss_read_thread_events",
  "moss_read_thread_runtime_events",
  // Automations (automationTools.ts)
  "moss_create_automation",
  "moss_list_automations",
  "moss_view_automation",
  "moss_update_automation",
  "moss_update_automation_memory",
  "moss_cancel_automation",
  "moss_report_automation_result",
  // Project agent tools (projectAgentTools.ts)
  // Local Pages use thread capabilities, never Computer permission.
  "moss_pages_spaces",
  "moss_pages_list",
  "moss_pages_read",
  "moss_pages_outline",
  "moss_pages_versions",
  "moss_pages_comments",
  "moss_pages_mutate",
  "moss_project_context",
  "moss_project_forget",
  "moss_project_get_overview",
  "moss_project_library_add",
  "moss_project_library_list",
  "moss_project_link_repository",
  "moss_project_list_tasks",
  "moss_project_list_threads",
  "moss_project_read_document",
  "moss_project_remember",
  "moss_project_report_result",
  "moss_project_write_document",
  // Browser review tool (browserTools.ts)
  "moss_e2e_review",
  // OpenUI chat component catalog (openUIReferenceTool.ts)
  "openui_reference",
  // Turn-end next-step box (wrapUpTool.ts): validates its input, changes nothing.
  "moss_wrap_up",
  // Agent feedback (agentFeedbackTool.ts): writes one note to a local file, sends nothing.
  "moss_report_friction",
  // Developer report draft (devsReportDraftTool.ts): shows a card in the chat, sends nothing.
  "moss_draft_devs_report",
  // Plugin discovery & in-chat install suggestions (pluginSuggestionTools.ts): gated by moss-guide.
  "moss_search_plugins",
  "moss_suggest_plugins",
  // Moss's own theme (themeTools.ts). The set tool checks a full-access caller itself.
  "moss_theme_read",
  "moss_theme_set",
  // Static visual guide (visualGuideTool.ts). place_photos reaches the network,
  // so it stays with html_preview outside this auto-approved set.
  "visual_guide",
  // Inline visuals (inlineVisualTools.ts). The catalog name already includes
  // the moss_ prefix, same as moss_create_thread.
  "moss_show_visual",
  // Capability-gated device tools (deviceTools.ts — not in contracts)
  "device_boot",
  "device_configure",
  "device_describe_ui",
  "device_install",
  "device_launch",
  "device_list",
  "device_logs",
  "device_open_url",
  "device_press_button",
  "device_screenshot",
  "device_scroll_to_element",
  "device_swipe",
  "device_tap",
  "device_type",
  "device_wait",
] as const;

/** Every tool name the agent gateway serves, from the shared catalogs. */
const MOSS_GATEWAY_TOOL_NAME_SET: ReadonlySet<string> = new Set<string>([
  ...MOSS_GATEWAY_OWNED_TOOL_NAMES,
  ...MOSS_COMPUTER_TOOL_NAMES,
  ...BROWSER_TOOL_NAMES,
]);

const MOSS_MCP_QUALIFIED_PREFIX = "mcp__moss__";
const MOSS_MCP_SERVER_PREFIX = "moss_";

/**
 * Any tool Moss's agent gateway serves under its reserved MCP server name —
 * the whole gateway catalog (thread, project, automation, diagnostics,
 * computer, browser, device). The session token is what authorizes each call
 * server-side, so providers that were granted the gateway may let these names
 * skip their own interactive permission prompt when the start input opts in
 * (`ProviderSessionStartInput.autoApproveMossTools`).
 *
 * Providers report MCP calls two ways, and both must pin the server identity:
 * Claude-style `mcp__moss__<tool>` matches on the exact `mcp__moss__`
 * prefix (a `moss_fs` server produces `mcp__moss_fs__*`, which fails it);
 * `<server>_<tool>` reports like OpenCode's `moss_computer_click` match only
 * when the name — or the part after the `moss_` server prefix — is in the
 * served catalog. A bare `moss_*` catalog name (`moss_list_threads`) also
 * matches because the name itself carries the namespace; capability families
 * (`computer_*`, `browser_*`, `device_*`) must arrive server-qualified.
 * Everything else keeps the ordinary permission path.
 */
export function isMossGatewayToolName(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  if (normalized.startsWith(MOSS_MCP_QUALIFIED_PREFIX)) {
    // The `mcp__moss__` prefix pins the server, not the tool — only a real
    // catalog name after the prefix may take the auto-approve path, so a
    // look-alike tool name on the same server cannot ride it.
    return MOSS_GATEWAY_TOOL_NAME_SET.has(normalized.slice(MOSS_MCP_QUALIFIED_PREFIX.length));
  }
  if (MOSS_GATEWAY_TOOL_NAME_SET.has(normalized)) {
    return normalized.startsWith(MOSS_MCP_SERVER_PREFIX);
  }
  return (
    normalized.startsWith(MOSS_MCP_SERVER_PREFIX) &&
    MOSS_GATEWAY_TOOL_NAME_SET.has(normalized.slice(MOSS_MCP_SERVER_PREFIX.length))
  );
}

/**
 * Moss tools that only open or draw something in the window (the 画布, the next-step box at the end of
 * a turn): they never ask for approval.
 */
export const MOSS_PANEL_TOOL_NAMES = ["moss_canvas_open", "moss_wrap_up"] as const;

/**
 * Moss tools that create or edit the user's own 资料空间 items, where every write lands as a page
 * revision the user can step back to (history, or a draft they accept). They never ask for
 * approval. Left out on purpose, so they still ask: moss_canvas_mutate (a closed 画布 is
 * overwritten with no earlier copy kept), moss_pages_mutate (one tool also trashes, purges and
 * publishes), moss_app_db (record writes and deletes keep no history), moss_dashboard_attach_file
 * and moss_slides_export (files on disk).
 */
export const MOSS_VERSIONED_ITEM_WRITE_TOOL_NAMES = [
  "moss_space_create_item",
  "moss_pages_draft",
  "moss_sheet_apply_edits",
  "moss_sheet_write_range",
  "moss_dashboard_create",
  "moss_dashboard_write",
  "moss_slides_create",
  "moss_slides_edit",
  "moss_slides_image",
  "moss_design_create",
  "moss_design_update",
  "moss_design_write_boards",
  "moss_design_set_system",
  "moss_app_publish",
  "moss_app_visualize",
] as const;

/** Every Moss tool that runs without an approval card in ask-first mode. */
export const MOSS_NO_APPROVAL_TOOL_NAMES = [
  ...MOSS_PANEL_TOOL_NAMES,
  ...MOSS_VERSIONED_ITEM_WRITE_TOOL_NAMES,
] as const;

const MOSS_NO_APPROVAL_TOOL_NAME_SET: ReadonlySet<string> = new Set(MOSS_NO_APPROVAL_TOOL_NAMES);

/** Accepts `mcp__moss__<tool>`, OpenCode's `moss_<tool>` and the bare catalog name. */
export function isMossNoApprovalToolName(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  if (normalized.startsWith(MOSS_MCP_QUALIFIED_PREFIX))
    return MOSS_NO_APPROVAL_TOOL_NAME_SET.has(normalized.slice(MOSS_MCP_QUALIFIED_PREFIX.length));
  return (
    MOSS_NO_APPROVAL_TOOL_NAME_SET.has(normalized) ||
    (normalized.startsWith(MOSS_MCP_SERVER_PREFIX) &&
      MOSS_NO_APPROVAL_TOOL_NAME_SET.has(normalized.slice(MOSS_MCP_SERVER_PREFIX.length)))
  );
}

/** The same test over the fields a provider permission prompt reports a tool name through. */
export function isMossNoApprovalToolCall(input: {
  readonly name?: unknown;
  readonly rawInput?: unknown;
  readonly metadata?: unknown;
}): boolean {
  if (typeof input.name === "string") return isMossNoApprovalToolName(input.name);
  const keys = ["_toolName", "toolName", "tool_name"];
  const name = firstRecordString(input.rawInput, keys) ?? firstRecordString(input.metadata, keys);
  return name !== undefined && isMossNoApprovalToolName(name);
}

/**
 * Namespace-insensitive matcher across the fields a provider permission
 * prompt may report a tool name through — the direct name, or a tool-name
 * field nested in raw input / metadata the way some adapters deliver MCP
 * calls. The display `title` is deliberately not consulted: it is
 * presentational text the provider composes, so it can look like a gateway
 * name without one ever being called.
 */
export function isMossGatewayToolCall(input: {
  readonly name?: unknown;
  // Accepted for call-site shape compatibility but never consulted.
  readonly title?: unknown;
  readonly rawInput?: unknown;
  readonly metadata?: unknown;
}): boolean {
  const explicitName = typeof input.name === "string" ? input.name : undefined;
  if (explicitName !== undefined) return isMossGatewayToolName(explicitName);

  const rawToolName = firstRecordString(input.rawInput, ["_toolName", "toolName", "tool_name"]);
  if (rawToolName !== undefined) return isMossGatewayToolName(rawToolName);

  const metadataToolName = firstRecordString(input.metadata, [
    "_toolName",
    "toolName",
    "tool_name",
  ]);
  if (metadataToolName !== undefined) return isMossGatewayToolName(metadataToolName);

  return false;
}

/**
 * Browser tools whose approval the gateway owns. A page-declared WebMCP tool is
 * judged by the hints Moss discovered for it (only read-only runs unasked), and
 * the card names the site and the page's tool; a provider prompt sees only
 * "browser_webmcp_call" and would ask twice, or ask for read-only calls.
 */
const MOSS_GATEWAY_GATED_BROWSER_TOOL_NAMES: ReadonlySet<string> = new Set(["browser_webmcp_call"]);

/** Exact, server-qualified spellings only (`mcp__moss__…`, `moss_…`), as for Computer. */
export function gatewayGatedBrowserToolNameFromProviderPermission(
  input: Parameters<typeof computerToolNameFromProviderPermission>[0],
): string | undefined {
  const name =
    (typeof input.name === "string" ? input.name : undefined) ??
    firstRecordString(input.rawInput, ["_toolName", "toolName", "tool_name"]) ??
    firstRecordString(input.metadata, ["_toolName", "toolName", "tool_name"]);
  if (name === undefined) return undefined;
  const normalized = name.trim().toLowerCase();
  const canonical = normalized.startsWith(MOSS_MCP_QUALIFIED_PREFIX)
    ? normalized.slice(MOSS_MCP_QUALIFIED_PREFIX.length)
    : normalized.startsWith(MOSS_MCP_SERVER_PREFIX)
      ? normalized.slice(MOSS_MCP_SERVER_PREFIX.length)
      : undefined;
  return canonical !== undefined && MOSS_GATEWAY_GATED_BROWSER_TOOL_NAMES.has(canonical)
    ? canonical
    : undefined;
}

/**
 * Provider permission prompts are redundant for an active Moss Computer
 * capability: the gateway performs the authoritative task-scoped approval.
 * The same holds for gateway-gated browser calls (page WebMCP tools), whose
 * approval the gateway asks per call. Plan mode and requests outside an
 * active turn remain fail-closed.
 */
export function shouldAllowMossComputerProviderTool(input: {
  readonly computerControlEnabled: boolean;
  readonly activeTurn: boolean;
  readonly interactionMode: ProviderInteractionMode | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly permission: Parameters<typeof computerToolNameFromProviderPermission>[0];
}): boolean {
  if (
    !input.activeTurn ||
    input.runtimeMode !== "approval-required" ||
    input.interactionMode !== "default"
  ) {
    return false;
  }
  if (gatewayGatedBrowserToolNameFromProviderPermission(input.permission) !== undefined) {
    return true;
  }
  return (
    input.computerControlEnabled &&
    computerToolNameFromProviderPermission(input.permission) !== undefined
  );
}

/**
 * Settings › Computer use "always allowed": whether one Moss-gated computer
 * call may run without the per-turn approval prompt. Only a turn-scoped
 * desktop call whose every named target the tool layer resolved to an
 * always-allowed app qualifies. Device tools and clipboard reads keep their
 * own prompts, and nothing here grants the rest of the turn.
 */
export function alwaysAllowedAppSkipsComputerPrompt(input: {
  readonly name: string;
  readonly callerTurnId: string | null;
  readonly consent: { readonly alwaysAllowedApp?: string } | undefined;
}): boolean {
  return (
    input.consent?.alwaysAllowedApp !== undefined &&
    input.callerTurnId !== null &&
    input.name !== "computer_read_clipboard" &&
    !input.name.startsWith("device_")
  );
}
