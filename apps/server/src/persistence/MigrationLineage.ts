import { Effect, ServiceMap } from "effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export type MigrationTrackerRow = {
  readonly migration_id: number;
  readonly name: string;
};

export type MigrationSchemaDataFingerprint = {
  readonly effects: ReadonlyArray<string>;
};

export type MigrationLineageClassification =
  | { readonly kind: "fresh-or-untracked" }
  | {
      readonly kind: "moss-prefix";
      readonly highWaterMark: number;
      /**
       * Set when a newer Moss wrote migrations from this ID on and its reader floor lets this
       * build open the database without them; nothing at or above it runs or is undone.
       */
      readonly newerMigrationsIgnoredFrom?: number;
    }
  | {
      readonly kind: "mossbot-161-prefix";
      readonly highWaterMark: 161;
      readonly firstDivergedId: 161;
    }
  | {
      readonly kind: "moss-3cefd5a-prefix";
      readonly highWaterMark: number;
      readonly firstDivergedId: 53;
    }
  | {
      readonly kind: "t3code-import-prefix";
      readonly highWaterMark: number;
      readonly firstDivergedId: 17;
    }
  | {
      readonly kind: "too-new";
      readonly highWaterMark: number;
      readonly latestSupportedMigrationId: number;
    }
  | {
      readonly kind: "unknown-or-mixed";
      readonly highWaterMark: number | null;
      readonly firstDivergedId: number | null;
      readonly expectedName: string;
      readonly recordedName: string;
      readonly detail: string;
    };

/** Lineages that re-run migrations from their divergence, in one transaction, after a durable backup. */
export const isAdoptedImportLineage = (
  classification: MigrationLineageClassification,
): classification is Extract<
  MigrationLineageClassification,
  { readonly kind: "moss-3cefd5a-prefix" | "t3code-import-prefix" | "mossbot-161-prefix" }
> =>
  classification.kind === "moss-3cefd5a-prefix" ||
  classification.kind === "t3code-import-prefix" ||
  classification.kind === "mossbot-161-prefix";

const COMMON_DESCRIPTOR = [
  [1, "OrchestrationEvents"],
  [2, "OrchestrationCommandReceipts"],
  [3, "CheckpointDiffBlobs"],
  [4, "ProviderSessionRuntime"],
  [5, "Projections"],
  [6, "ProjectionThreadSessionRuntimeModeColumns"],
  [7, "ProjectionThreadMessageAttachments"],
  [8, "ProjectionThreadActivitySequence"],
  [9, "ProviderSessionRuntimeMode"],
  [10, "ProjectionThreadsRuntimeMode"],
  [11, "OrchestrationThreadCreatedRuntimeMode"],
  [12, "ProjectionThreadsInteractionMode"],
  [13, "ProjectionThreadProposedPlans"],
  [14, "ProjectionThreadProposedPlanImplementation"],
  [15, "ProjectionTurnsSourceProposedPlan"],
  [16, "CanonicalizeModelSelections"],
  [17, "ThreadHandoffMetadata"],
  [18, "ProjectionThreadMessageMentions"],
  [19, "ProjectionThreadsEnvMode"],
  [20, "ProjectionThreadsForkSource"],
  [21, "ProjectionThreadsAssociatedWorktree"],
  [22, "ProjectionThreadsAssociatedWorktreeBranch"],
  [23, "ProjectionThreadsAssociatedWorktreeRef"],
  [24, "ProjectionThreadsArchivedAt"],
  [25, "ProjectionThreadsSubagents"],
  [26, "ProjectionThreadShellSummary"],
  [27, "BackfillProjectionThreadShellSummary"],
  [28, "ProjectionProjectsKind"],
  [29, "ProjectionThreadsLastKnownPr"],
  [30, "ProjectionThreadMessagesDispatchMode"],
  [31, "ProjectionThreadsCreateBranchFlowCompleted"],
  [32, "ReconcileImportedSchemaLineage"],
  [33, "ProjectionThreadsSidechatSource"],
  [34, "AuthAccessManagement"],
  [35, "NormalizeLegacyModelSelectionOptions"],
  [36, "ProjectionThreadsPinned"],
  [37, "ProjectionSnapshotCapIndexes"],
  [38, "ReconcileLegacySidechatSource"],
  [39, "ReconcileLegacyPinnedThreads"],
  [40, "ProjectionThreadsPinnedMessagesNotes"],
  [41, "ProjectionProjectsPinned"],
  [42, "ProjectionThreadsMarkers"],
  [43, "ProfileStatsIndexes"],
  [44, "Automations"],
  [45, "AutomationPolicies"],
  [46, "AutomationCompletionPolicy"],
  [47, "AutomationCompletionPolicyVersion"],
  [48, "AutomationCompletionEvaluationBacklog"],
  [49, "ProjectionThreadMessagesDispatchOrigin"],
  [50, "ProfileStatsArchive"],
  [51, "ProfileStatsDeletedTokensModel"],
  [52, "ProjectionThreadUserMessageSummaryIndex"],
] as const;

const MOSS_DESCRIPTOR_SUFFIX = [
  [53, "MossAccountControlPlane"],
  [54, "ProjectionThreadSessionProviderInstance"],
  [55, "ProviderSessionRuntimeInstanceId"],
  [56, "ProfileStatsDeletedTurnsProviderInstance"],
  [57, "ProfileStatsDeletedTokensProviderInstance"],
  [58, "ClearAutomationDefinitionProviderOptions"],
  [59, "ClearAutomationRunProviderOptions"],
  [60, "ScrubOrchestrationEventProviderOptions"],
  [61, "MossCloudAccountBindings"],
  [62, "BackfillThreadActivitySequence"],
  [63, "ProjectPullRequestPins"],
  [64, "DurableProviderCommandDelivery"],
  [65, "ManagedAttachments"],
  [66, "CommandReceiptFingerprints"],
  [67, "ThreadScopedProjectionMessageIdentity"],
  [68, "ThreadScopedPendingApprovalIdentity"],
  [69, "ProviderSessionLifecycleGeneration"],
  [70, "PendingApprovalLifecycleGeneration"],
  [71, "PendingApprovalSettlementState"],
  [72, "PendingInteractionSettlementParity"],
  [73, "ProjectionMessageCausalSequence"],
  [74, "DurableProviderCommandDeliveryCutover"],
  [75, "DurableQueuedTurnPromotions"],
  [76, "DurableProviderRuntimeEvents"],
  [77, "ProviderDeliveryReconciliation"],
  [78, "GitHandoffOperations"],
  [79, "ScrubCodexOrchestrationEventBinaryPath"],
  [80, "AgentGatewayOperations"],
  [81, "ProjectionThreadsGatewayProvenance"],
  [82, "AgentGatewayOperationRetention"],
  [83, "OperationalDiagnostics"],
  [84, "ExternalMcpIntegrations"],
  [85, "ExternalMcpActiveCapacity"],
  [86, "ExternalMcpHardening"],
  [87, "ExternalMcpCompensatingCapacity"],
  [88, "ExternalMcpLiveTurnCapacity"],
  [89, "Spaces"],
  [90, "ExternalMcpProjectScope"],
  [91, "AutomationProposals"],
  [92, "AutomationMemory"],
  [93, "AutomationHeartbeatEligibility"],
  [94, "AutomationNotificationPolicy"],
  [95, "AutomationSettings"],
  [96, "NormalizeStudioThreadWorkspaces"],
  [97, "DropUnusedOrchestrationEventIndexes"],
  [98, "ProjectionThreadsSettledAt"],
  [99, "RecoverRetentionHiddenThreads"],
  [100, "ProjectionThreadMessageTextSegments"],
  [101, "AutomationFailureTolerance"],
  [102, "BackfillAutomationRunThreadSource"],
  [103, "BackfillMaxIterationsDisabledReason"],
  [104, "ProjectionThreadsGoal"],
  [105, "ProjectionThreadsGoalTiming"],
  [106, "ProjectionThreadsGoalAchievements"],
] as const;

const UPSTREAM_DESCRIPTOR_SUFFIX = [
  [53, "BackfillThreadActivitySequence"],
  [54, "DurableProviderCommandDelivery"],
  [55, "ManagedAttachments"],
  [56, "CommandReceiptFingerprints"],
  [57, "ThreadScopedProjectionMessageIdentity"],
  [58, "ThreadScopedPendingApprovalIdentity"],
  [59, "ProviderSessionLifecycleGeneration"],
  [60, "PendingApprovalLifecycleGeneration"],
  [61, "PendingApprovalSettlementState"],
  [62, "PendingInteractionSettlementParity"],
  [63, "ProjectionMessageCausalSequence"],
  [64, "DurableProviderCommandDeliveryCutover"],
  [65, "DurableQueuedTurnPromotions"],
  [66, "DurableProviderRuntimeEvents"],
  [67, "ProviderDeliveryReconciliation"],
  [68, "GitHandoffOperations"],
  [69, "ProjectPullRequestPins"],
  [70, "AgentGatewayOperations"],
  [71, "ProjectionThreadsGatewayProvenance"],
  [72, "AgentGatewayOperationRetention"],
  [73, "OperationalDiagnostics"],
  [74, "ExternalMcpIntegrations"],
  [75, "ExternalMcpActiveCapacity"],
  [76, "ExternalMcpHardening"],
  [77, "ExternalMcpCompensatingCapacity"],
  [78, "ExternalMcpLiveTurnCapacity"],
  [79, "Spaces"],
  [80, "ExternalMcpProjectScope"],
  [81, "AutomationProposals"],
  [82, "AutomationMemory"],
  [83, "AutomationHeartbeatEligibility"],
  [84, "AutomationNotificationPolicy"],
  [85, "AutomationSettings"],
  [86, "NormalizeStudioThreadWorkspaces"],
  [87, "DropUnusedOrchestrationEventIndexes"],
  [88, "ProjectionThreadsSettledAt"],
  [89, "RecoverRetentionHiddenThreads"],
  [90, "ProjectionThreadMessageTextSegments"],
  [91, "AutomationFailureTolerance"],
  [92, "BackfillAutomationRunThreadSource"],
  [93, "BackfillMaxIterationsDisabledReason"],
  [94, "ProjectionThreadsGoal"],
  [95, "ProjectionThreadsGoalTiming"],
  [96, "ProjectionThreadsGoalAchievements"],
  [97, "ProjectionThreadsSidechatLifecycle"],
  [98, "MigrateKiloToOpenCode"],
  [99, "InvalidateProjectionThreadsCursor"],
] as const;

// v0.5.4/v0.5.5 shipped the pull-request pins migration at 54 before
// upstream reserved that slot for provider delivery. This is the only
// historical upstream suffix accepted outside the immutable current
// descriptor, and it still requires schema fingerprint proof plus a durable
// backup before Moss adopts it.
const UPSTREAM_V055_DESCRIPTOR_SUFFIX = [
  [53, "BackfillThreadActivitySequence"],
  [54, "ProjectPullRequestPins"],
] as const;

export const SUPPORTED_HISTORICAL_UPSTREAM_IDENTITIES: ReadonlyArray<readonly [number, string]> =
  Object.freeze([[54, "ProjectPullRequestPins"]]);

export const MOSS_RELEASED_DESCRIPTOR: ReadonlyArray<readonly [number, string]> = Object.freeze([
  ...COMMON_DESCRIPTOR,
  ...MOSS_DESCRIPTOR_SUFFIX,
  [107, "ProjectionSidebarSections"],
  [108, "ProjectionThreadsArchiveSidebarPlacement"],
  [109, "ProjectionSidebarThreadOrder"],
  [110, "ProjectionSidebarProjectOrder"],
  [111, "ProjectionThreadsSidechatLifecycle"],
  [112, "MigrateKiloToOpenCode"],
  [113, "ProjectionThreadMessageRealtimeHandoffId"],
  [114, "InvalidateProjectionThreadsCursor"],
  [115, "MessageTextChunks"],
  [116, "RemoveTranscriptMarkers"],
  [117, "ProjectionThreadMessagesTurnBoundary"],
  [118, "ClaudeTokenAccounting"],
  // Upstream's 104-118 series lands after Moss's frozen 118 in this lineage
  // (same bodies, renumbered past the Moss-only range).
  [119, "ProjectionThreadsClaudeCacheReview"],
  [120, "AsyncUserInput"],
  [121, "ProjectImportOrigins"],
  [122, "ProjectionThreadsHumanMessage"],
  [123, "GatewayCompletions"],
  [124, "ProjectAgent"],
  [125, "Groups"],
  [126, "GroupLibraryHosting"],
  [127, "CoordinatorAppearance"],
  [128, "ProjectAgentWakeCursor"],
  [129, "ProjectAgentLifecycle"],
  [130, "ProjectAgentManagedWorkers"],
  [131, "ProjectAgentWorkerRecovery"],
  [132, "WorkerMonitoringLiveness"],
  [133, "ProfileStatsDeletedProviderInstances"],
  [134, "ProjectionTurnsPendingMessageIndex"],
  [135, "Todos"],
  [136, "ProjectionThreadsSidechatContext"],
  [137, "ProjectImportHistory"],
  [138, "HubWork"],
  [139, "ProjectionThreadsSnooze"],
  [140, "PullRequestAutoFix"],
  [141, "Library"],
  // Upstream v1.0.1's 131_ProjectSourceFolders lands past the frozen Moss 141.
  [142, "ProjectSourceFolders"],
  [143, "ExternalMcpTurnCapacityRecovery"],
  [144, "ProjectionTurnsWorkspaceInitialization"],
  [145, "ProjectionThreadsForkSourceMessage"],
  [146, "LibraryMediaDeletions"],
  // Upstream v1.0.6's turn-activity index, appended so released Moss databases
  // retain their existing migration IDs through 146.
  [147, "ProjectionMessageTurnActivityIndex"],
  [148, "Pages"],
  [149, "AutomationCreateRequests"],
  [150, "GuestShares"],
  [151, "SpaceItems"],
  [152, "PageApps"],
  [153, "PageAppData"],
  [154, "PageAppCapabilities"],
  [155, "PageDrafts"],
  [156, "PagesRealtime"],
  [157, "PagesSharing"],
  [158, "PagesSites"],
  [159, "PageTypes"],
  [160, "PageAppearance"],
  [161, "ProjectionThreadMessagesDispatchSourceThread"],
  [162, "PageGuestAuthors"],
  [163, "PageRealtimeCuts"],
  [164, "PageAppPublications"],
  [165, "PageRoomPrivateStores"],
  [166, "Mossbot"],
  [167, "UsageAnalyticsDeletedTokens"],
  [168, "PageItemKindsOpen"],
  [169, "PageDocStyleAndTextComments"],
  [170, "ProjectionThreadsPullRequestLinks"],
  [171, "PageAssistantThread"],
  [172, "ProjectionThreadsListedAfterFirstSend"],
  [173, "ProjectionThreadsCanvasEditedAt"],
  [174, "ProjectionThreadSessionSteering"],
  [175, "PageAppPinnedAndStarters"],
  [176, "ProjectionThreadsSpaceItem"],
]);

export const UPSTREAM_3CEFD5A_DESCRIPTOR: ReadonlyArray<readonly [number, string]> = Object.freeze([
  ...COMMON_DESCRIPTOR,
  ...UPSTREAM_DESCRIPTOR_SUFFIX,
]);

// Released upstream v0.8.4 extends the frozen 3cefd5a lineage. Adoption still
// requires all schema/data fingerprints and a durable pre-migration backup.
const UPSTREAM_V084_DESCRIPTOR_SUFFIX = [
  [100, "MessageTextChunks"],
  [101, "RemoveTranscriptMarkers"],
  [102, "ProjectionThreadMessagesTurnBoundary"],
  [103, "ClaudeTokenAccounting"],
] as const;
export const UPSTREAM_V084_DESCRIPTOR: ReadonlyArray<readonly [number, string]> = Object.freeze([
  ...UPSTREAM_3CEFD5A_DESCRIPTOR,
  ...UPSTREAM_V084_DESCRIPTOR_SUFFIX,
]);

export const UPSTREAM_V055_DESCRIPTOR: ReadonlyArray<readonly [number, string]> = Object.freeze([
  ...COMMON_DESCRIPTOR,
  ...UPSTREAM_V055_DESCRIPTOR_SUFFIX,
]);

const UPSTREAM_REQUIRED_EFFECTS = new Map<number, ReadonlyArray<string>>([
  [53, ["data:thread-activity-sequences-backfilled"]],
  [54, ["data:reserved-provider-delivery-noop"]],
  [
    55,
    [
      "table:managed_attachment_blobs",
      "table:managed_attachment_cleanup_jobs",
      "index:idx_managed_attachment_cleanup_jobs_due",
    ],
  ],
  [
    56,
    [
      "column:orchestration_command_receipts:fingerprint_version",
      "column:orchestration_command_receipts:command_fingerprint",
    ],
  ],
  [
    57,
    [
      "primary-key:projection_thread_messages:thread_id,message_id",
      "index:idx_projection_thread_messages_message_id",
    ],
  ],
  [58, ["effect:thread-scoped-pending-interaction-identity"]],
  [59, ["column:provider_session_runtime:lifecycle_generation"]],
  [60, ["effect:pending-interaction-lifecycle-generation"]],
  [61, ["effect:pending-interaction-settlement-columns"]],
  [
    62,
    [
      "table:projection_pending_interactions",
      "index:idx_projection_pending_interactions_request_id",
    ],
  ],
  [
    63,
    [
      "column:projection_thread_messages:sequence",
      "index:idx_projection_thread_messages_thread_sequence",
    ],
  ],
  [
    64,
    [
      "table:orchestration_consumer_state",
      "table:orchestration_event_deliveries",
      "data:provider-command-reactor-consumer",
    ],
  ],
  [65, ["table:queued_turn_promotions", "index:idx_queued_turn_promotions_active_message"]],
  [
    66,
    [
      "table:provider_runtime_events",
      "table:provider_runtime_open_turns",
      "table:provider_runtime_event_consumers",
    ],
  ],
  [
    67,
    [
      "table:provider_delivery_reconciliations",
      "index:idx_provider_delivery_reconciliations_delivery",
    ],
  ],
  [68, ["table:git_handoff_operations", "index:idx_git_handoff_operations_recovery"]],
  [69, ["table:project_pull_request_pins", "trigger:trg_project_pull_request_pins_limit"]],
  [70, ["table:agent_gateway_operations", "index:idx_agent_gateway_operations_status"]],
  [
    71,
    [
      "column:projection_threads:creation_source",
      "column:projection_threads:source_thread_id",
      "column:projection_threads:source_turn_id",
      "column:projection_threads:gateway_operation_id",
      "column:projection_threads:gateway_operation_index",
      "index:idx_projection_threads_gateway_operation",
    ],
  ],
  [72, ["column:agent_gateway_operations:caller_purged_at"]],
  [
    73,
    [
      "table:operational_diagnostics",
      "index:idx_operational_diagnostics_thread_sequence",
      "index:idx_operational_diagnostics_occurred_at",
    ],
  ],
  [
    74,
    [
      "table:external_mcp_integrations",
      "table:external_mcp_integration_projects",
      "table:external_mcp_pairing_codes",
      "table:external_mcp_operations",
      "table:external_mcp_tasks",
      "table:external_mcp_audit_log",
      "table:external_mcp_rate_windows",
      "index:idx_external_mcp_operations_status",
      "index:idx_external_mcp_tasks_project",
      "index:idx_external_mcp_audit_rate",
    ],
  ],
  [
    75,
    ["view:external_mcp_active_capacity_claims", "effect:external-mcp-capacity-compensation-aware"],
  ],
  [76, ["column:external_mcp_integrations:client_kind", "table:external_mcp_rate_windows"]],
  [77, ["effect:external-mcp-capacity-compensation-aware"]],
  [78, ["effect:external-mcp-capacity-live-turn-authoritative"]],
  [
    79,
    [
      "table:projection_spaces",
      "column:projection_projects:space_id",
      "index:idx_projection_spaces_active_order",
      "index:idx_projection_projects_space_id",
    ],
  ],
  [80, ["column:external_mcp_integrations:project_scope"]],
  [81, ["column:automation_definitions:proposal_state"]],
  [82, ["table:automation_memory"]],
  [
    83,
    [
      "column:automation_definitions:heartbeat_cooldown_seconds",
      "column:automation_runs:deferred_until",
    ],
  ],
  [84, ["column:automation_definitions:notification_policy"]],
  [85, ["table:automation_settings"]],
  [86, ["column:projection_threads:working_directory"]],
  [
    87,
    ["absence:index:idx_orch_events_command_id", "absence:index:idx_orch_events_correlation_id"],
  ],
  [88, ["column:projection_threads:settled_at"]],
  [90, ["table:message_text_segments"]],
  [
    91,
    [
      "column:automation_definitions:stop_after_consecutive_failures",
      "column:automation_definitions:consecutive_failure_count",
      "column:automation_definitions:disabled_reason",
      "column:automation_definitions:disabled_at",
    ],
  ],
  [92, ["column:projection_threads:creation_source"]],
  [94, ["column:projection_threads:goal"]],
  [95, ["column:projection_threads:goal_started_at", "column:projection_threads:goal_paused_at"]],
  [96, ["column:projection_threads:goal_achievements_json"]],
  [
    100,
    [
      "column:projection_thread_messages:text_event_sequence",
      "column:projection_thread_messages:text_json",
      "column:message_text_segments:text_json",
      "table:message_text_chunks",
      "index:idx_message_text_chunks_segment",
    ],
  ],
  [
    101,
    ["absence:column:projection_threads:thread_markers_json", "data:transcript-markers-retired"],
  ],
  [102, ["column:projection_thread_messages:starts_new_turn"]],
  [
    103,
    [
      "column:profile_stats_deleted_tokens:token_accounting_version",
      "table:profile_stats_claude_legacy_usage",
    ],
  ],
]);

// `homeMigration.ts` copies a T3 Code database (~/.t3) into ~/.moss as it is, with T3 Code's own
// tracker. The lineages share migrations 1-16 and diverge at 17. T3 Code's 55 starts its V2
// orchestration rewrite, which Moss's migrations don't understand, so 54 is the last accepted row.
const T3CODE_IMPORT_DESCRIPTOR_SUFFIX = [
  [17, "ProjectionThreadsArchivedAt"],
  [18, "ProjectionThreadsArchivedAtIndex"],
  [19, "ProjectionSnapshotLookupIndexes"],
  [20, "AuthAccessManagement"],
  [21, "AuthSessionClientMetadata"],
  [22, "AuthSessionLastConnectedAt"],
  [23, "ProjectionThreadShellSummary"],
  [24, "BackfillProjectionThreadShellSummary"],
  [25, "CleanupInvalidProjectionPendingApprovals"],
  [26, "CanonicalizeModelSelectionOptions"],
  [27, "ProviderSessionRuntimeInstanceId"],
  [28, "ProjectionThreadSessionInstanceId"],
  [29, "ProjectionThreadDetailOrderingIndexes"],
  [30, "ProjectionThreadShellArchiveIndexes"],
  [31, "AuthAuthorizationScopes"],
  [32, "AuthPairingProofKeyThumbprint"],
  [33, "ProjectionThreadsSettled"],
  [34, "ProjectionThreadsSnoozed"],
  [35, "ProjectionThreadTitleRegeneration"],
  [36, "ProjectionThreadsPinned"],
  [37, "ProjectionTurnsKeysetIndex"],
  [38, "ProjectionThreadsPinOrderKey"],
  [39, "ProjectionProjectsDefaultThreadEnvMode"],
  [40, "ProjectionProjectFaviconPath"],
  [41, "AuthSessionClientConnection"],
  [42, "ProjectionThreadLinkedPullRequest"],
  [43, "ProjectionThreadsUnsettledAt"],
  [44, "ClearAutomaticProjectModelDefaults"],
  [45, "ProjectionProjectsAutoPull"],
  [46, "RepairAutomaticSettlementTimestamps"],
  [47, "ProjectionProjectIcon"],
  [48, "ProjectionThreadBranchPullRequest"],
  [49, "ProjectionThreadsActiveOrderKey"],
  [50, "ProjectionThreadPullRequests"],
  [51, "ProjectionThreadMessageContext"],
  [52, "ProjectionThreadTitleState"],
  [53, "PullRequestFilesViewed"],
  [54, "ProjectionThreadsAutoSettleDisabledAt"],
] as const;

export const T3CODE_IMPORT_DESCRIPTOR: ReadonlyArray<readonly [number, string]> = Object.freeze([
  ...COMMON_DESCRIPTOR.slice(0, 16),
  ...T3CODE_IMPORT_DESCRIPTOR_SUFFIX,
]);

export const T3CODE_IMPORT_FIRST_DIVERGED_ID = 17;
export const T3CODE_IMPORT_LAST_ACCEPTED_ID = T3CODE_IMPORT_DESCRIPTOR_SUFFIX.at(-1)![0];

// Schema proof that the tracker describes the database it sits in: a forged or partly
// copied tracker has the names without these objects.
const T3CODE_REQUIRED_EFFECTS = new Map<number, ReadonlyArray<string>>([
  [17, ["column:projection_threads:archived_at"]],
  [20, ["table:auth_pairing_links", "table:auth_sessions"]],
  [23, ["column:projection_threads:latest_user_message_at"]],
  [27, ["column:provider_session_runtime:provider_instance_id"]],
  [36, ["column:projection_threads:pinned_at"]],
  [50, ["table:projection_thread_pull_requests"]],
  [53, ["table:pull_request_files_viewed"]],
  [54, ["column:projection_threads:auto_settle_disabled_at"]],
]);

export const requiredT3CodeFingerprintThrough = (highWaterMark: number): ReadonlyArray<string> =>
  [...T3CODE_REQUIRED_EFFECTS.entries()]
    .filter(([id]) => id <= highWaterMark)
    .flatMap(([, effects]) => effects)
    .sort();

export const requiredUpstreamFingerprintThrough = (highWaterMark: number): ReadonlyArray<string> =>
  [...UPSTREAM_REQUIRED_EFFECTS.entries()]
    .filter(([id]) => id <= highWaterMark)
    .flatMap(([, effects]) => effects)
    .filter((effect, index, all) => all.indexOf(effect) === index)
    .sort();

const prefixMatches = (
  tracker: ReadonlyArray<MigrationTrackerRow>,
  descriptor: ReadonlyArray<readonly [number, string]>,
): boolean =>
  tracker.every(
    (row, index) =>
      descriptor[index]?.[0] === row.migration_id && descriptor[index]?.[1] === row.name,
  );

const unknown = (
  tracker: ReadonlyArray<MigrationTrackerRow>,
  detail: string,
): MigrationLineageClassification => {
  const highWaterMark = tracker.at(-1)?.migration_id ?? null;
  const divergence = tracker.find((row, index) => {
    const moss = MOSS_RELEASED_DESCRIPTOR[index];
    const upstream = UPSTREAM_V084_DESCRIPTOR[index];
    return row.migration_id !== index + 1 || (row.name !== moss?.[1] && row.name !== upstream?.[1]);
  });
  const id = divergence?.migration_id ?? Math.min((highWaterMark ?? 0) + 1, 53);
  return {
    kind: "unknown-or-mixed",
    highWaterMark,
    firstDivergedId: divergence?.migration_id ?? null,
    expectedName:
      MOSS_RELEASED_DESCRIPTOR.find(([migrationId]) => migrationId === id)?.[1] ?? "<none>",
    recordedName: divergence?.name ?? detail,
    detail,
  };
};

/**
 * Reader floor: the lowest Moss migration a build must know to open a database safely.
 *
 * A build that finds a database at exactly its own newest migration records it in SQLite's
 * header field `PRAGMA user_version` (no table, so a build that only reads it needs no
 * migration), together with that newest migration. A build whose own migrations stop below the
 * database's newest one opens it anyway when the marker was written for exactly that newest
 * migration and its floor is at or below this build's own newest migration. It then leaves
 * the migrations it does not know alone: the build that wrote them declared them additive
 * (`MIGRATIONS_OLDER_READERS_MAY_IGNORE` in `Migrations.ts`). No marker, a marker written for
 * another migration (a later migration recorded without its own marker), or a value in any
 * other shape keeps today's refusal ("database newer than Moss").
 *
 * Encoding: `writtenAt * 65536 + floor`, both 1–32767 with `floor <= writtenAt`, so the value
 * stays a positive 32-bit integer and another program's `user_version` is almost never valid.
 */
const MIGRATION_READER_FLOOR_LIMIT = 0x7fff;

export type MigrationReaderFloor =
  | { readonly kind: "absent" }
  | { readonly kind: "floor"; readonly floor: number; readonly writtenAt: number }
  | { readonly kind: "invalid"; readonly raw: number };

const isMarkerId = (value: number) =>
  Number.isSafeInteger(value) && value >= 1 && value <= MIGRATION_READER_FLOOR_LIMIT;

export const encodeMigrationReaderFloor = (floor: number, writtenAt: number): number => {
  if (!isMarkerId(floor) || !isMarkerId(writtenAt) || floor > writtenAt) {
    throw new Error(`Migration reader floor out of range: ${floor} at ${writtenAt}`);
  }
  return writtenAt * 0x10000 + floor;
};

export const decodeMigrationReaderFloor = (raw: unknown): MigrationReaderFloor => {
  if (raw === 0 || raw === 0n || raw === undefined || raw === null) return { kind: "absent" };
  const value = typeof raw === "bigint" ? Number(raw) : raw;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    return { kind: "invalid", raw: Number(value) };
  }
  const floor = value % 0x10000;
  const writtenAt = Math.floor(value / 0x10000);
  return isMarkerId(floor) && isMarkerId(writtenAt) && floor <= writtenAt
    ? { kind: "floor", floor, writtenAt }
    : { kind: "invalid", raw: value };
};

/**
 * Test-only: the newest migration this build reads as. Set it to an earlier release's newest
 * migration to open a database the way that release would (see `migrationReaderFloorTesting.ts`).
 * Undefined in the product: the build reads as itself.
 */
export const MigrationReaderLatestId = ServiceMap.Reference<number | undefined>(
  "@moss/persistence/MigrationReaderLatestId",
  { defaultValue: () => undefined },
);

export interface MigrationLineageReadOptions {
  /** The database's reader floor marker; absent unless given. */
  readonly readerFloor?: MigrationReaderFloor;
  /** The newest migration this build knows; defaults to the whole released Moss descriptor. */
  readonly latestKnownMigrationId?: number;
}

export function classifyMigrationLineage(
  tracker: ReadonlyArray<MigrationTrackerRow>,
  fingerprint: MigrationSchemaDataFingerprint,
  options: MigrationLineageReadOptions = {},
): MigrationLineageClassification {
  if (tracker.length === 0) return { kind: "fresh-or-untracked" };
  if (tracker.some((row, index) => row.migration_id !== index + 1)) {
    return unknown(tracker, "tracker IDs must be a contiguous, unique prefix beginning at 1");
  }

  const highWaterMark = tracker[tracker.length - 1]!.migration_id;
  const knownDescriptor =
    options.latestKnownMigrationId === undefined
      ? MOSS_RELEASED_DESCRIPTOR
      : MOSS_RELEASED_DESCRIPTOR.slice(0, options.latestKnownMigrationId);
  const mossPrefix = prefixMatches(tracker, knownDescriptor);
  if (mossPrefix) return { kind: "moss-prefix", highWaterMark };
  if (
    highWaterMark > knownDescriptor.length &&
    prefixMatches(tracker.slice(0, knownDescriptor.length), knownDescriptor)
  ) {
    const readerFloor = options.readerFloor ?? { kind: "absent" };
    // A newer Moss wrote migrations this build does not know. Open the database only when
    // the build that applied the newest one said a reader of this age may.
    if (
      readerFloor.kind === "floor" &&
      readerFloor.writtenAt === highWaterMark &&
      readerFloor.floor <= knownDescriptor.length
    ) {
      return {
        kind: "moss-prefix",
        highWaterMark,
        newerMigrationsIgnoredFrom: knownDescriptor.length + 1,
      };
    }
    return {
      kind: "too-new",
      highWaterMark,
      latestSupportedMigrationId: knownDescriptor.length,
    };
  }
  // The published personal-assistant branch used 161 before main appended 161–165.
  // Recognize only its complete, exact tracker plus the actual assistant column.
  // The existing backed-up, transactional adoption path replays main's tail and
  // the idempotent Mossbot body at 166 without changing identities or messages.
  if (
    highWaterMark === 161 &&
    tracker[160]?.name === "Mossbot" &&
    prefixMatches(tracker.slice(0, 160), MOSS_RELEASED_DESCRIPTOR)
  ) {
    if (!fingerprint.effects.includes("column:project_agent_configs:agent_kind")) {
      return unknown(tracker, "Mossbot 161 schema fingerprint is missing agent_kind");
    }
    return { kind: "mossbot-161-prefix", highWaterMark: 161, firstDivergedId: 161 };
  }

  const upstreamPrefix = prefixMatches(tracker, UPSTREAM_V084_DESCRIPTOR);
  if (upstreamPrefix && highWaterMark >= 53) {
    const actualEffects = new Set(fingerprint.effects);
    const missing = requiredUpstreamFingerprintThrough(highWaterMark).filter(
      (effect) => !actualEffects.has(effect),
    );
    if (missing.length > 0) {
      return unknown(tracker, `upstream schema/data fingerprint is missing: ${missing.join(", ")}`);
    }
    return { kind: "moss-3cefd5a-prefix", highWaterMark, firstDivergedId: 53 };
  }

  const upstreamV055Prefix = prefixMatches(tracker, UPSTREAM_V055_DESCRIPTOR);
  if (upstreamV055Prefix && highWaterMark === 54) {
    const actualEffects = new Set(fingerprint.effects);
    const requiredEffects = [
      ...requiredUpstreamFingerprintThrough(53),
      ...(UPSTREAM_REQUIRED_EFFECTS.get(69) ?? []),
    ];
    const missing = requiredEffects.filter((effect) => !actualEffects.has(effect));
    if (missing.length > 0) {
      return unknown(
        tracker,
        `upstream v0.5.5 schema/data fingerprint is missing: ${missing.join(", ")}`,
      );
    }
    return { kind: "moss-3cefd5a-prefix", highWaterMark, firstDivergedId: 53 };
  }
  const t3codePrefix = prefixMatches(tracker, T3CODE_IMPORT_DESCRIPTOR);
  if (t3codePrefix && highWaterMark >= T3CODE_IMPORT_FIRST_DIVERGED_ID) {
    const actualEffects = new Set(fingerprint.effects);
    const missing = requiredT3CodeFingerprintThrough(highWaterMark).filter(
      (effect) => !actualEffects.has(effect),
    );
    if (missing.length > 0) {
      return unknown(tracker, `T3 Code schema fingerprint is missing: ${missing.join(", ")}`);
    }
    return {
      kind: "t3code-import-prefix",
      highWaterMark,
      firstDivergedId: T3CODE_IMPORT_FIRST_DIVERGED_ID,
    };
  }
  if (
    highWaterMark > UPSTREAM_V084_DESCRIPTOR.length &&
    prefixMatches(tracker.slice(0, UPSTREAM_V084_DESCRIPTOR.length), UPSTREAM_V084_DESCRIPTOR)
  ) {
    return {
      kind: "too-new",
      highWaterMark,
      latestSupportedMigrationId: MOSS_RELEASED_DESCRIPTOR.length,
    };
  }
  return unknown(tracker, "tracker names do not match the complete Moss or upstream descriptor");
}

export const MigrationBackupAuthorization = ServiceMap.Reference<boolean>(
  "@moss/persistence/MigrationBackupAuthorization",
  { defaultValue: () => false },
);

type SqliteMasterRow = {
  readonly type: string;
  readonly name: string;
  readonly tbl_name: string;
  readonly sql: string | null;
};

export const inspectCurrentMigrationLineage = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const master = yield* sql<SqliteMasterRow>`
    SELECT type, name, tbl_name, sql
    FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%'
    ORDER BY type, name
  `;
  const tableNames = master.filter(({ type }) => type === "table").map(({ name }) => name);
  const trackerExists = tableNames.includes("effect_sql_migrations");
  const readerFloor = decodeMigrationReaderFloor(
    (yield* sql<{ readonly user_version: unknown }>`PRAGMA user_version`)[0]?.user_version,
  );
  const latestKnownMigrationId = yield* MigrationReaderLatestId;
  const tracker = trackerExists
    ? yield* sql<MigrationTrackerRow>`
        SELECT migration_id, name
        FROM effect_sql_migrations
        ORDER BY migration_id ASC
      `
    : [];

  const effects = new Set<string>();
  for (const row of master) {
    if (
      row.type === "table" ||
      row.type === "index" ||
      row.type === "view" ||
      row.type === "trigger"
    ) {
      effects.add(`${row.type}:${row.name}`);
    }
  }

  if (tableNames.includes("orchestration_events")) {
    if (!effects.has("index:idx_orch_events_command_id")) {
      effects.add("absence:index:idx_orch_events_command_id");
    }
    if (!effects.has("index:idx_orch_events_correlation_id")) {
      effects.add("absence:index:idx_orch_events_correlation_id");
    }
  }

  for (const table of tableNames) {
    const columns = yield* sql<{ readonly name: string; readonly pk: number }>`
      SELECT name, pk FROM pragma_table_info(${table}) ORDER BY cid
    `;
    for (const column of columns) effects.add(`column:${table}:${column.name}`);
    const primaryKey = columns
      .filter(({ pk }) => pk > 0)
      .sort((left, right) => left.pk - right.pk)
      .map(({ name }) => name);
    if (primaryKey.length > 0) {
      effects.add(`primary-key:${table}:${primaryKey.join(",")}`);
    }
  }

  if (
    tableNames.includes("projection_threads") &&
    !effects.has("column:projection_threads:thread_markers_json")
  ) {
    effects.add("absence:column:projection_threads:thread_markers_json");
  }
  if (tableNames.includes("orchestration_events")) {
    const rows = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM orchestration_events
      WHERE event_type IN ('thread.marker-added', 'thread.marker-removed',
        'thread.marker-done-set', 'thread.marker-label-set')
        OR (event_type = 'thread.meta-updated'
          AND json_type(payload_json, '$.threadMarkers') IS NOT NULL)
    `;
    if ((rows[0]?.count ?? 0) === 0) effects.add("data:transcript-markers-retired");
  }

  effects.add("data:reserved-provider-delivery-noop");
  if (
    tableNames.includes("projection_thread_activities") &&
    tableNames.includes("orchestration_events")
  ) {
    const rows = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count
      FROM projection_thread_activities AS activity
      INNER JOIN orchestration_events AS event
        ON event.event_type = 'thread.activity-appended'
       AND json_extract(event.payload_json, '$.activity.id') = activity.activity_id
      WHERE activity.sequence = 0
    `;
    if ((rows[0]?.count ?? 0) === 0) effects.add("data:thread-activity-sequences-backfilled");
  }
  if (tableNames.includes("orchestration_consumer_state")) {
    const rows = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM orchestration_consumer_state
      WHERE consumer_name = 'provider-command-reactor.v1'
    `;
    if ((rows[0]?.count ?? 0) === 1) effects.add("data:provider-command-reactor-consumer");
  }

  const has = (effect: string) => effects.has(effect);
  if (
    has("primary-key:projection_pending_approvals:thread_id,request_id") ||
    has("primary-key:projection_pending_interactions:thread_id,interaction_kind,request_id")
  )
    effects.add("effect:thread-scoped-pending-interaction-identity");
  if (
    has("column:projection_pending_approvals:lifecycle_generation") ||
    has("column:projection_pending_interactions:lifecycle_generation")
  )
    effects.add("effect:pending-interaction-lifecycle-generation");
  if (
    (has("column:projection_pending_approvals:response_command_id") &&
      has("column:projection_pending_approvals:response_requested_at")) ||
    (has("column:projection_pending_interactions:response_command_id") &&
      has("column:projection_pending_interactions:response_requested_at"))
  )
    effects.add("effect:pending-interaction-settlement-columns");

  const capacityView = master.find(
    ({ type, name }) => type === "view" && name === "external_mcp_active_capacity_claims",
  )?.sql;
  if (capacityView?.includes("operations.status IN ('reserved', 'dispatching', 'compensating')")) {
    effects.add("effect:external-mcp-capacity-compensation-aware");
  }
  if (capacityView?.includes("WHEN turns.state IN ('pending', 'running') THEN turns.state")) {
    effects.add("effect:external-mcp-capacity-live-turn-authoritative");
  }

  return {
    trackerExists,
    hasUserSchema: master.some(
      ({ type, name }) => type === "table" && name !== "effect_sql_migrations",
    ),
    tracker,
    readerFloor,
    fingerprint: { effects: [...effects].sort() },
    classification: classifyMigrationLineage(
      tracker,
      { effects: [...effects] },
      {
        readerFloor,
        ...(latestKnownMigrationId === undefined ? {} : { latestKnownMigrationId }),
      },
    ),
  } as const;
});
