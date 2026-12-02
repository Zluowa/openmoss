import {
  ACCOUNT_SIGN_IN_WS_METHODS,
  AuthAccountDecisionInput,
  AuthAccountPendingRequests,
  AuthSessionState,
  AuthCreatePairingCredentialInput,
  AuthPairingCredentialResult,
  AuthPairingLink,
  AuthRevokePairingLinkInput,
  AuthClientSession,
  AuthRevokeClientSessionInput,
  AuthLogoutResult,
} from "./auth";
import {
  MossbotRoom,
  MossbotRoomView,
  MossbotRoomCreateInput,
  MossbotRoomUpdateInput,
  MossbotRoomGetInput,
  MossbotRoomSendInput,
  MossbotRoomDeleteResult,
} from "./mossbotRoom";
import {
  DevsReportSubmitInput,
  DevsReportPreview,
  DevsReportListInput,
  DevsReportState,
  DevsReportListResult,
} from "./devsReport";
import { Schema } from "effect";
import {
  PagesCommentsInput,
  PagesCommentsResult,
  PagesTextCommentMutateInput,
  PagesTextCommentMutateResult,
  PagesTextCommentsInput,
  PagesTextCommentsResult,
  PagesListInput,
  PagesListResult,
  PagesMutateInput,
  PagesOutputStateInput,
  PagesOutputsInput,
  PagesOutputsResult,
  PagesMutateResult,
  PagesReadInput,
  PagesReadResult,
  PagesScopeInput,
  PageSpaceSyncInput,
  PageSpaceSyncState,
  PageAccountRecoveryInput,
  PageAccountRecoveryResult,
  PagesSpacesResult,
  PagesVersionsInput,
  PagesVersionsResult,
  PagesRpcError,
} from "./pages";
import { PagesRealtimeTokenInput, PagesRealtimeTokenResult } from "./pagesRealtime";
import {
  PageDraftsListInput,
  PageDraftsListResult,
  PageDraftsMutateInput,
  PageDraftsMutateResult,
} from "./pageDrafts";
import * as Rpc from "effect/unstable/rpc/Rpc";
import * as RpcGroup from "effect/unstable/rpc/RpcGroup";

import {
  AutomationCancelRunInput,
  AutomationCancelRunResult,
  AutomationArchiveRunInput,
  AutomationCreateInput,
  AutomationDefinition,
  AutomationDeleteInput,
  AutomationGetMemoryInput,
  AutomationListInput,
  AutomationListResult,
  AutomationMarkRunReadInput,
  AutomationMemory,
  AutomationResolveProposalInput,
  AutomationResolveProposalResult,
  AutomationRunActionResult,
  AutomationRunNowInput,
  AutomationRunNowResult,
  AutomationStreamEvent,
  AutomationUpdateInput,
} from "./automation";
import {
  Todo,
  TodoCreateInput,
  TodoDeleteInput,
  TodoListResult,
  TodoStreamEvent,
  TodoUpdateInput,
} from "./todo";
import { SecretRequestAnswerInput } from "./secretRequest";
import { AgentFeedbackDismissInput, AgentFeedbackListResult } from "./agentFeedback";
import {
  LibraryCreateFolderInput,
  LibraryDeleteFolderInput,
  LibraryDeleteInput,
  LibraryFavoriteInput,
  LibraryFolderResult,
  LibraryImportInput,
  LibraryImportResult,
  LibraryItemsResult,
  LibraryListInput,
  LibraryListResult,
  LibraryMoveInput,
  LibraryRegisterInput,
  LibraryRenameFolderInput,
  LibraryRenameInput,
  LibraryRestoreInput,
  LibrarySyncResult,
  LibraryTrashInput,
} from "./library";
import {
  ProjectAgentConfigureInput,
  ProjectAgentLinkProjectInput,
  ProjectAgentUnlinkProjectInput,
  ProjectAgentExportDocumentsInput,
  ProjectAgentExportDocumentsResult,
  ProjectAgentGetOverviewInput,
  ProjectAgentListSummariesInput,
  ProjectAgentListSummariesResult,
  ProjectAgentGoalControlInput,
  ProjectAgentListActivityInput,
  ProjectAgentListActivityResult,
  ProjectAgentListDocumentsInput,
  ProjectAgentListDocumentsResult,
  ProjectAgentListTasksInput,
  ProjectAgentListTasksResult,
  ProjectAgentOverview,
  ProjectAgentReadDocumentInput,
  ProjectAgentReadDocumentResult,
  ProjectAgentRefreshDigestInput,
  ProjectAgentStartGoalInput,
  ProjectAgentStreamEvent,
  ProjectAgentSubscribeInput,
  ProjectAgentUpdateGoalInput,
  ProjectAgentUpdateTaskInput,
  ProjectAgentWriteDocumentInput,
  ProjectAgentCreateTaskInput,
  ProjectAgentExcludeThreadInput,
  ProjectAgentBackfillInput,
  ProjectAgentDeleteGroupInput,
  ProjectAgentDeleteGroupResult,
  ProjectAgentGroupControlInput,
  ProjectAgentListThreadIndexInput,
  ProjectAgentListThreadIndexResult,
  ProjectAgentListEvidenceInput,
  ProjectAgentListEvidenceResult,
  ProjectAgentLibraryDeleteInput,
  ProjectAgentLibraryHistoryInput,
  ProjectAgentLibraryHistoryResult,
  ProjectAgentLibraryListInput,
  ProjectAgentLibraryListResult,
  ProjectAgentLibraryMkdirInput,
  ProjectAgentLibraryMutationResult,
  ProjectAgentLibraryRenameInput,
  ProjectAgentLibraryRestoreInput,
  ProjectAgentLibraryStatusInput,
  ProjectAgentLibraryStatusResult,
  ProjectAgentResolveWorkerInput,
  ProjectAgentResolveWorkerResult,
  ProjectDocumentRevision,
  ProjectGoal,
  ProjectTask,
  ProjectThreadIndexEntry,
} from "./projectAgent";
import { OpenInEditorInput } from "./editor";
import {
  ExternalMcpCreateIntegrationInput,
  ExternalMcpCreateIntegrationResult,
  ExternalMcpIntegration,
  ExternalMcpRefreshPairingInput,
  ExternalMcpRevokeIntegrationInput,
} from "./externalMcp";
import {
  McpConnector,
  McpConnectorConnectInput,
  McpConnectorConnectResult,
  McpConnectorDisconnectInput,
  McpConnectorDisconnectResult,
  McpConnectorListToolsInput,
  McpConnectorListToolsResult,
  McpConnectorSetup,
  MossServicePluginSetInstalledInput,
  MossServicePluginsState,
} from "./mcpConnectors";
import { HtmlRenderMapConfig } from "./htmlRenderMaps";
import {
  MossAppsConnectFieldsInput,
  MossAppsConnectFieldsResult,
  MossAppsConnectInput,
  MossAppsConnectResult,
  MossAppsDisconnectInput,
  MossAppsDisconnectResult,
  MossAppsListConnectionsResult,
  MossAppsListToolkitsInput,
  MossAppsListToolkitsResult,
  MossAppsStatus,
} from "./mossApps";
import {
  GUEST_SHARE_WS_METHODS,
  GuestShareCloseInput,
  GuestShareCreateInput,
  GuestShareCreateResult,
  GuestShareOwnerEvent,
  GuestShareResolveMessageInput,
} from "./guestShare";
import {
  DEVICE_WS_METHODS,
  DeviceAttachInput,
  DeviceBootInput,
  DeviceBootResult,
  DeviceDescribeUiInput,
  DeviceDescribeUiResult,
  DeviceDetachInput,
  DeviceEvent,
  DeviceInstallAppInput,
  DeviceInstallAppResult,
  DeviceKeyEventInput,
  DeviceLaunchAppInput,
  DeviceLaunchAppResult,
  DeviceListInput,
  DeviceListResult,
  DeviceOpenUrlInput,
  DevicePressButtonInput,
  DeviceScreenshotInput,
  DeviceScreenshotResult,
  DeviceStartRecordingInput,
  DeviceStartRecordingResult,
  DeviceStopRecordingInput,
  DeviceStopRecordingResult,
  DeviceShutdownInput,
  DeviceSwipeInput,
  DeviceScrollToElementInput,
  DeviceScrollToElementResult,
  DeviceTapInput,
  DeviceThreadInput,
  DeviceTypeTextInput,
  ThreadDeviceState,
} from "./device";
import {
  COMPUTER_WS_METHODS,
  ComputerActionResult,
  ComputerClickInput,
  ComputerDoubleClickInput,
  ComputerDragInput,
  ComputerEvent,
  ComputerGetScreenSizeInput,
  ComputerGetScreenSizeResult,
  ComputerGetStateInput,
  ComputerGetStatusInput,
  ComputerListUsedAppsInput,
  ComputerListUsedAppsResult,
  ComputerHotkeyInput,
  ComputerInputClickInput,
  ComputerInputKeyInput,
  ComputerInputScrollInput,
  ComputerLaunchAppInput,
  ComputerLaunchAppResult,
  ComputerListWindowsInput,
  ComputerListWindowsResult,
  ComputerMoveCursorInput,
  ComputerPerformActionInput,
  ComputerPressKeyInput,
  ComputerProvisionInput,
  ComputerProvisionResult,
  ComputerRightClickInput,
  ComputerScrollInput,
  ComputerSelectTextInput,
  ComputerSetValueInput,
  ComputerTypeTextInput,
  ComputerState,
  ComputerStatusResult,
  ComputerThreadInput,
  ComputerSetControlEnabledInput,
  ComputerControlEnabledResult,
  ThreadComputerState,
} from "./computer";
import { ComputerGetAuditHistoryInput, ComputerGetAuditHistoryResult } from "./computerAudit";
import {
  DialogsPickFolderResult,
  FilesystemBrowseInput,
  FilesystemBrowseResult,
} from "./filesystem";
import {
  ComputerHistoryApplicationListResult,
  ComputerHistoryClearHistoryInput,
  ComputerHistoryClearHistoryResult,
  ComputerHistoryGetSettingsInput,
  ComputerHistoryGetStateInput,
  ComputerHistoryListHistoryInput,
  ComputerHistoryListHistoryResult,
  ComputerHistoryListSuggestionsInput,
  ComputerHistoryListSuggestionsResult,
  ComputerHistoryListSummaryIntervalsInput,
  ComputerHistoryListSummaryIntervalsResult,
  ComputerHistoryRevealInFinderInput,
  ComputerHistoryRevealInFinderResult,
  ComputerHistoryResolveApplicationsInput,
  ComputerHistoryResolveApplicationsResult,
  ComputerHistorySetEnabledInput,
  ComputerHistorySettings,
  ComputerHistoryState,
  ComputerHistoryUpdateSettingsInput,
} from "./computerHistory";
import {
  GitHubProjectProvisionInput,
  GitHubProjectProvisionProgressEvent,
} from "./githubProjectProvisioning";
import { StudioListThreadOutputsInput, StudioListThreadOutputsResult } from "./studio";
import {
  GitCheckoutInput,
  GitActionProgressEvent,
  GitBlameLineInput,
  GitBlameLineResult,
  GitReadFileAtRevInput,
  GitReadFileAtRevResult,
  GitCreateBranchInput,
  GitCreateDetachedWorktreeInput,
  GitCreateWorktreeInput,
  GitCreateWorktreeResult,
  GitHubRepositoryInput,
  GitHubRepositoryResult,
  GitHandoffThreadInput,
  GitHandoffThreadResult,
  GitInitInput,
  GitListBranchesInput,
  GitListRecentCommitsInput,
  GitListBranchesResult,
  GitListRecentCommitsResult,
  GitPreparePullRequestThreadInput,
  GitPreparePullRequestThreadResult,
  GitPullInput,
  GitPullRequestRefInput,
  GitPullRequestSnapshotInput,
  GitPullRequestSnapshotResult,
  GitPullResult,
  GitReadWorkingTreeDiffInput,
  GitReadWorkingTreeDiffResult,
  GitWorkingTreeDiffStatsResult,
  GitRemoveIndexLockInput,
  GitRemoveWorktreeInput,
  GitResolvePullRequestResult,
  GitRunStackedActionInput,
  GitStageFilesInput,
  GitStageFilesResult,
  GitStashAndCheckoutInput,
  GitStashDropInput,
  GitStashInfoInput,
  GitStashInfoResult,
  GitStatusInput,
  GitStatusResult,
  GitSummarizeDiffInput,
  GitSummarizeDiffResult,
  GitUnstageFilesInput,
  GitWorktreeSetupProgressEvent,
  GitUnstageFilesResult,
} from "./git";
import {
  PullRequestActionInput,
  PullRequestCommentInput,
  PullRequestActionResult,
  PullRequestDetail,
  PullRequestDetailInput,
  PullRequestReviewCommentsInput,
  PullRequestReviewCommentsResult,
  PullRequestDiffResult,
  PullRequestSetPinnedInput,
  PullRequestSetPinnedResult,
  PullRequestsUnavailableError,
} from "./pullRequests";
import {
  MossCanonicalResourceMutationPlanResult,
  MossCanonicalResourceMutationPrepareInput,
  MossCreateResourceInput,
  MossCreateResourceResult,
  MossDeleteResourceInput,
  MossDeleteResourceResult,
  MossNormalizedSessionEvent,
  MossSubscribeNormalizedSessionEventsInput,
  MossUpdateResourceInput,
  MossUpdateResourceResult,
} from "./moss";
import {
  MossResourceImportApplyInput,
  MossResourceImportApplyResult,
  MossResourceImportInventoryInput,
  MossResourceImportInventoryResult,
  MossResourceImportPlanInput,
  MossResourceImportPlanResult,
  MossResourceImportRollbackInput,
  MossResourceImportRollbackResult,
} from "./mossResourceImport";
import {
  WorkspaceImportApplyInput,
  WorkspaceImportApplyResult,
  WorkspaceImportProbeInput,
  WorkspaceImportProbeResult,
  WorkspaceImportSyncInput,
  WorkspaceImportSyncResult,
} from "./workspaceImport";
import { MossCatalogSelectionInput, MossCatalogSelectionResult } from "./providerMarketplaceTicket";
import {
  MossAccountActiveRealmState,
  MossAccountLogoutResult,
  MossAccountSessionState,
  MossAccountSelectRealmInput,
  MossAccountStartPhoneLoginInput,
  MossAccountStartPhoneLoginResult,
  MossAccountVerifyPhoneLoginInput,
  MossAccountVerifyPhoneLoginResult,
} from "./mossAccount";
import {
  MossCloudListAccountsResult,
  MossCloudAccountState,
  MossCloudExchangeGoogleOAuthCodeInput,
  MossCloudExchangeCodeInput,
  MossCloudLogoutResult,
  MossCloudMutationResult,
  MossCloudRemoveAccountInput,
  MossCloudRemoveAccountResult,
  MossCloudRequestPasswordResetInput,
  MossCloudSelectAccountInput,
  MossCloudSignInInput,
  MossCloudSignInResult,
  MossCloudSignUpInput,
  MossCloudSignUpResult,
  MossCloudStartGoogleOAuthInput,
  MossCloudStartGoogleOAuthResult,
  MossCloudUpdatePasswordInput,
} from "./mossCloudAccount";
import {
  MossDeveloperApiKeysState,
  MossDeveloperCreateApiKeyInput,
  MossDeveloperCreateApiKeyResult,
  MossDeveloperRevokeApiKeyInput,
  MossDeveloperRevokeApiKeyResult,
} from "./mossDeveloperKeys";
import { MossEnterpriseKeySignInInput, MossEnterpriseKeyState } from "./mossEnterpriseKey";
import {
  MossPayCancelSubscriptionInput,
  MossPayCancelSubscriptionResult,
  MossPayCatalog,
  MossPayCloseOrderInput,
  MossPayCloseOrderResult,
  MossPayCreateOrderInput,
  MossPayCreateSubscriptionInput,
  MossPayCurrentSubscription,
  MossPayDismissNotificationInput,
  MossPayDismissNotificationResult,
  MossPayDowngradeSubscriptionInput,
  MossPayDowngradeSubscriptionResult,
  MossPayGetOrderInput,
  MossPayOrder,
  MossPayPaymentHistory,
  MossPayQuota,
  MossPaySubscriptionCheckout,
  MossPayUpgradeSubscriptionInput,
} from "./mossPay";
import {
  RealtimeVoiceAppendSpeechInput,
  RealtimeVoiceAppendTextInput,
  RealtimeVoiceClaimInput,
  RealtimeVoiceClaimResult,
  RealtimeVoiceCommandResult,
  RealtimeVoiceEvent,
  RealtimeVoiceGetStateInput,
  RealtimeVoiceListVoicesInput,
  RealtimeVoiceListVoicesResult,
  RealtimeVoiceReleaseClaimInput,
  RealtimeVoiceReportClientStateInput,
  RealtimeVoiceResolveScreenContextInput,
  RealtimeVoiceStartInput,
  RealtimeVoiceStartResult,
  RealtimeVoiceState,
  RealtimeVoiceStopInput,
  RealtimeVoiceSubscribeInput,
} from "./realtimeVoice";
import {
  PullRequestAutoFixGetInput,
  PullRequestAutoFixListResult,
  PullRequestAutoFixResult,
  PullRequestAutoFixSetInput,
} from "./pullRequestAutoFix";
import {
  GitHubConnectionInput,
  GitHubConnectionResult,
  GitHubInboxListInput,
  GitHubInboxListMoreInput,
  GitHubInboxListMoreResult,
  GitHubInboxListResult,
  GitHubIssueCandidates,
  GitHubIssueCandidatesInput,
  GitHubIssueCommentInput,
  GitHubIssueCommentResult,
  GitHubIssueUpdateInput,
  GitHubIssueUpdateResult,
  GitHubIssueDetail,
  GitHubIssueDetailInput,
} from "./githubInbox";
import {
  ExternalIssueSourceInput,
  ExternalIssueCandidates,
  ExternalIssueCandidatesInput,
  ExternalIssueCommentInput,
  ExternalIssueDetail,
  ExternalIssueDetailInput,
  ExternalIssueListInput,
  ExternalIssueListResult,
  ExternalIssueMutationResult,
  ExternalIssueSourceStatus,
  ExternalIssueUpdateInput,
} from "./externalIssues";
import {
  ClientOrchestrationCommand,
  ORCHESTRATION_WS_METHODS,
  OrchestrationEvent,
  OrchestrationImportThreadInput,
  OrchestrationImportThreadResult,
  OrchestrationRpcSchemas,
  OrchestrationShellStreamItem,
  OrchestrationThreadStreamItem,
} from "./orchestration";
import {
  ProviderCompactThreadInput,
  ProviderGetLaunchPlanInput,
  ProviderGetLaunchPlanResult,
  ProviderGetLoopLedgerDashboardSnapshotInput,
  ProviderGetLoopLedgerDashboardSnapshotResult,
  ProviderListSessionsResult,
  ProviderSubmitPermissionActionInput,
  ProviderSubmitPermissionActionResult,
} from "./provider";
import {
  ProviderAddMarketplaceInput,
  ProviderAddMarketplaceResult,
  ProviderGetComposerCapabilitiesInput,
  ProviderComposerCapabilities,
  ProviderInstallPluginInput,
  ProviderInstallPluginResult,
  ProviderListAppsInput,
  ProviderListAppsResult,
  ProviderReadAppToolsInput,
  ProviderReadAppToolsResult,
  ProviderReadAppConnectorInput,
  ProviderReadAppConnectorResult,
  ProviderReadAppConnectorTermsInput,
  ProviderReadAppConnectorTermsResult,
  ProviderStartAppConnectionInput,
  ProviderStartAppConnectionResult,
  ProviderCompleteAppConnectionInput,
  ProviderCompleteAppConnectionResult,
  ProviderListAgentsInput,
  ProviderListAgentsResult,
  ProviderListMcpInput,
  ProviderListMcpResult,
  ProviderListCommandsInput,
  ProviderListCommandsResult,
  ProviderListModelsInput,
  ProviderListModelsResult,
  ProviderListPluginsInput,
  ProviderListPluginsResult,
  ProviderListSkillsInput,
  ProviderListSkillsResult,
  ProviderReadSkillInput,
  ProviderReadSkillResult,
  ProviderSkillsCatalogInput,
  ProviderSkillsCatalogResult,
  ProviderReadPluginInput,
  ProviderReadPluginResult,
  ProviderRemoveMarketplaceInput,
  ProviderRemoveMarketplaceResult,
  ProviderSetAppEnabledInput,
  ProviderSetAppEnabledResult,
  ProviderSetPluginEnabledInput,
  ProviderSetPluginEnabledResult,
  ProviderUninstallPluginInput,
  ProviderUninstallPluginResult,
  ProviderUpgradeMarketplaceInput,
  ProviderUpgradeMarketplaceResult,
} from "./providerDiscovery";
import {
  ProjectCreateLocalFilePreviewGrantInput,
  ProjectCreateLocalFilePreviewGrantResult,
  ProjectDevServerEvent,
  ProjectDiscoverScriptsInput,
  ProjectDiscoverScriptsResult,
  ProjectListDevServersResult,
  ProjectReadDevServerLogInput,
  ProjectReadDevServerLogResult,
  ProjectReadLaunchConfigurationsInput,
  ProjectReadLaunchConfigurationsResult,
  ProjectListDirectoriesInput,
  ProjectListDirectoriesResult,
  ProjectReadFileInput,
  ProjectReadFileResult,
  ProjectFileChangeEvent,
  ProjectWatchFileInput,
  ProjectPrewarmSearchIndexInput,
  ProjectPrewarmSearchIndexResult,
  ProjectResolveWorkspaceFileReferencesInput,
  ProjectResolveWorkspaceFileReferencesResult,
  ProjectResolveOutOfRootFileReferenceInput,
  ProjectResolveOutOfRootFileReferenceResult,
  ProjectStatThreadOutputFilesInput,
  ProjectStatThreadOutputFilesResult,
  ProjectRunDevServerInput,
  ProjectRunDevServerResult,
  ProjectSearchEntriesInput,
  ProjectSearchEntriesResult,
  ProjectSearchContentInput,
  ProjectSearchContentResult,
  ProjectSearchLocalEntriesInput,
  ProjectSearchLocalEntriesResult,
  ProjectStopDevServerInput,
  ProjectStopDevServerResult,
  ProjectWriteFileInput,
  ProjectWriteFileResult,
} from "./project";
import {
  ServerConfig,
  ProviderCatalogSnapshotInput,
  ProviderCatalogSnapshotResult,
  ServerRuntimeStatus,
  ServerConfigStreamEvent,
  ServerDiagnosticsResult,
  ServerReadThreadDiagnosticsInput,
  ServerReadThreadDiagnosticsResult,
  ServerGenerateAutomationIntentInput,
  ServerGenerateAutomationIntentResult,
  ServerGenerateComposerPredictionInput,
  ServerGenerateComposerPredictionResult,
  ServerGenerateThreadRecapInput,
  ServerGenerateThreadRecapResult,
  ServerGetEnvironmentResult,
  ServerConsumeCodexResetCreditInput,
  ServerConsumeCodexResetCreditResult,
  ServerGetProviderUsageSnapshotInput,
  ServerGetProviderUsageSnapshotResult,
  ServerListProviderUsageInput,
  ServerListProviderUsageResult,
  ServerLifecycleStreamEvent,
  ServerGetSettingsResult,
  ServerKeepAwakeUpdatedPayload,
  ServerListLocalServersResult,
  ServerListWorktreesResult,
  ServerProviderLoginError,
  ServerProviderLoginInput,
  ServerProviderLoginResult,
  ServerProviderInstallError,
  ServerProviderInstallInput,
  ServerProviderInstallResult,
  ServerProviderInstallationInput,
  ServerProviderInstallationResult,
  ServerProviderUpdateError,
  ServerProviderUpdateInput,
  ServerProviderUpdateResult,
  ServerRefreshProvidersResult,
  ServerStopLocalServerInput,
  ServerStopLocalServerResult,
  ServerUpdateSettingsInput,
  ServerUpdateSettingsResult,
  ServerSaveUnifiedProviderInput,
  ServerSaveUnifiedProviderResult,
  ServerDeleteUnifiedProviderInput,
  ServerDeleteUnifiedProviderResult,
  ServerTestUnifiedProviderInput,
  ServerTestUnifiedProviderResult,
  ServerEditKeybindingsInput,
  ServerEditKeybindingsResult,
  ServerUpsertKeybindingInput,
  ServerUpsertKeybindingResult,
  ServerVoicePrewarmInput,
  ServerVoicePrewarmResult,
  ServerVoiceTranscriptionInput,
  ServerVoiceTranscriptionResult,
} from "./server";
import {
  TerminalAckOutputInput,
  TerminalClearInput,
  TerminalCloseInput,
  TerminalEvent,
  TerminalOpenInput,
  TerminalResizeInput,
  TerminalRestartInput,
  TerminalSessionSnapshot,
  TerminalWriteInput,
} from "./terminal";
import {
  StatsGetProfileStatsInput,
  StatsGetProfileStatsResult,
  StatsGetProfileTokenStatsInput,
  StatsGetProfileTokenStatsResult,
  StatsGetRecapInput,
  StatsGetRecapResult,
  StatsGetUsageAnalyticsInput,
  StatsGetUsageAnalyticsResult,
} from "./stats";
import {
  MossProfileCheckHandleInput,
  MossProfileCheckHandleResult,
  MossProfileState,
  MossProfileUpdateInput,
  MossProfileUploadAvatarInput,
} from "./profile";
import { WS_METHODS } from "./ws";
import {
  WS_BOOTSTRAP_METHOD,
  WsBootstrapNegotiateInput,
  WsBootstrapNegotiateResult,
  WsCompatibilityError,
} from "./wsCompatibility";

/** Retry only the affected orchestration subscription from its last applied cursor. */
export const ORCHESTRATION_STREAM_OVERFLOW_CODE = "ORCHESTRATION_STREAM_OVERFLOW";

export class WsRpcError extends Schema.TaggedErrorClass<WsRpcError>()("WsRpcError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect),
  code: Schema.optional(Schema.String),
  retryable: Schema.optional(Schema.Boolean),
  retryAfterMs: Schema.optional(Schema.Number),
}) {}

export const WsBootstrapNegotiateRpc = Rpc.make(WS_BOOTSTRAP_METHOD, {
  payload: WsBootstrapNegotiateInput,
  success: WsBootstrapNegotiateResult,
  error: WsCompatibilityError,
});

export const WsOrchestrationDispatchCommandRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.dispatchCommand,
  {
    payload: ClientOrchestrationCommand,
    success: OrchestrationRpcSchemas.dispatchCommand.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationImportThreadRpc = Rpc.make(ORCHESTRATION_WS_METHODS.importThread, {
  payload: OrchestrationImportThreadInput,
  success: OrchestrationImportThreadResult,
  error: WsRpcError,
});

export const WsOrchestrationSettleTurnDispatchRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.settleTurnDispatch,
  {
    payload: OrchestrationRpcSchemas.settleTurnDispatch.input,
    success: OrchestrationRpcSchemas.settleTurnDispatch.output,
    error: WsRpcError,
  },
);

export const WsListProjectImportsRpc = Rpc.make(ORCHESTRATION_WS_METHODS.listProjectImports, {
  payload: OrchestrationRpcSchemas.listProjectImports.input,
  success: OrchestrationRpcSchemas.listProjectImports.output,
  error: WsRpcError,
});

export const WsLoadProjectImportHistoryRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.loadProjectImportHistory,
  {
    payload: OrchestrationRpcSchemas.loadProjectImportHistory.input,
    success: OrchestrationRpcSchemas.loadProjectImportHistory.output,
    error: WsRpcError,
  },
);

export const WsImportProjectRpc = Rpc.make(ORCHESTRATION_WS_METHODS.importProject, {
  payload: OrchestrationRpcSchemas.importProject.input,
  success: OrchestrationRpcSchemas.importProject.output,
  error: WsRpcError,
});

export const WsOrchestrationRegenerateThreadTitleRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.regenerateThreadTitle,
  {
    payload: OrchestrationRpcSchemas.regenerateThreadTitle.input,
    success: OrchestrationRpcSchemas.regenerateThreadTitle.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationPredictNextMessageRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.predictNextMessage,
  {
    payload: OrchestrationRpcSchemas.predictNextMessage.input,
    success: OrchestrationRpcSchemas.predictNextMessage.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationGetSnapshotRpc = Rpc.make(ORCHESTRATION_WS_METHODS.getSnapshot, {
  payload: OrchestrationRpcSchemas.getSnapshot.input,
  success: OrchestrationRpcSchemas.getSnapshot.output,
  error: WsRpcError,
});

export const WsOrchestrationGetShellSnapshotRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.getShellSnapshot,
  {
    payload: OrchestrationRpcSchemas.getShellSnapshot.input,
    success: OrchestrationRpcSchemas.getShellSnapshot.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationRepairStateRpc = Rpc.make(ORCHESTRATION_WS_METHODS.repairState, {
  payload: OrchestrationRpcSchemas.repairState.input,
  success: OrchestrationRpcSchemas.repairState.output,
  error: WsRpcError,
});

export const WsOrchestrationGetTurnDiffRpc = Rpc.make(ORCHESTRATION_WS_METHODS.getTurnDiff, {
  payload: OrchestrationRpcSchemas.getTurnDiff.input,
  success: OrchestrationRpcSchemas.getTurnDiff.output,
  error: WsRpcError,
});

export const WsOrchestrationGetInlineVisualRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.getInlineVisual,
  {
    payload: OrchestrationRpcSchemas.getInlineVisual.input,
    success: OrchestrationRpcSchemas.getInlineVisual.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationGetFullThreadDiffRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.getFullThreadDiff,
  {
    payload: OrchestrationRpcSchemas.getFullThreadDiff.input,
    success: OrchestrationRpcSchemas.getFullThreadDiff.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationGetThreadDetailSnapshotRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.getThreadDetailSnapshot,
  {
    payload: OrchestrationRpcSchemas.getThreadDetailSnapshot.input,
    success: OrchestrationRpcSchemas.getThreadDetailSnapshot.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationSearchThreadsRpc = Rpc.make(ORCHESTRATION_WS_METHODS.searchThreads, {
  payload: OrchestrationRpcSchemas.searchThreads.input,
  success: OrchestrationRpcSchemas.searchThreads.output,
  error: WsRpcError,
});

export const WsOrchestrationReplayEventsRpc = Rpc.make(ORCHESTRATION_WS_METHODS.replayEvents, {
  payload: OrchestrationRpcSchemas.replayEvents.input,
  success: OrchestrationRpcSchemas.replayEvents.output,
  error: WsRpcError,
});

export const WsOrchestrationListProviderDeliveryBlockersRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.listProviderDeliveryBlockers,
  {
    payload: OrchestrationRpcSchemas.listProviderDeliveryBlockers.input,
    success: OrchestrationRpcSchemas.listProviderDeliveryBlockers.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationReconcileProviderDeliveryRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.reconcileProviderDelivery,
  {
    payload: OrchestrationRpcSchemas.reconcileProviderDelivery.input,
    success: OrchestrationRpcSchemas.reconcileProviderDelivery.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationPrepareQuitResumeRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.prepareQuitResume,
  {
    payload: OrchestrationRpcSchemas.prepareQuitResume.input,
    success: OrchestrationRpcSchemas.prepareQuitResume.output,
    error: WsRpcError,
  },
);

export const WsOrchestrationSubscribeShellRpc = Rpc.make(ORCHESTRATION_WS_METHODS.subscribeShell, {
  payload: OrchestrationRpcSchemas.subscribeShell.input,
  success: OrchestrationShellStreamItem,
  error: WsRpcError,
  stream: true,
});

export const WsOrchestrationUnsubscribeShellRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.unsubscribeShell,
  {
    payload: OrchestrationRpcSchemas.unsubscribeShell.input,
    success: Schema.Void,
    error: WsRpcError,
  },
);

export const WsOrchestrationSubscribeThreadRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.subscribeThread,
  {
    payload: OrchestrationRpcSchemas.subscribeThread.input,
    success: OrchestrationThreadStreamItem,
    error: WsRpcError,
    stream: true,
  },
);

export const WsOrchestrationSubscribeDomainEventsRpc = Rpc.make(
  WS_METHODS.subscribeOrchestrationDomainEvents,
  {
    payload: Schema.Struct({}),
    success: OrchestrationEvent,
    error: WsRpcError,
    stream: true,
  },
);

export const WsOrchestrationUnsubscribeThreadRpc = Rpc.make(
  ORCHESTRATION_WS_METHODS.unsubscribeThread,
  {
    payload: OrchestrationRpcSchemas.unsubscribeThread.input,
    success: Schema.Void,
    error: WsRpcError,
  },
);

export const WsProjectsListDirectoriesRpc = Rpc.make(WS_METHODS.projectsListDirectories, {
  payload: ProjectListDirectoriesInput,
  success: ProjectListDirectoriesResult,
  error: WsRpcError,
});

export const WsProjectsDiscoverScriptsRpc = Rpc.make(WS_METHODS.projectsDiscoverScripts, {
  payload: ProjectDiscoverScriptsInput,
  success: ProjectDiscoverScriptsResult,
  error: WsRpcError,
});

export const WsProjectsSearchEntriesRpc = Rpc.make(WS_METHODS.projectsSearchEntries, {
  payload: ProjectSearchEntriesInput,
  success: ProjectSearchEntriesResult,
  error: WsRpcError,
});

export const WsProjectsSearchLocalEntriesRpc = Rpc.make(WS_METHODS.projectsSearchLocalEntries, {
  payload: ProjectSearchLocalEntriesInput,
  success: ProjectSearchLocalEntriesResult,
  error: WsRpcError,
});

export const WsProjectsSearchContentRpc = Rpc.make(WS_METHODS.projectsSearchContent, {
  payload: ProjectSearchContentInput,
  success: ProjectSearchContentResult,
  error: WsRpcError,
});

export const WsProjectsPrewarmSearchIndexRpc = Rpc.make(WS_METHODS.projectsPrewarmSearchIndex, {
  payload: ProjectPrewarmSearchIndexInput,
  success: ProjectPrewarmSearchIndexResult,
  error: WsRpcError,
});

export const WsProjectsReadFileRpc = Rpc.make(WS_METHODS.projectsReadFile, {
  payload: ProjectReadFileInput,
  success: ProjectReadFileResult,
  error: WsRpcError,
});

export const WsProjectsSubscribeFileChangeRpc = Rpc.make(WS_METHODS.projectsSubscribeFileChange, {
  payload: ProjectWatchFileInput,
  success: ProjectFileChangeEvent,
  error: WsRpcError,
  stream: true,
});

export const WsProjectsResolveWorkspaceFileReferencesRpc = Rpc.make(
  WS_METHODS.projectsResolveWorkspaceFileReferences,
  {
    payload: ProjectResolveWorkspaceFileReferencesInput,
    success: ProjectResolveWorkspaceFileReferencesResult,
    error: WsRpcError,
  },
);

export const WsProjectsResolveOutOfRootFileReferenceRpc = Rpc.make(
  WS_METHODS.projectsResolveOutOfRootFileReference,
  {
    payload: ProjectResolveOutOfRootFileReferenceInput,
    success: ProjectResolveOutOfRootFileReferenceResult,
    error: WsRpcError,
  },
);

export const WsProjectsStatThreadOutputFilesRpc = Rpc.make(
  WS_METHODS.projectsStatThreadOutputFiles,
  {
    payload: ProjectStatThreadOutputFilesInput,
    success: ProjectStatThreadOutputFilesResult,
    error: WsRpcError,
  },
);

export const WsProjectsCreateLocalFilePreviewGrantRpc = Rpc.make(
  WS_METHODS.projectsCreateLocalFilePreviewGrant,
  {
    payload: ProjectCreateLocalFilePreviewGrantInput,
    success: ProjectCreateLocalFilePreviewGrantResult,
    error: WsRpcError,
  },
);

export const WsProjectsWriteFileRpc = Rpc.make(WS_METHODS.projectsWriteFile, {
  payload: ProjectWriteFileInput,
  success: ProjectWriteFileResult,
  error: WsRpcError,
});

export const WsProjectsRunDevServerRpc = Rpc.make(WS_METHODS.projectsRunDevServer, {
  payload: ProjectRunDevServerInput,
  success: ProjectRunDevServerResult,
  error: WsRpcError,
});

export const WsProjectsStopDevServerRpc = Rpc.make(WS_METHODS.projectsStopDevServer, {
  payload: ProjectStopDevServerInput,
  success: ProjectStopDevServerResult,
  error: WsRpcError,
});

export const WsProjectsListDevServersRpc = Rpc.make(WS_METHODS.projectsListDevServers, {
  payload: Schema.Struct({}),
  success: ProjectListDevServersResult,
  error: WsRpcError,
});

export const WsProjectsReadDevServerLogRpc = Rpc.make(WS_METHODS.projectsReadDevServerLog, {
  payload: ProjectReadDevServerLogInput,
  success: ProjectReadDevServerLogResult,
  error: WsRpcError,
});

export const WsProjectsReadLaunchConfigurationsRpc = Rpc.make(
  WS_METHODS.projectsReadLaunchConfigurations,
  {
    payload: ProjectReadLaunchConfigurationsInput,
    success: ProjectReadLaunchConfigurationsResult,
    error: WsRpcError,
  },
);

export const WsSubscribeProjectDevServerEventsRpc = Rpc.make(
  WS_METHODS.subscribeProjectDevServerEvents,
  {
    payload: Schema.Struct({}),
    success: ProjectDevServerEvent,
    error: WsRpcError,
    stream: true,
  },
);

export const WsProjectsProvisionFromGitHubRpc = Rpc.make(WS_METHODS.projectsProvisionFromGitHub, {
  payload: GitHubProjectProvisionInput,
  success: GitHubProjectProvisionProgressEvent,
  error: WsRpcError,
  stream: true,
});

export const WsStudioListThreadOutputsRpc = Rpc.make(WS_METHODS.studioListThreadOutputs, {
  payload: StudioListThreadOutputsInput,
  success: StudioListThreadOutputsResult,
  error: WsRpcError,
});

export const WsFilesystemBrowseRpc = Rpc.make(WS_METHODS.filesystemBrowse, {
  payload: FilesystemBrowseInput,
  success: FilesystemBrowseResult,
  error: WsRpcError,
});

export const WsDialogsPickFolderRpc = Rpc.make(WS_METHODS.dialogsPickFolder, {
  payload: Schema.Struct({}),
  success: DialogsPickFolderResult,
  error: WsRpcError,
});

// ── Device pane ──────────────────────────────────────────────────────
// Grouped separately from WsFeatureRpcGroup: the device engine is macOS-only,
// so the server merges this group in only where a backend can exist.

export const WsDeviceListRpc = Rpc.make(DEVICE_WS_METHODS.list, {
  payload: DeviceListInput,
  success: DeviceListResult,
  error: WsRpcError,
});

export const WsDeviceBootRpc = Rpc.make(DEVICE_WS_METHODS.boot, {
  payload: DeviceBootInput,
  success: DeviceBootResult,
  error: WsRpcError,
});

export const WsDeviceShutdownRpc = Rpc.make(DEVICE_WS_METHODS.shutdown, {
  payload: DeviceShutdownInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsDeviceAttachRpc = Rpc.make(DEVICE_WS_METHODS.attach, {
  payload: DeviceAttachInput,
  success: ThreadDeviceState,
  error: WsRpcError,
});

export const WsDeviceDetachRpc = Rpc.make(DEVICE_WS_METHODS.detach, {
  payload: DeviceDetachInput,
  success: ThreadDeviceState,
  error: WsRpcError,
});

export const WsDeviceGetThreadStateRpc = Rpc.make(DEVICE_WS_METHODS.getThreadState, {
  payload: DeviceThreadInput,
  success: ThreadDeviceState,
  error: WsRpcError,
});

export const WsDeviceTapRpc = Rpc.make(DEVICE_WS_METHODS.tap, {
  payload: DeviceTapInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsDeviceSwipeRpc = Rpc.make(DEVICE_WS_METHODS.swipe, {
  payload: DeviceSwipeInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsDeviceTypeTextRpc = Rpc.make(DEVICE_WS_METHODS.typeText, {
  payload: DeviceTypeTextInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsDeviceKeyEventRpc = Rpc.make(DEVICE_WS_METHODS.keyEvent, {
  payload: DeviceKeyEventInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsDevicePressButtonRpc = Rpc.make(DEVICE_WS_METHODS.pressButton, {
  payload: DevicePressButtonInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsDeviceInstallAppRpc = Rpc.make(DEVICE_WS_METHODS.installApp, {
  payload: DeviceInstallAppInput,
  success: DeviceInstallAppResult,
  error: WsRpcError,
});

export const WsDeviceLaunchAppRpc = Rpc.make(DEVICE_WS_METHODS.launchApp, {
  payload: DeviceLaunchAppInput,
  success: DeviceLaunchAppResult,
  error: WsRpcError,
});

export const WsDeviceOpenUrlRpc = Rpc.make(DEVICE_WS_METHODS.openUrl, {
  payload: DeviceOpenUrlInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsDeviceScreenshotRpc = Rpc.make(DEVICE_WS_METHODS.screenshot, {
  payload: DeviceScreenshotInput,
  success: DeviceScreenshotResult,
  error: WsRpcError,
});

export const WsDeviceStartRecordingRpc = Rpc.make(DEVICE_WS_METHODS.startRecording, {
  payload: DeviceStartRecordingInput,
  success: DeviceStartRecordingResult,
  error: WsRpcError,
});

export const WsDeviceStopRecordingRpc = Rpc.make(DEVICE_WS_METHODS.stopRecording, {
  payload: DeviceStopRecordingInput,
  success: DeviceStopRecordingResult,
  error: WsRpcError,
});

export const WsDeviceDescribeUiRpc = Rpc.make(DEVICE_WS_METHODS.describeUi, {
  payload: DeviceDescribeUiInput,
  success: DeviceDescribeUiResult,
  error: WsRpcError,
});

export const WsDeviceScrollToElementRpc = Rpc.make(DEVICE_WS_METHODS.scrollToElement, {
  payload: DeviceScrollToElementInput,
  success: DeviceScrollToElementResult,
  error: WsRpcError,
});

export const WsSubscribeDeviceEventsRpc = Rpc.make(DEVICE_WS_METHODS.subscribeEvents, {
  payload: Schema.Struct({}),
  success: DeviceEvent,
  error: WsRpcError,
  stream: true,
});

export const WsDeviceRpcGroup = RpcGroup.make(
  WsDeviceListRpc,
  WsDeviceBootRpc,
  WsDeviceShutdownRpc,
  WsDeviceAttachRpc,
  WsDeviceDetachRpc,
  WsDeviceGetThreadStateRpc,
  WsDeviceTapRpc,
  WsDeviceSwipeRpc,
  WsDeviceTypeTextRpc,
  WsDeviceKeyEventRpc,
  WsDevicePressButtonRpc,
  WsDeviceInstallAppRpc,
  WsDeviceLaunchAppRpc,
  WsDeviceOpenUrlRpc,
  WsDeviceScreenshotRpc,
  WsDeviceStartRecordingRpc,
  WsDeviceStopRecordingRpc,
  WsDeviceDescribeUiRpc,
  WsDeviceScrollToElementRpc,
  WsSubscribeDeviceEventsRpc,
);

// ── Share with guest ────────────────────────────────────────────────

export const WsGuestShareCreateRpc = Rpc.make(GUEST_SHARE_WS_METHODS.create, {
  payload: GuestShareCreateInput,
  success: GuestShareCreateResult,
  error: WsRpcError,
});

export const WsGuestShareCloseRpc = Rpc.make(GUEST_SHARE_WS_METHODS.close, {
  payload: GuestShareCloseInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGuestShareResolveMessageRpc = Rpc.make(GUEST_SHARE_WS_METHODS.resolveMessage, {
  payload: GuestShareResolveMessageInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGuestShareSubscribeRpc = Rpc.make(GUEST_SHARE_WS_METHODS.subscribe, {
  payload: Schema.Struct({}),
  success: GuestShareOwnerEvent,
  error: WsRpcError,
  stream: true,
});

// ── Computer control ────────────────────────────────────────────────
// Two callers, two gates. The agent reaches these methods through the MCP
// gateway only, gated on the session's `computer:control` capability lease;
// the human pane reaches them through its own authenticated WebSocket with no
// turn attached and no gateway in between. The group is kept separate so both
// admission rules stay visible next to the contract they guard.

export const WsComputerGetStatusRpc = Rpc.make(COMPUTER_WS_METHODS.getStatus, {
  payload: ComputerGetStatusInput,
  success: ComputerStatusResult,
  error: WsRpcError,
});

export const WsComputerGetAuditHistoryRpc = Rpc.make(COMPUTER_WS_METHODS.getAuditHistory, {
  payload: ComputerGetAuditHistoryInput,
  success: ComputerGetAuditHistoryResult,
  error: WsRpcError,
});

export const WsComputerListUsedAppsRpc = Rpc.make(COMPUTER_WS_METHODS.listUsedApps, {
  payload: ComputerListUsedAppsInput,
  success: ComputerListUsedAppsResult,
  error: WsRpcError,
});

export const WsComputerProvisionRpc = Rpc.make(COMPUTER_WS_METHODS.provision, {
  payload: ComputerProvisionInput,
  success: ComputerProvisionResult,
  error: WsRpcError,
});

export const WsComputerListWindowsRpc = Rpc.make(COMPUTER_WS_METHODS.listWindows, {
  payload: ComputerListWindowsInput,
  success: ComputerListWindowsResult,
  error: WsRpcError,
});

export const WsComputerGetStateRpc = Rpc.make(COMPUTER_WS_METHODS.getState, {
  payload: ComputerGetStateInput,
  success: ComputerState,
  error: WsRpcError,
});

export const WsComputerGetScreenSizeRpc = Rpc.make(COMPUTER_WS_METHODS.getScreenSize, {
  payload: ComputerGetScreenSizeInput,
  success: ComputerGetScreenSizeResult,
  error: WsRpcError,
});

export const WsComputerLaunchAppRpc = Rpc.make(COMPUTER_WS_METHODS.launchApp, {
  payload: ComputerLaunchAppInput,
  success: ComputerLaunchAppResult,
  error: WsRpcError,
});

export const WsComputerClickRpc = Rpc.make(COMPUTER_WS_METHODS.click, {
  payload: ComputerClickInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerDoubleClickRpc = Rpc.make(COMPUTER_WS_METHODS.doubleClick, {
  payload: ComputerDoubleClickInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerRightClickRpc = Rpc.make(COMPUTER_WS_METHODS.rightClick, {
  payload: ComputerRightClickInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerMoveCursorRpc = Rpc.make(COMPUTER_WS_METHODS.moveCursor, {
  payload: ComputerMoveCursorInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerDragRpc = Rpc.make(COMPUTER_WS_METHODS.drag, {
  payload: ComputerDragInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerScrollRpc = Rpc.make(COMPUTER_WS_METHODS.scroll, {
  payload: ComputerScrollInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerTypeTextRpc = Rpc.make(COMPUTER_WS_METHODS.typeText, {
  payload: ComputerTypeTextInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerPressKeyRpc = Rpc.make(COMPUTER_WS_METHODS.pressKey, {
  payload: ComputerPressKeyInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerHotkeyRpc = Rpc.make(COMPUTER_WS_METHODS.hotkey, {
  payload: ComputerHotkeyInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerSetValueRpc = Rpc.make(COMPUTER_WS_METHODS.setValue, {
  payload: ComputerSetValueInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerPerformActionRpc = Rpc.make(COMPUTER_WS_METHODS.performAction, {
  payload: ComputerPerformActionInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerSelectTextRpc = Rpc.make(COMPUTER_WS_METHODS.selectText, {
  payload: ComputerSelectTextInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerSetControlEnabledRpc = Rpc.make(COMPUTER_WS_METHODS.setControlEnabled, {
  payload: ComputerSetControlEnabledInput,
  success: ComputerControlEnabledResult,
  error: WsRpcError,
});

export const WsComputerGetThreadStateRpc = Rpc.make(COMPUTER_WS_METHODS.getThreadState, {
  payload: ComputerThreadInput,
  success: ThreadComputerState,
  error: WsRpcError,
});

export const WsComputerInputClickRpc = Rpc.make(COMPUTER_WS_METHODS.inputClick, {
  payload: ComputerInputClickInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerInputScrollRpc = Rpc.make(COMPUTER_WS_METHODS.inputScroll, {
  payload: ComputerInputScrollInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsComputerInputKeyRpc = Rpc.make(COMPUTER_WS_METHODS.inputKey, {
  payload: ComputerInputKeyInput,
  success: ComputerActionResult,
  error: WsRpcError,
});

export const WsSubscribeComputerEventsRpc = Rpc.make(COMPUTER_WS_METHODS.subscribeEvents, {
  payload: Schema.Struct({}),
  success: ComputerEvent,
  error: WsRpcError,
  stream: true,
});

/** Platform-neutral computer control and perception surface. */
export const WsComputerRpcGroup = RpcGroup.make(
  WsComputerGetStatusRpc,
  WsComputerGetAuditHistoryRpc,
  WsComputerListUsedAppsRpc,
  WsComputerProvisionRpc,
  WsComputerListWindowsRpc,
  WsComputerGetStateRpc,
  WsComputerGetScreenSizeRpc,
  WsComputerLaunchAppRpc,
  WsComputerClickRpc,
  WsComputerDoubleClickRpc,
  WsComputerRightClickRpc,
  WsComputerMoveCursorRpc,
  WsComputerDragRpc,
  WsComputerScrollRpc,
  WsComputerTypeTextRpc,
  WsComputerPressKeyRpc,
  WsComputerHotkeyRpc,
  WsComputerSetValueRpc,
  WsComputerPerformActionRpc,
  WsComputerSelectTextRpc,
  WsComputerGetThreadStateRpc,
  WsComputerSetControlEnabledRpc,
  WsComputerInputClickRpc,
  WsComputerInputScrollRpc,
  WsComputerInputKeyRpc,
  WsSubscribeComputerEventsRpc,
);

export const WsShellOpenInEditorRpc = Rpc.make(WS_METHODS.shellOpenInEditor, {
  payload: OpenInEditorInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGitStatusRpc = Rpc.make(WS_METHODS.gitStatus, {
  payload: GitStatusInput,
  success: GitStatusResult,
  error: WsRpcError,
});

export const WsGitGithubRepositoryRpc = Rpc.make(WS_METHODS.gitGithubRepository, {
  payload: GitHubRepositoryInput,
  success: GitHubRepositoryResult,
  error: WsRpcError,
});

export const WsGitReadWorkingTreeDiffRpc = Rpc.make(WS_METHODS.gitReadWorkingTreeDiff, {
  payload: GitReadWorkingTreeDiffInput,
  success: GitReadWorkingTreeDiffResult,
  error: WsRpcError,
});

export const WsGitBlameLineRpc = Rpc.make(WS_METHODS.gitBlameLine, {
  payload: GitBlameLineInput,
  success: GitBlameLineResult,
  error: WsRpcError,
});

export const WsGitReadFileAtRevRpc = Rpc.make(WS_METHODS.gitReadFileAtRev, {
  payload: GitReadFileAtRevInput,
  success: GitReadFileAtRevResult,
  error: WsRpcError,
});

export const WsGitWorkingTreeDiffStatsRpc = Rpc.make(WS_METHODS.gitWorkingTreeDiffStats, {
  payload: GitReadWorkingTreeDiffInput,
  success: GitWorkingTreeDiffStatsResult,
  error: WsRpcError,
});

export const WsGitSummarizeDiffRpc = Rpc.make(WS_METHODS.gitSummarizeDiff, {
  payload: GitSummarizeDiffInput,
  success: GitSummarizeDiffResult,
  error: WsRpcError,
});

export const WsGitPullRpc = Rpc.make(WS_METHODS.gitPull, {
  payload: GitPullInput,
  success: GitPullResult,
  error: WsRpcError,
});

export const WsGitRunStackedActionRpc = Rpc.make(WS_METHODS.gitRunStackedAction, {
  payload: GitRunStackedActionInput,
  success: GitActionProgressEvent,
  error: WsRpcError,
  stream: true,
});

export const WsGitResolvePullRequestRpc = Rpc.make(WS_METHODS.gitResolvePullRequest, {
  payload: GitPullRequestRefInput,
  success: GitResolvePullRequestResult,
  error: WsRpcError,
});

export const WsGitPullRequestSnapshotRpc = Rpc.make(WS_METHODS.gitPullRequestSnapshot, {
  payload: GitPullRequestSnapshotInput,
  success: GitPullRequestSnapshotResult,
  error: WsRpcError,
});

export const WsGitPreparePullRequestThreadRpc = Rpc.make(WS_METHODS.gitPreparePullRequestThread, {
  payload: GitPreparePullRequestThreadInput,
  success: GitPreparePullRequestThreadResult,
  error: WsRpcError,
});

const PullRequestsRpcError = Schema.Union([PullRequestsUnavailableError, WsRpcError]);

export const WsGitHubInboxConnectionRpc = Rpc.make(WS_METHODS.githubInboxConnection, {
  payload: GitHubConnectionInput,
  success: GitHubConnectionResult,
  error: WsRpcError,
});

export const WsGitHubInboxListRpc = Rpc.make(WS_METHODS.githubInboxList, {
  payload: GitHubInboxListInput,
  success: GitHubInboxListResult,
  error: PullRequestsRpcError,
});

export const WsGitHubInboxListMoreRpc = Rpc.make(WS_METHODS.githubInboxListMore, {
  payload: GitHubInboxListMoreInput,
  success: GitHubInboxListMoreResult,
  error: PullRequestsRpcError,
});

export const WsGitHubInboxIssueDetailRpc = Rpc.make(WS_METHODS.githubInboxIssueDetail, {
  payload: GitHubIssueDetailInput,
  success: GitHubIssueDetail,
  error: PullRequestsRpcError,
});

export const WsGitHubInboxIssueCommentRpc = Rpc.make(WS_METHODS.githubInboxIssueComment, {
  payload: GitHubIssueCommentInput,
  success: GitHubIssueCommentResult,
  error: PullRequestsRpcError,
});

export const WsGitHubInboxIssueUpdateRpc = Rpc.make(WS_METHODS.githubInboxIssueUpdate, {
  payload: GitHubIssueUpdateInput,
  success: GitHubIssueUpdateResult,
  error: PullRequestsRpcError,
});

export const WsGitHubInboxIssueCandidatesRpc = Rpc.make(WS_METHODS.githubInboxIssueCandidates, {
  payload: GitHubIssueCandidatesInput,
  success: GitHubIssueCandidates,
  error: PullRequestsRpcError,
});

export const WsIssueSourcesStatusRpc = Rpc.make(WS_METHODS.issueSourcesStatus, {
  payload: ExternalIssueSourceInput,
  success: ExternalIssueSourceStatus,
  error: WsRpcError,
});

export const WsIssueSourcesListRpc = Rpc.make(WS_METHODS.issueSourcesList, {
  payload: ExternalIssueListInput,
  success: ExternalIssueListResult,
  error: WsRpcError,
});

export const WsIssueSourcesDetailRpc = Rpc.make(WS_METHODS.issueSourcesDetail, {
  payload: ExternalIssueDetailInput,
  success: ExternalIssueDetail,
  error: WsRpcError,
});

export const WsIssueSourcesUpdateRpc = Rpc.make(WS_METHODS.issueSourcesUpdate, {
  payload: ExternalIssueUpdateInput,
  success: ExternalIssueMutationResult,
  error: WsRpcError,
});

export const WsIssueSourcesCommentRpc = Rpc.make(WS_METHODS.issueSourcesComment, {
  payload: ExternalIssueCommentInput,
  success: ExternalIssueMutationResult,
  error: WsRpcError,
});

export const WsIssueSourcesCandidatesRpc = Rpc.make(WS_METHODS.issueSourcesCandidates, {
  payload: ExternalIssueCandidatesInput,
  success: ExternalIssueCandidates,
  error: WsRpcError,
});

export const WsPullRequestsDetailRpc = Rpc.make(WS_METHODS.pullRequestsDetail, {
  payload: PullRequestDetailInput,
  success: PullRequestDetail,
  error: PullRequestsRpcError,
});

export const WsPullRequestsReviewCommentsRpc = Rpc.make(WS_METHODS.pullRequestsReviewComments, {
  payload: PullRequestReviewCommentsInput,
  success: PullRequestReviewCommentsResult,
  error: PullRequestsRpcError,
});

export const WsPullRequestsDiffRpc = Rpc.make(WS_METHODS.pullRequestsDiff, {
  payload: PullRequestDetailInput,
  success: PullRequestDiffResult,
  error: PullRequestsRpcError,
});

export const WsPullRequestsActionRpc = Rpc.make(WS_METHODS.pullRequestsAction, {
  payload: PullRequestActionInput,
  success: PullRequestActionResult,
  error: PullRequestsRpcError,
});

// Comments reuse the action acknowledgment shape: the mutation is confirmed independently of
// the follow-up detail refetch that surfaces the new comment.
export const WsPullRequestsCommentRpc = Rpc.make(WS_METHODS.pullRequestsComment, {
  payload: PullRequestCommentInput,
  success: PullRequestActionResult,
  error: PullRequestsRpcError,
});

export const WsPullRequestsSetPinnedRpc = Rpc.make(WS_METHODS.pullRequestsSetPinned, {
  payload: PullRequestSetPinnedInput,
  success: PullRequestSetPinnedResult,
  error: WsRpcError,
});

export const WsPullRequestsGetAutoFixRpc = Rpc.make(WS_METHODS.pullRequestsGetAutoFix, {
  payload: PullRequestAutoFixGetInput,
  success: PullRequestAutoFixListResult,
  error: WsRpcError,
});

export const WsPullRequestsSetAutoFixRpc = Rpc.make(WS_METHODS.pullRequestsSetAutoFix, {
  payload: PullRequestAutoFixSetInput,
  success: PullRequestAutoFixResult,
  error: WsRpcError,
});

export const WsGitListBranchesRpc = Rpc.make(WS_METHODS.gitListBranches, {
  payload: GitListBranchesInput,
  success: GitListBranchesResult,
  error: WsRpcError,
});

export const WsGitListRecentCommitsRpc = Rpc.make(WS_METHODS.gitListRecentCommits, {
  payload: GitListRecentCommitsInput,
  success: GitListRecentCommitsResult,
  error: WsRpcError,
});

export const WsGitCreateWorktreeRpc = Rpc.make(WS_METHODS.gitCreateWorktree, {
  payload: GitCreateWorktreeInput,
  success: GitCreateWorktreeResult,
  error: WsRpcError,
});

// Streams setup phases (branch → worktree → copy-changes) so the UI can show
// real progress; the terminal `completed` event carries the created worktree.
export const WsGitCreateDetachedWorktreeRpc = Rpc.make(WS_METHODS.gitCreateDetachedWorktree, {
  payload: GitCreateDetachedWorktreeInput,
  success: GitWorktreeSetupProgressEvent,
  error: WsRpcError,
  stream: true,
});

export const WsGitRemoveWorktreeRpc = Rpc.make(WS_METHODS.gitRemoveWorktree, {
  payload: GitRemoveWorktreeInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGitCreateBranchRpc = Rpc.make(WS_METHODS.gitCreateBranch, {
  payload: GitCreateBranchInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGitCheckoutRpc = Rpc.make(WS_METHODS.gitCheckout, {
  payload: GitCheckoutInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGitStashAndCheckoutRpc = Rpc.make(WS_METHODS.gitStashAndCheckout, {
  payload: GitStashAndCheckoutInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGitStashDropRpc = Rpc.make(WS_METHODS.gitStashDrop, {
  payload: GitStashDropInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGitStashInfoRpc = Rpc.make(WS_METHODS.gitStashInfo, {
  payload: GitStashInfoInput,
  success: GitStashInfoResult,
  error: WsRpcError,
});

export const WsGitRemoveIndexLockRpc = Rpc.make(WS_METHODS.gitRemoveIndexLock, {
  payload: GitRemoveIndexLockInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGitInitRpc = Rpc.make(WS_METHODS.gitInit, {
  payload: GitInitInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsGitStageFilesRpc = Rpc.make(WS_METHODS.gitStageFiles, {
  payload: GitStageFilesInput,
  success: GitStageFilesResult,
  error: WsRpcError,
});

export const WsGitUnstageFilesRpc = Rpc.make(WS_METHODS.gitUnstageFiles, {
  payload: GitUnstageFilesInput,
  success: GitUnstageFilesResult,
  error: WsRpcError,
});

export const WsGitHandoffThreadRpc = Rpc.make(WS_METHODS.gitHandoffThread, {
  payload: GitHandoffThreadInput,
  success: GitHandoffThreadResult,
  error: WsRpcError,
});

export const WsTerminalOpenRpc = Rpc.make(WS_METHODS.terminalOpen, {
  payload: TerminalOpenInput,
  success: TerminalSessionSnapshot,
  error: WsRpcError,
});

export const WsTerminalWriteRpc = Rpc.make(WS_METHODS.terminalWrite, {
  payload: TerminalWriteInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsTerminalAckOutputRpc = Rpc.make(WS_METHODS.terminalAckOutput, {
  payload: TerminalAckOutputInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsTerminalResizeRpc = Rpc.make(WS_METHODS.terminalResize, {
  payload: TerminalResizeInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsTerminalClearRpc = Rpc.make(WS_METHODS.terminalClear, {
  payload: TerminalClearInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsTerminalRestartRpc = Rpc.make(WS_METHODS.terminalRestart, {
  payload: TerminalRestartInput,
  success: TerminalSessionSnapshot,
  error: WsRpcError,
});

export const WsTerminalCloseRpc = Rpc.make(WS_METHODS.terminalClose, {
  payload: TerminalCloseInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsSubscribeTerminalEventsRpc = Rpc.make(WS_METHODS.subscribeTerminalEvents, {
  payload: Schema.Struct({}),
  success: TerminalEvent,
  error: WsRpcError,
  stream: true,
});

export const WsServerGetRuntimeStatusRpc = Rpc.make(WS_METHODS.serverGetRuntimeStatus, {
  payload: Schema.Struct({}),
  success: ServerRuntimeStatus,
  error: WsRpcError,
});

export const WsServerGetConfigRpc = Rpc.make(WS_METHODS.serverGetConfig, {
  payload: Schema.Struct({}),
  success: ServerConfig,
  error: WsRpcError,
});

export const WsServerGetEnvironmentRpc = Rpc.make(WS_METHODS.serverGetEnvironment, {
  payload: Schema.Struct({}),
  success: ServerGetEnvironmentResult,
  error: WsRpcError,
});

export const WsServerGetAuthSessionRpc = Rpc.make(WS_METHODS.serverGetAuthSession, {
  payload: Schema.Struct({}),
  success: AuthSessionState,
  error: WsRpcError,
});

export const WsServerCreateAuthPairingTokenRpc = Rpc.make(WS_METHODS.serverCreateAuthPairingToken, {
  payload: AuthCreatePairingCredentialInput,
  success: AuthPairingCredentialResult,
  error: WsRpcError,
});

export const WsServerListAuthPairingLinksRpc = Rpc.make(WS_METHODS.serverListAuthPairingLinks, {
  payload: Schema.Struct({}),
  success: Schema.Array(AuthPairingLink),
  error: WsRpcError,
});

export const WsServerRevokeAuthPairingLinkRpc = Rpc.make(WS_METHODS.serverRevokeAuthPairingLink, {
  payload: AuthRevokePairingLinkInput,
  success: AuthLogoutResult,
  error: WsRpcError,
});

export const WsServerListAuthClientsRpc = Rpc.make(WS_METHODS.serverListAuthClients, {
  payload: Schema.Struct({}),
  success: Schema.Array(AuthClientSession),
  error: WsRpcError,
});

export const WsServerRevokeAuthClientRpc = Rpc.make(WS_METHODS.serverRevokeAuthClient, {
  payload: AuthRevokeClientSessionInput,
  success: AuthLogoutResult,
  error: WsRpcError,
});

export const WsServerRevokeOtherAuthClientsRpc = Rpc.make(WS_METHODS.serverRevokeOtherAuthClients, {
  payload: Schema.Struct({}),
  success: Schema.Struct({
    revokedCount: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  }),
  error: WsRpcError,
});

// Account sign-in from the owner's phone: only the local owner, in the Moss window on this
// computer, sees the waiting phones and decides.
export const WsAccountSignInSubscribeRpc = Rpc.make(ACCOUNT_SIGN_IN_WS_METHODS.subscribe, {
  payload: Schema.Struct({}),
  success: AuthAccountPendingRequests,
  error: WsRpcError,
  stream: true,
});

export const WsAccountSignInApproveRpc = Rpc.make(ACCOUNT_SIGN_IN_WS_METHODS.approve, {
  payload: AuthAccountDecisionInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsAccountSignInDenyRpc = Rpc.make(ACCOUNT_SIGN_IN_WS_METHODS.deny, {
  payload: AuthAccountDecisionInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsServerGetSettingsRpc = Rpc.make(WS_METHODS.serverGetSettings, {
  payload: Schema.Struct({}),
  success: ServerGetSettingsResult,
  error: WsRpcError,
});

export const WsServerWorkspaceImportProbeRpc = Rpc.make(WS_METHODS.serverWorkspaceImportProbe, {
  payload: WorkspaceImportProbeInput,
  success: WorkspaceImportProbeResult,
  error: WsRpcError,
});

export const WsServerWorkspaceImportApplyRpc = Rpc.make(WS_METHODS.serverWorkspaceImportApply, {
  payload: WorkspaceImportApplyInput,
  success: WorkspaceImportApplyResult,
  error: WsRpcError,
});

export const WsServerWorkspaceImportSyncRpc = Rpc.make(WS_METHODS.serverWorkspaceImportSync, {
  payload: WorkspaceImportSyncInput,
  success: WorkspaceImportSyncResult,
  error: WsRpcError,
});

export const WsServerUpdateSettingsRpc = Rpc.make(WS_METHODS.serverUpdateSettings, {
  payload: ServerUpdateSettingsInput,
  success: ServerUpdateSettingsResult,
  error: WsRpcError,
});

export const WsServerSaveUnifiedProviderRpc = Rpc.make(WS_METHODS.serverSaveUnifiedProvider, {
  payload: ServerSaveUnifiedProviderInput,
  success: ServerSaveUnifiedProviderResult,
  error: WsRpcError,
});

export const WsServerDeleteUnifiedProviderRpc = Rpc.make(WS_METHODS.serverDeleteUnifiedProvider, {
  payload: ServerDeleteUnifiedProviderInput,
  success: ServerDeleteUnifiedProviderResult,
  error: WsRpcError,
});

export const WsServerTestUnifiedProviderRpc = Rpc.make(WS_METHODS.serverTestUnifiedProvider, {
  payload: ServerTestUnifiedProviderInput,
  success: ServerTestUnifiedProviderResult,
  error: WsRpcError,
});

export const WsServerRefreshProvidersRpc = Rpc.make(WS_METHODS.serverRefreshProviders, {
  payload: Schema.Struct({}),
  success: ServerRefreshProvidersResult,
  error: WsRpcError,
});

export const WsServerUpdateProviderRpc = Rpc.make(WS_METHODS.serverUpdateProvider, {
  payload: ServerProviderUpdateInput,
  success: ServerProviderUpdateResult,
  error: ServerProviderUpdateError,
});

export const WsServerInstallProviderRpc = Rpc.make(WS_METHODS.serverInstallProvider, {
  payload: ServerProviderInstallInput,
  success: ServerProviderInstallResult,
  error: ServerProviderInstallError,
});

export const WsServerManageProviderInstallationRpc = Rpc.make(
  WS_METHODS.serverManageProviderInstallation,
  {
    payload: ServerProviderInstallationInput,
    success: ServerProviderInstallationResult,
    error: WsRpcError,
  },
);

export const WsServerStartProviderLoginRpc = Rpc.make(WS_METHODS.serverStartProviderLogin, {
  payload: ServerProviderLoginInput,
  success: ServerProviderLoginResult,
  error: ServerProviderLoginError,
});

export const WsServerCancelProviderLoginRpc = Rpc.make(WS_METHODS.serverCancelProviderLogin, {
  payload: ServerProviderLoginInput,
  success: ServerProviderLoginResult,
  error: ServerProviderLoginError,
});

export const WsServerListExternalMcpIntegrationsRpc = Rpc.make(
  WS_METHODS.serverListExternalMcpIntegrations,
  {
    payload: Schema.Struct({}),
    success: Schema.Array(ExternalMcpIntegration),
    error: WsRpcError,
  },
);

export const WsServerCreateExternalMcpIntegrationRpc = Rpc.make(
  WS_METHODS.serverCreateExternalMcpIntegration,
  {
    payload: ExternalMcpCreateIntegrationInput,
    success: ExternalMcpCreateIntegrationResult,
    error: WsRpcError,
  },
);

export const WsServerRevokeExternalMcpIntegrationRpc = Rpc.make(
  WS_METHODS.serverRevokeExternalMcpIntegration,
  {
    payload: ExternalMcpRevokeIntegrationInput,
    success: Schema.Struct({ revoked: Schema.Boolean }),
    error: WsRpcError,
  },
);

export const WsServerRefreshExternalMcpPairingRpc = Rpc.make(
  WS_METHODS.serverRefreshExternalMcpPairing,
  {
    payload: ExternalMcpRefreshPairingInput,
    success: ExternalMcpCreateIntegrationResult,
    error: WsRpcError,
  },
);

export const WsServerListMcpConnectorsRpc = Rpc.make(WS_METHODS.serverListMcpConnectors, {
  payload: Schema.Struct({}),
  success: Schema.Array(McpConnector),
  error: WsRpcError,
});

export const WsServerConnectMcpConnectorRpc = Rpc.make(WS_METHODS.serverConnectMcpConnector, {
  payload: McpConnectorConnectInput,
  success: McpConnectorConnectResult,
  error: WsRpcError,
});

export const WsServerDisconnectMcpConnectorRpc = Rpc.make(WS_METHODS.serverDisconnectMcpConnector, {
  payload: McpConnectorDisconnectInput,
  success: McpConnectorDisconnectResult,
  error: WsRpcError,
});

/** The map a live html_render page draws for this account; the key is never stored in a page. */
export const WsServerGetHtmlRenderMapConfigRpc = Rpc.make(WS_METHODS.serverGetHtmlRenderMapConfig, {
  payload: Schema.Struct({}),
  success: HtmlRenderMapConfig,
  error: WsRpcError,
});

export const WsServerGetMcpConnectorSetupRpc = Rpc.make(WS_METHODS.serverGetMcpConnectorSetup, {
  payload: Schema.Struct({}),
  success: McpConnectorSetup,
  error: WsRpcError,
});

/** What a connected server offers agents, asked of the server itself. */
export const WsServerListMcpConnectorToolsRpc = Rpc.make(WS_METHODS.serverListMcpConnectorTools, {
  payload: McpConnectorListToolsInput,
  success: McpConnectorListToolsResult,
  error: WsRpcError,
});

export const WsServerListMossServicePluginsRpc = Rpc.make(WS_METHODS.serverListMossServicePlugins, {
  payload: Schema.Struct({}),
  success: MossServicePluginsState,
  error: WsRpcError,
});

export const WsServerSetMossServicePluginInstalledRpc = Rpc.make(
  WS_METHODS.serverSetMossServicePluginInstalled,
  {
    payload: MossServicePluginSetInstalledInput,
    success: MossServicePluginsState,
    error: WsRpcError,
  },
);

export const WsMossAppsGetStatusRpc = Rpc.make(WS_METHODS.mossAppsGetStatus, {
  payload: Schema.Struct({}),
  success: MossAppsStatus,
  error: WsRpcError,
});

export const WsMossAppsListToolkitsRpc = Rpc.make(WS_METHODS.mossAppsListToolkits, {
  payload: MossAppsListToolkitsInput,
  success: MossAppsListToolkitsResult,
  error: WsRpcError,
});

export const WsMossAppsListConnectionsRpc = Rpc.make(WS_METHODS.mossAppsListConnections, {
  payload: Schema.Struct({}),
  success: MossAppsListConnectionsResult,
  error: WsRpcError,
});

export const WsMossAppsConnectFieldsRpc = Rpc.make(WS_METHODS.mossAppsConnectFields, {
  payload: MossAppsConnectFieldsInput,
  success: MossAppsConnectFieldsResult,
  error: WsRpcError,
});

export const WsMossAppsConnectRpc = Rpc.make(WS_METHODS.mossAppsConnect, {
  payload: MossAppsConnectInput,
  success: MossAppsConnectResult,
  error: WsRpcError,
});

export const WsMossAppsDisconnectRpc = Rpc.make(WS_METHODS.mossAppsDisconnect, {
  payload: MossAppsDisconnectInput,
  success: MossAppsDisconnectResult,
  error: WsRpcError,
});

export const WsServerListWorktreesRpc = Rpc.make(WS_METHODS.serverListWorktrees, {
  payload: Schema.Struct({}),
  success: ServerListWorktreesResult,
  error: WsRpcError,
});

export const WsServerListLocalServersRpc = Rpc.make(WS_METHODS.serverListLocalServers, {
  payload: Schema.Struct({}),
  success: ServerListLocalServersResult,
  error: WsRpcError,
});

export const WsServerStopLocalServerRpc = Rpc.make(WS_METHODS.serverStopLocalServer, {
  payload: ServerStopLocalServerInput,
  success: ServerStopLocalServerResult,
  error: WsRpcError,
});

export const WsServerGetProviderUsageSnapshotRpc = Rpc.make(
  WS_METHODS.serverGetProviderUsageSnapshot,
  {
    payload: ServerGetProviderUsageSnapshotInput,
    success: ServerGetProviderUsageSnapshotResult,
    error: WsRpcError,
  },
);

export const WsServerListProviderUsageRpc = Rpc.make(WS_METHODS.serverListProviderUsage, {
  payload: ServerListProviderUsageInput,
  success: ServerListProviderUsageResult,
  error: WsRpcError,
});

export const WsServerConsumeCodexResetCreditRpc = Rpc.make(
  WS_METHODS.serverConsumeCodexResetCredit,
  {
    payload: ServerConsumeCodexResetCreditInput,
    success: ServerConsumeCodexResetCreditResult,
    error: WsRpcError,
  },
);

export const WsStatsGetProfileStatsRpc = Rpc.make(WS_METHODS.statsGetProfileStats, {
  payload: StatsGetProfileStatsInput,
  success: StatsGetProfileStatsResult,
  error: WsRpcError,
});

export const WsStatsGetProfileTokenStatsRpc = Rpc.make(WS_METHODS.statsGetProfileTokenStats, {
  payload: StatsGetProfileTokenStatsInput,
  success: StatsGetProfileTokenStatsResult,
  error: WsRpcError,
});

export const WsProfileGetRpc = Rpc.make(WS_METHODS.profileGet, {
  payload: Schema.Struct({}),
  success: MossProfileState,
  error: WsRpcError,
});

export const WsProfileUpdateRpc = Rpc.make(WS_METHODS.profileUpdate, {
  payload: MossProfileUpdateInput,
  success: MossProfileState,
  error: WsRpcError,
});

export const WsProfileCheckHandleRpc = Rpc.make(WS_METHODS.profileCheckHandle, {
  payload: MossProfileCheckHandleInput,
  success: MossProfileCheckHandleResult,
  error: WsRpcError,
});

export const WsProfileUploadAvatarRpc = Rpc.make(WS_METHODS.profileUploadAvatar, {
  payload: MossProfileUploadAvatarInput,
  success: MossProfileState,
  error: WsRpcError,
});

export const WsStatsGetRecapRpc = Rpc.make(WS_METHODS.statsGetRecap, {
  payload: StatsGetRecapInput,
  success: StatsGetRecapResult,
  error: WsRpcError,
});

export const WsStatsGetUsageAnalyticsRpc = Rpc.make(WS_METHODS.statsGetUsageAnalytics, {
  payload: StatsGetUsageAnalyticsInput,
  success: StatsGetUsageAnalyticsResult,
  error: WsRpcError,
});

export const WsServerGetDiagnosticsRpc = Rpc.make(WS_METHODS.serverGetDiagnostics, {
  payload: Schema.Struct({}),
  success: ServerDiagnosticsResult,
  error: WsRpcError,
});

export const WsServerPrepareDevsReportRpc = Rpc.make(WS_METHODS.serverPrepareDevsReport, {
  payload: DevsReportSubmitInput,
  success: DevsReportPreview,
  error: WsRpcError,
});
export const WsServerSubmitDevsReportRpc = Rpc.make(WS_METHODS.serverSubmitDevsReport, {
  payload: DevsReportSubmitInput,
  success: DevsReportState,
  error: WsRpcError,
});
export const WsServerListDevsReportsRpc = Rpc.make(WS_METHODS.serverListDevsReports, {
  payload: DevsReportListInput,
  success: DevsReportListResult,
  error: WsRpcError,
});

export const WsServerReadThreadDiagnosticsRpc = Rpc.make(WS_METHODS.serverReadThreadDiagnostics, {
  payload: ServerReadThreadDiagnosticsInput,
  success: ServerReadThreadDiagnosticsResult,
  error: WsRpcError,
});

export const WsServerPrewarmVoiceRpc = Rpc.make(WS_METHODS.serverPrewarmVoice, {
  payload: ServerVoicePrewarmInput,
  success: ServerVoicePrewarmResult,
  error: WsRpcError,
});

export const WsServerTranscribeVoiceRpc = Rpc.make(WS_METHODS.serverTranscribeVoice, {
  payload: ServerVoiceTranscriptionInput,
  success: ServerVoiceTranscriptionResult,
  error: WsRpcError,
});

export const WsServerGenerateThreadRecapRpc = Rpc.make(WS_METHODS.serverGenerateThreadRecap, {
  payload: ServerGenerateThreadRecapInput,
  success: ServerGenerateThreadRecapResult,
  error: WsRpcError,
});

export const WsServerGenerateComposerPredictionRpc = Rpc.make(
  WS_METHODS.serverGenerateComposerPrediction,
  {
    payload: ServerGenerateComposerPredictionInput,
    success: ServerGenerateComposerPredictionResult,
    error: WsRpcError,
  },
);

export const WsServerGenerateAutomationIntentRpc = Rpc.make(
  WS_METHODS.serverGenerateAutomationIntent,
  {
    payload: ServerGenerateAutomationIntentInput,
    success: ServerGenerateAutomationIntentResult,
    error: WsRpcError,
  },
);

export const WsServerUpsertKeybindingRpc = Rpc.make(WS_METHODS.serverUpsertKeybinding, {
  payload: ServerUpsertKeybindingInput,
  success: ServerUpsertKeybindingResult,
  error: WsRpcError,
});

export const WsServerMossAccountSessionRpc = Rpc.make(WS_METHODS.serverMossAccountSession, {
  payload: Schema.Struct({}),
  success: MossAccountSessionState,
  error: WsRpcError,
});

export const WsServerMossAccountSelectRealmRpc = Rpc.make(WS_METHODS.serverMossAccountSelectRealm, {
  payload: MossAccountSelectRealmInput,
  success: MossAccountActiveRealmState,
  error: WsRpcError,
});

export const WsServerMossAccountStartPhoneLoginRpc = Rpc.make(
  WS_METHODS.serverMossAccountStartPhoneLogin,
  {
    payload: MossAccountStartPhoneLoginInput,
    success: MossAccountStartPhoneLoginResult,
    error: WsRpcError,
  },
);

export const WsServerMossAccountVerifyPhoneLoginRpc = Rpc.make(
  WS_METHODS.serverMossAccountVerifyPhoneLogin,
  {
    payload: MossAccountVerifyPhoneLoginInput,
    success: MossAccountVerifyPhoneLoginResult,
    error: WsRpcError,
  },
);

export const WsServerMossAccountLogoutRpc = Rpc.make(WS_METHODS.serverMossAccountLogout, {
  payload: Schema.Struct({}),
  success: MossAccountLogoutResult,
  error: WsRpcError,
});

export const WsServerMossCloudAccountStateRpc = Rpc.make(WS_METHODS.serverMossCloudAccountState, {
  payload: Schema.Struct({}),
  success: MossCloudAccountState,
  error: WsRpcError,
});

export const WsServerMossCloudAccountListRpc = Rpc.make(WS_METHODS.serverMossCloudAccountList, {
  payload: Schema.Struct({}),
  success: MossCloudListAccountsResult,
  error: WsRpcError,
});

export const WsServerMossCloudAccountSelectRpc = Rpc.make(WS_METHODS.serverMossCloudAccountSelect, {
  payload: MossCloudSelectAccountInput,
  success: MossCloudAccountState,
  error: WsRpcError,
});

export const WsServerMossCloudAccountRemoveRpc = Rpc.make(WS_METHODS.serverMossCloudAccountRemove, {
  payload: MossCloudRemoveAccountInput,
  success: MossCloudRemoveAccountResult,
  error: WsRpcError,
});

export const WsServerMossCloudAccountSignUpRpc = Rpc.make(WS_METHODS.serverMossCloudAccountSignUp, {
  payload: MossCloudSignUpInput,
  success: MossCloudSignUpResult,
  error: WsRpcError,
});

export const WsServerMossCloudAccountSignInRpc = Rpc.make(WS_METHODS.serverMossCloudAccountSignIn, {
  payload: MossCloudSignInInput,
  success: MossCloudSignInResult,
  error: WsRpcError,
});

export const WsServerMossCloudAccountRefreshRpc = Rpc.make(
  WS_METHODS.serverMossCloudAccountRefresh,
  {
    payload: Schema.Struct({}),
    success: MossCloudAccountState,
    error: WsRpcError,
  },
);

export const WsServerMossCloudAccountStartGoogleOAuthRpc = Rpc.make(
  WS_METHODS.serverMossCloudAccountStartGoogleOAuth,
  {
    payload: MossCloudStartGoogleOAuthInput,
    success: MossCloudStartGoogleOAuthResult,
    error: WsRpcError,
  },
);

export const WsServerMossCloudAccountExchangeGoogleOAuthCodeRpc = Rpc.make(
  WS_METHODS.serverMossCloudAccountExchangeGoogleOAuthCode,
  {
    payload: MossCloudExchangeGoogleOAuthCodeInput,
    success: MossCloudAccountState,
    error: WsRpcError,
  },
);

export const WsServerMossCloudAccountRequestPasswordResetRpc = Rpc.make(
  WS_METHODS.serverMossCloudAccountRequestPasswordReset,
  {
    payload: MossCloudRequestPasswordResetInput,
    success: MossCloudMutationResult,
    error: WsRpcError,
  },
);

export const WsServerMossCloudAccountExchangeCodeRpc = Rpc.make(
  WS_METHODS.serverMossCloudAccountExchangeCode,
  {
    payload: MossCloudExchangeCodeInput,
    success: MossCloudAccountState,
    error: WsRpcError,
  },
);

export const WsServerMossCloudAccountUpdatePasswordRpc = Rpc.make(
  WS_METHODS.serverMossCloudAccountUpdatePassword,
  {
    payload: MossCloudUpdatePasswordInput,
    success: MossCloudMutationResult,
    error: WsRpcError,
  },
);

export const WsServerMossCloudAccountLogoutRpc = Rpc.make(WS_METHODS.serverMossCloudAccountLogout, {
  payload: Schema.Struct({}),
  success: MossCloudLogoutResult,
  error: WsRpcError,
});

export const WsServerMossEnterpriseKeyStateRpc = Rpc.make(WS_METHODS.serverMossEnterpriseKeyState, {
  payload: Schema.Struct({}),
  success: MossEnterpriseKeyState,
  error: WsRpcError,
});

export const WsServerMossEnterpriseKeySignInRpc = Rpc.make(
  WS_METHODS.serverMossEnterpriseKeySignIn,
  {
    payload: MossEnterpriseKeySignInInput,
    success: MossEnterpriseKeyState,
    error: WsRpcError,
  },
);

export const WsServerMossEnterpriseKeyActivateRpc = Rpc.make(
  WS_METHODS.serverMossEnterpriseKeyActivate,
  {
    payload: Schema.Struct({}),
    success: MossEnterpriseKeyState,
    error: WsRpcError,
  },
);

export const WsServerMossEnterpriseKeySignOutRpc = Rpc.make(
  WS_METHODS.serverMossEnterpriseKeySignOut,
  {
    payload: Schema.Struct({}),
    success: MossEnterpriseKeyState,
    error: WsRpcError,
  },
);

export const WsServerMossDeveloperKeyListRpc = Rpc.make(WS_METHODS.serverMossDeveloperKeyList, {
  payload: Schema.Struct({}),
  success: MossDeveloperApiKeysState,
  error: WsRpcError,
});

export const WsServerMossDeveloperKeyCreateRpc = Rpc.make(WS_METHODS.serverMossDeveloperKeyCreate, {
  payload: MossDeveloperCreateApiKeyInput,
  success: MossDeveloperCreateApiKeyResult,
  error: WsRpcError,
});

export const WsServerMossDeveloperKeyRevokeRpc = Rpc.make(WS_METHODS.serverMossDeveloperKeyRevoke, {
  payload: MossDeveloperRevokeApiKeyInput,
  success: MossDeveloperRevokeApiKeyResult,
  error: WsRpcError,
});

export const WsServerMossPayCatalogRpc = Rpc.make(WS_METHODS.serverMossPayCatalog, {
  payload: Schema.Struct({}),
  success: MossPayCatalog,
  error: WsRpcError,
});

export const WsServerMossPayQuotaRpc = Rpc.make(WS_METHODS.serverMossPayQuota, {
  payload: Schema.Struct({}),
  success: MossPayQuota,
  error: WsRpcError,
});

export const WsServerMossPayCreateOrderRpc = Rpc.make(WS_METHODS.serverMossPayCreateOrder, {
  payload: MossPayCreateOrderInput,
  success: MossPayOrder,
  error: WsRpcError,
});

export const WsServerMossPayGetOrderRpc = Rpc.make(WS_METHODS.serverMossPayGetOrder, {
  payload: MossPayGetOrderInput,
  success: MossPayOrder,
  error: WsRpcError,
});

export const WsServerMossPayCloseOrderRpc = Rpc.make(WS_METHODS.serverMossPayCloseOrder, {
  payload: MossPayCloseOrderInput,
  success: MossPayCloseOrderResult,
  error: WsRpcError,
});

export const WsServerMossPaySubscriptionRpc = Rpc.make(WS_METHODS.serverMossPaySubscription, {
  payload: Schema.Struct({}),
  success: MossPayCurrentSubscription,
  error: WsRpcError,
});

export const WsServerMossPayCreateSubscriptionRpc = Rpc.make(
  WS_METHODS.serverMossPayCreateSubscription,
  {
    payload: MossPayCreateSubscriptionInput,
    success: MossPaySubscriptionCheckout,
    error: WsRpcError,
  },
);

export const WsServerMossPayUpgradeSubscriptionRpc = Rpc.make(
  WS_METHODS.serverMossPayUpgradeSubscription,
  {
    payload: MossPayUpgradeSubscriptionInput,
    success: MossPayOrder,
    error: WsRpcError,
  },
);

export const WsServerMossPayDowngradeSubscriptionRpc = Rpc.make(
  WS_METHODS.serverMossPayDowngradeSubscription,
  {
    payload: MossPayDowngradeSubscriptionInput,
    success: MossPayDowngradeSubscriptionResult,
    error: WsRpcError,
  },
);

export const WsServerMossPayCancelSubscriptionRpc = Rpc.make(
  WS_METHODS.serverMossPayCancelSubscription,
  {
    payload: MossPayCancelSubscriptionInput,
    success: MossPayCancelSubscriptionResult,
    error: WsRpcError,
  },
);

export const WsServerMossPayPaymentHistoryRpc = Rpc.make(WS_METHODS.serverMossPayPaymentHistory, {
  payload: Schema.Struct({}),
  success: MossPayPaymentHistory,
  error: WsRpcError,
});

export const WsServerMossPayDismissNotificationRpc = Rpc.make(
  WS_METHODS.serverMossPayDismissNotification,
  {
    payload: MossPayDismissNotificationInput,
    success: MossPayDismissNotificationResult,
    error: WsRpcError,
  },
);

export const WsRealtimeVoiceListVoicesRpc = Rpc.make(WS_METHODS.realtimeVoiceListVoices, {
  payload: RealtimeVoiceListVoicesInput,
  success: RealtimeVoiceListVoicesResult,
  error: WsRpcError,
});

export const WsRealtimeVoiceClaimRpc = Rpc.make(WS_METHODS.realtimeVoiceClaim, {
  payload: RealtimeVoiceClaimInput,
  success: RealtimeVoiceClaimResult,
  error: WsRpcError,
});

export const WsRealtimeVoiceReleaseClaimRpc = Rpc.make(WS_METHODS.realtimeVoiceReleaseClaim, {
  payload: RealtimeVoiceReleaseClaimInput,
  success: RealtimeVoiceCommandResult,
  error: WsRpcError,
});

export const WsRealtimeVoiceStartRpc = Rpc.make(WS_METHODS.realtimeVoiceStart, {
  payload: RealtimeVoiceStartInput,
  success: RealtimeVoiceStartResult,
  error: WsRpcError,
});

export const WsRealtimeVoiceReportClientStateRpc = Rpc.make(
  WS_METHODS.realtimeVoiceReportClientState,
  {
    payload: RealtimeVoiceReportClientStateInput,
    success: RealtimeVoiceState,
    error: WsRpcError,
  },
);

export const WsRealtimeVoiceAppendTextRpc = Rpc.make(WS_METHODS.realtimeVoiceAppendText, {
  payload: RealtimeVoiceAppendTextInput,
  success: RealtimeVoiceCommandResult,
  error: WsRpcError,
});

export const WsRealtimeVoiceResolveScreenContextRpc = Rpc.make(
  WS_METHODS.realtimeVoiceResolveScreenContext,
  {
    payload: RealtimeVoiceResolveScreenContextInput,
    success: RealtimeVoiceCommandResult,
    error: WsRpcError,
  },
);

export const WsRealtimeVoiceAppendSpeechRpc = Rpc.make(WS_METHODS.realtimeVoiceAppendSpeech, {
  payload: RealtimeVoiceAppendSpeechInput,
  success: RealtimeVoiceCommandResult,
  error: WsRpcError,
});

export const WsRealtimeVoiceStopRpc = Rpc.make(WS_METHODS.realtimeVoiceStop, {
  payload: RealtimeVoiceStopInput,
  success: RealtimeVoiceCommandResult,
  error: WsRpcError,
});

export const WsRealtimeVoiceGetStateRpc = Rpc.make(WS_METHODS.realtimeVoiceGetState, {
  payload: RealtimeVoiceGetStateInput,
  success: RealtimeVoiceState,
  error: WsRpcError,
});

export const WsRealtimeVoiceSubscribeRpc = Rpc.make(WS_METHODS.realtimeVoiceSubscribe, {
  payload: RealtimeVoiceSubscribeInput,
  success: RealtimeVoiceEvent,
  error: WsRpcError,
  stream: true,
});

export const WsServerEditKeybindingsRpc = Rpc.make(WS_METHODS.serverEditKeybindings, {
  payload: ServerEditKeybindingsInput,
  success: ServerEditKeybindingsResult,
  error: WsRpcError,
});

export const WsSubscribeServerLifecycleRpc = Rpc.make(WS_METHODS.subscribeServerLifecycle, {
  payload: Schema.Struct({}),
  success: ServerLifecycleStreamEvent,
  error: WsRpcError,
  stream: true,
});

export const WsSubscribeServerConfigRpc = Rpc.make(WS_METHODS.subscribeServerConfig, {
  payload: Schema.Struct({}),
  success: ServerConfigStreamEvent,
  error: WsRpcError,
  stream: true,
});

export const WsSubscribeServerProviderStatusesRpc = Rpc.make(
  WS_METHODS.subscribeServerProviderStatuses,
  {
    payload: Schema.Struct({}),
    success: ServerRefreshProvidersResult,
    error: WsRpcError,
    stream: true,
  },
);

export const WsSubscribeServerSettingsRpc = Rpc.make(WS_METHODS.subscribeServerSettings, {
  payload: Schema.Struct({}),
  success: Schema.Struct({ settings: ServerGetSettingsResult }),
  error: WsRpcError,
  stream: true,
});

export const WsSubscribeServerKeepAwakeRpc = Rpc.make(WS_METHODS.subscribeServerKeepAwake, {
  payload: Schema.Struct({}),
  success: ServerKeepAwakeUpdatedPayload,
  error: WsRpcError,
  stream: true,
});

export const WsProviderGetComposerCapabilitiesRpc = Rpc.make(
  WS_METHODS.providerGetComposerCapabilities,
  {
    payload: ProviderGetComposerCapabilitiesInput,
    success: ProviderComposerCapabilities,
    error: WsRpcError,
  },
);

export const WsProviderCompactThreadRpc = Rpc.make(WS_METHODS.providerCompactThread, {
  payload: ProviderCompactThreadInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsProviderListCommandsRpc = Rpc.make(WS_METHODS.providerListCommands, {
  payload: ProviderListCommandsInput,
  success: ProviderListCommandsResult,
  error: WsRpcError,
});

export const WsProviderListSkillsRpc = Rpc.make(WS_METHODS.providerListSkills, {
  payload: ProviderListSkillsInput,
  success: ProviderListSkillsResult,
  error: WsRpcError,
});

export const WsProviderReadSkillRpc = Rpc.make(WS_METHODS.providerReadSkill, {
  payload: ProviderReadSkillInput,
  success: ProviderReadSkillResult,
  error: WsRpcError,
});

export const WsProviderListSkillsCatalogRpc = Rpc.make(WS_METHODS.providerListSkillsCatalog, {
  payload: ProviderSkillsCatalogInput,
  success: ProviderSkillsCatalogResult,
  error: WsRpcError,
});

export const WsProviderListPluginsRpc = Rpc.make(WS_METHODS.providerListPlugins, {
  payload: ProviderListPluginsInput,
  success: ProviderListPluginsResult,
  error: WsRpcError,
});

export const WsProviderReadPluginRpc = Rpc.make(WS_METHODS.providerReadPlugin, {
  payload: ProviderReadPluginInput,
  success: ProviderReadPluginResult,
  error: WsRpcError,
});

export const WsProviderAddMarketplaceRpc = Rpc.make(WS_METHODS.providerAddMarketplace, {
  payload: ProviderAddMarketplaceInput,
  success: ProviderAddMarketplaceResult,
  error: WsRpcError,
});

export const WsProviderRemoveMarketplaceRpc = Rpc.make(WS_METHODS.providerRemoveMarketplace, {
  payload: ProviderRemoveMarketplaceInput,
  success: ProviderRemoveMarketplaceResult,
  error: WsRpcError,
});

export const WsProviderUpgradeMarketplaceRpc = Rpc.make(WS_METHODS.providerUpgradeMarketplace, {
  payload: ProviderUpgradeMarketplaceInput,
  success: ProviderUpgradeMarketplaceResult,
  error: WsRpcError,
});

export const WsProviderInstallPluginRpc = Rpc.make(WS_METHODS.providerInstallPlugin, {
  payload: ProviderInstallPluginInput,
  success: ProviderInstallPluginResult,
  error: WsRpcError,
});

export const WsProviderUninstallPluginRpc = Rpc.make(WS_METHODS.providerUninstallPlugin, {
  payload: ProviderUninstallPluginInput,
  success: ProviderUninstallPluginResult,
  error: WsRpcError,
});

export const WsProviderSetPluginEnabledRpc = Rpc.make(WS_METHODS.providerSetPluginEnabled, {
  payload: ProviderSetPluginEnabledInput,
  success: ProviderSetPluginEnabledResult,
  error: WsRpcError,
});

export const WsProviderListAppsRpc = Rpc.make(WS_METHODS.providerListApps, {
  payload: ProviderListAppsInput,
  success: ProviderListAppsResult,
  error: WsRpcError,
});

export const WsProviderSetAppEnabledRpc = Rpc.make(WS_METHODS.providerSetAppEnabled, {
  payload: ProviderSetAppEnabledInput,
  success: ProviderSetAppEnabledResult,
  error: WsRpcError,
});

export const WsProviderReadAppToolsRpc = Rpc.make(WS_METHODS.providerReadAppTools, {
  payload: ProviderReadAppToolsInput,
  success: ProviderReadAppToolsResult,
  error: WsRpcError,
});

export const WsProviderReadAppConnectorRpc = Rpc.make(WS_METHODS.providerReadAppConnector, {
  payload: ProviderReadAppConnectorInput,
  success: ProviderReadAppConnectorResult,
  error: WsRpcError,
});

export const WsProviderReadAppConnectorTermsRpc = Rpc.make(
  WS_METHODS.providerReadAppConnectorTerms,
  {
    payload: ProviderReadAppConnectorTermsInput,
    success: ProviderReadAppConnectorTermsResult,
    error: WsRpcError,
  },
);

export const WsProviderStartAppConnectionRpc = Rpc.make(WS_METHODS.providerStartAppConnection, {
  payload: ProviderStartAppConnectionInput,
  success: ProviderStartAppConnectionResult,
  error: WsRpcError,
});

export const WsProviderCompleteAppConnectionRpc = Rpc.make(
  WS_METHODS.providerCompleteAppConnection,
  {
    payload: ProviderCompleteAppConnectionInput,
    success: ProviderCompleteAppConnectionResult,
    error: WsRpcError,
  },
);

export const WsProviderListModelsRpc = Rpc.make(WS_METHODS.providerListModels, {
  payload: ProviderListModelsInput,
  success: ProviderListModelsResult,
  error: WsRpcError,
});

export const WsProviderGetCatalogSnapshotRpc = Rpc.make(WS_METHODS.providerGetCatalogSnapshot, {
  payload: ProviderCatalogSnapshotInput,
  success: ProviderCatalogSnapshotResult,
  error: WsRpcError,
});

export const WsProviderListAgentsRpc = Rpc.make(WS_METHODS.providerListAgents, {
  payload: ProviderListAgentsInput,
  success: ProviderListAgentsResult,
  error: WsRpcError,
});

export const WsProviderListMcpRpc = Rpc.make(WS_METHODS.providerListMcp, {
  payload: ProviderListMcpInput,
  success: ProviderListMcpResult,
  error: WsRpcError,
});

export const WsProviderCatalogSelectionRpc = Rpc.make(WS_METHODS.providerCatalogSelection, {
  payload: MossCatalogSelectionInput,
  success: MossCatalogSelectionResult,
  error: WsRpcError,
});

export const WsProviderResourceImportInventoryRpc = Rpc.make(
  WS_METHODS.providerResourceImportInventory,
  {
    payload: MossResourceImportInventoryInput,
    success: MossResourceImportInventoryResult,
    error: WsRpcError,
  },
);

export const WsProviderResourceImportPlanRpc = Rpc.make(WS_METHODS.providerResourceImportPlan, {
  payload: MossResourceImportPlanInput,
  success: MossResourceImportPlanResult,
  error: WsRpcError,
});

export const WsProviderResourceImportApplyRpc = Rpc.make(WS_METHODS.providerResourceImportApply, {
  payload: MossResourceImportApplyInput,
  success: MossResourceImportApplyResult,
  error: WsRpcError,
});

export const WsProviderResourceImportRollbackRpc = Rpc.make(
  WS_METHODS.providerResourceImportRollback,
  {
    payload: MossResourceImportRollbackInput,
    success: MossResourceImportRollbackResult,
    error: WsRpcError,
  },
);

export const WsProviderPrepareMossResourceMutationRpc = Rpc.make(
  WS_METHODS.providerPrepareMossResourceMutation,
  {
    payload: MossCanonicalResourceMutationPrepareInput,
    success: MossCanonicalResourceMutationPlanResult,
    error: WsRpcError,
  },
);

export const WsProviderCreateMossResourceRpc = Rpc.make(WS_METHODS.providerCreateMossResource, {
  payload: MossCreateResourceInput,
  success: MossCreateResourceResult,
  error: WsRpcError,
});

export const WsProviderDeleteMossResourceRpc = Rpc.make(WS_METHODS.providerDeleteMossResource, {
  payload: MossDeleteResourceInput,
  success: MossDeleteResourceResult,
  error: WsRpcError,
});

export const WsProviderUpdateMossResourceRpc = Rpc.make(WS_METHODS.providerUpdateMossResource, {
  payload: MossUpdateResourceInput,
  success: MossUpdateResourceResult,
  error: WsRpcError,
});

export const WsProviderListSessionsRpc = Rpc.make(WS_METHODS.providerListSessions, {
  payload: Schema.Struct({}),
  success: ProviderListSessionsResult,
  error: WsRpcError,
});

export const WsProviderGetLaunchPlanRpc = Rpc.make(WS_METHODS.providerGetLaunchPlan, {
  payload: ProviderGetLaunchPlanInput,
  success: ProviderGetLaunchPlanResult,
  error: WsRpcError,
});

export const WsProviderGetLoopLedgerDashboardSnapshotRpc = Rpc.make(
  WS_METHODS.providerGetLoopLedgerDashboardSnapshot,
  {
    payload: ProviderGetLoopLedgerDashboardSnapshotInput,
    success: ProviderGetLoopLedgerDashboardSnapshotResult,
    error: WsRpcError,
  },
);

export const WsProviderSubmitPermissionActionRpc = Rpc.make(
  WS_METHODS.providerSubmitPermissionAction,
  {
    payload: ProviderSubmitPermissionActionInput,
    success: ProviderSubmitPermissionActionResult,
    error: WsRpcError,
  },
);

export const WsProviderSubscribeNormalizedSessionEventsRpc = Rpc.make(
  WS_METHODS.providerSubscribeNormalizedSessionEvents,
  {
    payload: MossSubscribeNormalizedSessionEventsInput,
    success: MossNormalizedSessionEvent,
    error: WsRpcError,
    stream: true,
  },
);

export const WsAutomationListRpc = Rpc.make(WS_METHODS.automationList, {
  payload: AutomationListInput,
  success: AutomationListResult,
  error: WsRpcError,
});

export const WsAutomationGetMemoryRpc = Rpc.make(WS_METHODS.automationGetMemory, {
  payload: AutomationGetMemoryInput,
  success: Schema.NullOr(AutomationMemory),
  error: WsRpcError,
});

export const WsAutomationCreateRpc = Rpc.make(WS_METHODS.automationCreate, {
  payload: AutomationCreateInput,
  success: AutomationDefinition,
  error: WsRpcError,
});

export const WsAutomationUpdateRpc = Rpc.make(WS_METHODS.automationUpdate, {
  payload: AutomationUpdateInput,
  success: AutomationDefinition,
  error: WsRpcError,
});

export const WsAutomationDeleteRpc = Rpc.make(WS_METHODS.automationDelete, {
  payload: AutomationDeleteInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsAutomationRunNowRpc = Rpc.make(WS_METHODS.automationRunNow, {
  payload: AutomationRunNowInput,
  success: AutomationRunNowResult,
  error: WsRpcError,
});

export const WsAutomationCancelRunRpc = Rpc.make(WS_METHODS.automationCancelRun, {
  payload: AutomationCancelRunInput,
  success: AutomationCancelRunResult,
  error: WsRpcError,
});

export const WsAutomationMarkRunReadRpc = Rpc.make(WS_METHODS.automationMarkRunRead, {
  payload: AutomationMarkRunReadInput,
  success: AutomationRunActionResult,
  error: WsRpcError,
});

export const WsAutomationArchiveRunRpc = Rpc.make(WS_METHODS.automationArchiveRun, {
  payload: AutomationArchiveRunInput,
  success: AutomationRunActionResult,
  error: WsRpcError,
});

export const WsAutomationResolveProposalRpc = Rpc.make(WS_METHODS.automationResolveProposal, {
  payload: AutomationResolveProposalInput,
  success: AutomationResolveProposalResult,
  error: WsRpcError,
});

export const WsSubscribeAutomationEventsRpc = Rpc.make(WS_METHODS.subscribeAutomationEvents, {
  payload: Schema.Struct({}),
  success: AutomationStreamEvent,
  error: WsRpcError,
  stream: true,
});

export const WsComputerHistoryGetStateRpc = Rpc.make(WS_METHODS.computerHistoryGetState, {
  payload: ComputerHistoryGetStateInput,
  success: ComputerHistoryState,
  error: WsRpcError,
});

export const WsComputerHistoryGetSettingsRpc = Rpc.make(WS_METHODS.computerHistoryGetSettings, {
  payload: ComputerHistoryGetSettingsInput,
  success: ComputerHistorySettings,
  error: WsRpcError,
});

export const WsComputerHistoryUpdateSettingsRpc = Rpc.make(
  WS_METHODS.computerHistoryUpdateSettings,
  {
    payload: ComputerHistoryUpdateSettingsInput,
    success: ComputerHistoryState,
    error: WsRpcError,
  },
);

export const WsComputerHistoryListApplicationsRpc = Rpc.make(
  WS_METHODS.computerHistoryListApplications,
  {
    payload: Schema.Struct({}),
    success: ComputerHistoryApplicationListResult,
    error: WsRpcError,
  },
);

export const WsComputerHistoryResolveApplicationsRpc = Rpc.make(
  WS_METHODS.computerHistoryResolveApplications,
  {
    payload: ComputerHistoryResolveApplicationsInput,
    success: ComputerHistoryResolveApplicationsResult,
    error: WsRpcError,
  },
);

export const WsComputerHistorySetEnabledRpc = Rpc.make(WS_METHODS.computerHistorySetEnabled, {
  payload: ComputerHistorySetEnabledInput,
  success: ComputerHistoryState,
  error: WsRpcError,
});

export const WsComputerHistoryRetryActivationRpc = Rpc.make(
  WS_METHODS.computerHistoryRetryActivation,
  {
    payload: Schema.Struct({}),
    success: ComputerHistoryState,
    error: WsRpcError,
  },
);

export const WsComputerHistoryPauseRpc = Rpc.make(WS_METHODS.computerHistoryPause, {
  payload: Schema.Struct({}),
  success: ComputerHistoryState,
  error: WsRpcError,
});

export const WsComputerHistoryResumeRpc = Rpc.make(WS_METHODS.computerHistoryResume, {
  payload: Schema.Struct({}),
  success: ComputerHistoryState,
  error: WsRpcError,
});

export const WsComputerHistoryListHistoryRpc = Rpc.make(WS_METHODS.computerHistoryListHistory, {
  payload: ComputerHistoryListHistoryInput,
  success: ComputerHistoryListHistoryResult,
  error: WsRpcError,
});

export const WsComputerHistoryListSuggestionsRpc = Rpc.make(
  WS_METHODS.computerHistoryListSuggestions,
  {
    payload: ComputerHistoryListSuggestionsInput,
    success: ComputerHistoryListSuggestionsResult,
    error: WsRpcError,
  },
);

export const WsComputerHistoryListSummaryIntervalsRpc = Rpc.make(
  WS_METHODS.computerHistoryListSummaryIntervals,
  {
    payload: ComputerHistoryListSummaryIntervalsInput,
    success: ComputerHistoryListSummaryIntervalsResult,
    error: WsRpcError,
  },
);

export const WsComputerHistoryRevealInFinderRpc = Rpc.make(
  WS_METHODS.computerHistoryRevealInFinder,
  {
    payload: ComputerHistoryRevealInFinderInput,
    success: ComputerHistoryRevealInFinderResult,
    error: WsRpcError,
  },
);

export const WsComputerHistoryClearHistoryRpc = Rpc.make(WS_METHODS.computerHistoryClearHistory, {
  payload: ComputerHistoryClearHistoryInput,
  success: ComputerHistoryClearHistoryResult,
  error: WsRpcError,
});

export const WsTodoListRpc = Rpc.make(WS_METHODS.todoList, {
  payload: Schema.Struct({}),
  success: TodoListResult,
  error: WsRpcError,
});

export const WsTodoCreateRpc = Rpc.make(WS_METHODS.todoCreate, {
  payload: TodoCreateInput,
  success: Todo,
  error: WsRpcError,
});

export const WsTodoUpdateRpc = Rpc.make(WS_METHODS.todoUpdate, {
  payload: TodoUpdateInput,
  success: Todo,
  error: WsRpcError,
});

export const WsTodoDeleteRpc = Rpc.make(WS_METHODS.todoDelete, {
  payload: TodoDeleteInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsSubscribeTodoEventsRpc = Rpc.make(WS_METHODS.subscribeTodoEvents, {
  payload: Schema.Struct({}),
  success: TodoStreamEvent,
  error: WsRpcError,
  stream: true,
});

export const WsSecretRequestAnswerRpc = Rpc.make(WS_METHODS.secretRequestAnswer, {
  payload: SecretRequestAnswerInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsAgentFeedbackListRpc = Rpc.make(WS_METHODS.agentFeedbackList, {
  payload: Schema.Struct({}),
  success: AgentFeedbackListResult,
  error: WsRpcError,
});

export const WsAgentFeedbackDismissRpc = Rpc.make(WS_METHODS.agentFeedbackDismiss, {
  payload: AgentFeedbackDismissInput,
  success: Schema.Void,
  error: WsRpcError,
});

export const WsPagesSpacesRpc = Rpc.make(WS_METHODS.pagesSpaces, {
  payload: PagesScopeInput,
  success: PagesSpacesResult,
  error: PagesRpcError,
});
export const WsPageSpaceSyncRpc = Rpc.make(WS_METHODS.pageSpaceSync, {
  payload: PageSpaceSyncInput,
  success: PageSpaceSyncState,
  error: PagesRpcError,
});
export const WsPageAccountRecoveryRpc = Rpc.make(WS_METHODS.pageAccountRecovery, {
  payload: PageAccountRecoveryInput,
  success: PageAccountRecoveryResult,
  error: PagesRpcError,
});
export const WsPagesListRpc = Rpc.make(WS_METHODS.pagesList, {
  payload: PagesListInput,
  success: PagesListResult,
  error: PagesRpcError,
});
export const WsPagesReadRpc = Rpc.make(WS_METHODS.pagesRead, {
  payload: PagesReadInput,
  success: PagesReadResult,
  error: PagesRpcError,
});
export const WsPagesVersionsRpc = Rpc.make(WS_METHODS.pagesVersions, {
  payload: PagesVersionsInput,
  success: PagesVersionsResult,
  error: PagesRpcError,
});
export const WsPagesCommentsRpc = Rpc.make(WS_METHODS.pagesComments, {
  payload: PagesCommentsInput,
  success: PagesCommentsResult,
  error: PagesRpcError,
});
export const WsPagesTextCommentsRpc = Rpc.make(WS_METHODS.pagesTextComments, {
  payload: PagesTextCommentsInput,
  success: PagesTextCommentsResult,
  error: PagesRpcError,
});
export const WsPagesTextCommentMutateRpc = Rpc.make(WS_METHODS.pagesTextCommentMutate, {
  payload: PagesTextCommentMutateInput,
  success: PagesTextCommentMutateResult,
  error: PagesRpcError,
});
export const WsPagesMutateRpc = Rpc.make(WS_METHODS.pagesMutate, {
  payload: PagesMutateInput,
  success: PagesMutateResult,
  error: PagesRpcError,
});
export const WsPagesRealtimeTokenRpc = Rpc.make(WS_METHODS.pagesRealtimeToken, {
  payload: PagesRealtimeTokenInput,
  success: PagesRealtimeTokenResult,
  error: PagesRpcError,
});
export const WsPagesDraftsRpc = Rpc.make(WS_METHODS.pagesDrafts, {
  payload: PageDraftsListInput,
  success: PageDraftsListResult,
  error: PagesRpcError,
});
export const WsPagesDraftsMutateRpc = Rpc.make(WS_METHODS.pagesDraftsMutate, {
  payload: PageDraftsMutateInput,
  success: PageDraftsMutateResult,
  error: PagesRpcError,
});
export const WsPagesOutputsRpc = Rpc.make(WS_METHODS.pagesOutputs, {
  payload: PagesOutputsInput,
  success: PagesOutputsResult,
  error: PagesRpcError,
});
export const WsPagesOutputStateRpc = Rpc.make(WS_METHODS.pagesOutputState, {
  payload: PagesOutputStateInput,
  success: Schema.Void,
  error: PagesRpcError,
});
export const WsPagesRpcGroup = RpcGroup.make(
  WsPagesOutputsRpc,
  WsPagesOutputStateRpc,
  WsPagesSpacesRpc,
  WsPageSpaceSyncRpc,
  WsPageAccountRecoveryRpc,
  WsPagesListRpc,
  WsPagesReadRpc,
  WsPagesVersionsRpc,
  WsPagesCommentsRpc,
  WsPagesTextCommentsRpc,
  WsPagesTextCommentMutateRpc,
  WsPagesMutateRpc,
  WsPagesRealtimeTokenRpc,
  WsPagesDraftsRpc,
  WsPagesDraftsMutateRpc,
);

export const WsLibraryListRpc = Rpc.make(WS_METHODS.libraryList, {
  payload: LibraryListInput,
  success: LibraryListResult,
  error: WsRpcError,
});
export const WsLibrarySyncRpc = Rpc.make(WS_METHODS.librarySync, {
  payload: Schema.Struct({}),
  success: LibrarySyncResult,
  error: WsRpcError,
});
export const WsLibraryFavoriteRpc = Rpc.make(WS_METHODS.libraryFavorite, {
  payload: LibraryFavoriteInput,
  success: LibraryItemsResult,
  error: WsRpcError,
});
export const WsLibraryMoveRpc = Rpc.make(WS_METHODS.libraryMove, {
  payload: LibraryMoveInput,
  success: LibraryItemsResult,
  error: WsRpcError,
});
export const WsLibraryRenameRpc = Rpc.make(WS_METHODS.libraryRename, {
  payload: LibraryRenameInput,
  success: LibraryItemsResult,
  error: WsRpcError,
});
export const WsLibraryTrashRpc = Rpc.make(WS_METHODS.libraryTrash, {
  payload: LibraryTrashInput,
  success: LibraryItemsResult,
  error: WsRpcError,
});
export const WsLibraryRestoreRpc = Rpc.make(WS_METHODS.libraryRestore, {
  payload: LibraryRestoreInput,
  success: LibraryItemsResult,
  error: WsRpcError,
});
export const WsLibraryDeleteRpc = Rpc.make(WS_METHODS.libraryDelete, {
  payload: LibraryDeleteInput,
  success: LibraryItemsResult,
  error: WsRpcError,
});
export const WsLibraryCreateFolderRpc = Rpc.make(WS_METHODS.libraryCreateFolder, {
  payload: LibraryCreateFolderInput,
  success: LibraryFolderResult,
  error: WsRpcError,
});
export const WsLibraryRenameFolderRpc = Rpc.make(WS_METHODS.libraryRenameFolder, {
  payload: LibraryRenameFolderInput,
  success: LibraryFolderResult,
  error: WsRpcError,
});
export const WsLibraryDeleteFolderRpc = Rpc.make(WS_METHODS.libraryDeleteFolder, {
  payload: LibraryDeleteFolderInput,
  success: Schema.Void,
  error: WsRpcError,
});
export const WsLibraryRegisterRpc = Rpc.make(WS_METHODS.libraryRegister, {
  payload: LibraryRegisterInput,
  success: LibraryItemsResult,
  error: WsRpcError,
});
export const WsLibraryImportRpc = Rpc.make(WS_METHODS.libraryImport, {
  payload: LibraryImportInput,
  success: LibraryImportResult,
  error: WsRpcError,
});

export const WsMossbotRoomUpdateRpc = Rpc.make(WS_METHODS.mossbotRoomUpdate, {
  payload: MossbotRoomUpdateInput,
  success: MossbotRoom,
  error: WsRpcError,
});
export const WsMossbotRoomCancelRpc = Rpc.make(WS_METHODS.mossbotRoomCancel, {
  payload: MossbotRoomGetInput,
  success: MossbotRoom,
  error: WsRpcError,
});
export const WsMossbotRoomListRpc = Rpc.make(WS_METHODS.mossbotRoomList, {
  payload: Schema.Struct({}),
  success: Schema.Array(MossbotRoom),
  error: WsRpcError,
});
export const WsMossbotRoomCreateRpc = Rpc.make(WS_METHODS.mossbotRoomCreate, {
  payload: MossbotRoomCreateInput,
  success: MossbotRoom,
  error: WsRpcError,
});
export const WsMossbotRoomGetRpc = Rpc.make(WS_METHODS.mossbotRoomGet, {
  payload: MossbotRoomGetInput,
  success: MossbotRoomView,
  error: WsRpcError,
});
export const WsMossbotRoomSendRpc = Rpc.make(WS_METHODS.mossbotRoomSend, {
  payload: MossbotRoomSendInput,
  success: MossbotRoom,
  error: WsRpcError,
});
export const WsMossbotRoomDeleteRpc = Rpc.make(WS_METHODS.mossbotRoomDelete, {
  payload: MossbotRoomGetInput,
  success: MossbotRoomDeleteResult,
  error: WsRpcError,
});

export const WsProjectAgentGetOverviewRpc = Rpc.make(WS_METHODS.projectAgentGetOverview, {
  payload: ProjectAgentGetOverviewInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentListSummariesRpc = Rpc.make(WS_METHODS.projectAgentListSummaries, {
  payload: ProjectAgentListSummariesInput,
  success: ProjectAgentListSummariesResult,
  error: WsRpcError,
});
export const WsProjectAgentConfigureRpc = Rpc.make(WS_METHODS.projectAgentConfigure, {
  payload: ProjectAgentConfigureInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentLinkProjectRpc = Rpc.make(WS_METHODS.projectAgentLinkProject, {
  payload: ProjectAgentLinkProjectInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentUnlinkProjectRpc = Rpc.make(WS_METHODS.projectAgentUnlinkProject, {
  payload: ProjectAgentUnlinkProjectInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentPauseGroupRpc = Rpc.make(WS_METHODS.projectAgentPauseGroup, {
  payload: ProjectAgentGroupControlInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentResumeGroupRpc = Rpc.make(WS_METHODS.projectAgentResumeGroup, {
  payload: ProjectAgentGroupControlInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentArchiveGroupRpc = Rpc.make(WS_METHODS.projectAgentArchiveGroup, {
  payload: ProjectAgentGroupControlInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentUnarchiveGroupRpc = Rpc.make(WS_METHODS.projectAgentUnarchiveGroup, {
  payload: ProjectAgentGroupControlInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentRestartCoordinatorRpc = Rpc.make(
  WS_METHODS.projectAgentRestartCoordinator,
  {
    payload: ProjectAgentGroupControlInput,
    success: ProjectAgentOverview,
    error: WsRpcError,
  },
);
export const WsProjectAgentDeleteGroupRpc = Rpc.make(WS_METHODS.projectAgentDeleteGroup, {
  payload: ProjectAgentDeleteGroupInput,
  success: ProjectAgentDeleteGroupResult,
  error: WsRpcError,
});
export const WsProjectAgentStartGoalRpc = Rpc.make(WS_METHODS.projectAgentStartGoal, {
  payload: ProjectAgentStartGoalInput,
  success: ProjectGoal,
  error: WsRpcError,
});
export const WsProjectAgentUpdateGoalRpc = Rpc.make(WS_METHODS.projectAgentUpdateGoal, {
  payload: ProjectAgentUpdateGoalInput,
  success: ProjectGoal,
  error: WsRpcError,
});
export const WsProjectAgentPauseGoalRpc = Rpc.make(WS_METHODS.projectAgentPauseGoal, {
  payload: ProjectAgentGoalControlInput,
  success: ProjectGoal,
  error: WsRpcError,
});
export const WsProjectAgentResumeGoalRpc = Rpc.make(WS_METHODS.projectAgentResumeGoal, {
  payload: ProjectAgentGoalControlInput,
  success: ProjectGoal,
  error: WsRpcError,
});
export const WsProjectAgentStopGoalRpc = Rpc.make(WS_METHODS.projectAgentStopGoal, {
  payload: ProjectAgentGoalControlInput,
  success: ProjectGoal,
  error: WsRpcError,
});
export const WsProjectAgentListTasksRpc = Rpc.make(WS_METHODS.projectAgentListTasks, {
  payload: ProjectAgentListTasksInput,
  success: ProjectAgentListTasksResult,
  error: WsRpcError,
});
export const WsProjectAgentUpdateTaskRpc = Rpc.make(WS_METHODS.projectAgentUpdateTask, {
  payload: ProjectAgentUpdateTaskInput,
  success: ProjectTask,
  error: WsRpcError,
});
export const WsProjectAgentCreateTaskRpc = Rpc.make(WS_METHODS.projectAgentCreateTask, {
  payload: ProjectAgentCreateTaskInput,
  success: ProjectTask,
  error: WsRpcError,
});
export const WsProjectAgentListEvidenceRpc = Rpc.make(WS_METHODS.projectAgentListEvidence, {
  payload: ProjectAgentListEvidenceInput,
  success: ProjectAgentListEvidenceResult,
  error: WsRpcError,
});
export const WsProjectAgentListThreadIndexRpc = Rpc.make(WS_METHODS.projectAgentListThreadIndex, {
  payload: ProjectAgentListThreadIndexInput,
  success: ProjectAgentListThreadIndexResult,
  error: WsRpcError,
});
export const WsProjectAgentExcludeThreadRpc = Rpc.make(WS_METHODS.projectAgentExcludeThread, {
  payload: ProjectAgentExcludeThreadInput,
  success: ProjectThreadIndexEntry,
  error: WsRpcError,
});
export const WsProjectAgentBackfillSummariesRpc = Rpc.make(
  WS_METHODS.projectAgentBackfillSummaries,
  {
    payload: ProjectAgentBackfillInput,
    success: ProjectAgentOverview,
    error: WsRpcError,
  },
);
export const WsProjectAgentListActivityRpc = Rpc.make(WS_METHODS.projectAgentListActivity, {
  payload: ProjectAgentListActivityInput,
  success: ProjectAgentListActivityResult,
  error: WsRpcError,
});
export const WsProjectAgentListDocumentsRpc = Rpc.make(WS_METHODS.projectAgentListDocuments, {
  payload: ProjectAgentListDocumentsInput,
  success: ProjectAgentListDocumentsResult,
  error: WsRpcError,
});
export const WsProjectAgentReadDocumentRpc = Rpc.make(WS_METHODS.projectAgentReadDocument, {
  payload: ProjectAgentReadDocumentInput,
  success: ProjectAgentReadDocumentResult,
  error: WsRpcError,
});
export const WsProjectAgentWriteDocumentRpc = Rpc.make(WS_METHODS.projectAgentWriteDocument, {
  payload: ProjectAgentWriteDocumentInput,
  success: ProjectDocumentRevision,
  error: WsRpcError,
});
export const WsProjectAgentExportDocumentsRpc = Rpc.make(WS_METHODS.projectAgentExportDocuments, {
  payload: ProjectAgentExportDocumentsInput,
  success: ProjectAgentExportDocumentsResult,
  error: WsRpcError,
});
export const WsProjectAgentRefreshDigestRpc = Rpc.make(WS_METHODS.projectAgentRefreshDigest, {
  payload: ProjectAgentRefreshDigestInput,
  success: ProjectAgentOverview,
  error: WsRpcError,
});
export const WsProjectAgentLibraryListRpc = Rpc.make(WS_METHODS.projectAgentLibraryList, {
  payload: ProjectAgentLibraryListInput,
  success: ProjectAgentLibraryListResult,
  error: WsRpcError,
});
export const WsProjectAgentLibraryMkdirRpc = Rpc.make(WS_METHODS.projectAgentLibraryMkdir, {
  payload: ProjectAgentLibraryMkdirInput,
  success: ProjectAgentLibraryMutationResult,
  error: WsRpcError,
});
export const WsProjectAgentLibraryRenameRpc = Rpc.make(WS_METHODS.projectAgentLibraryRename, {
  payload: ProjectAgentLibraryRenameInput,
  success: ProjectAgentLibraryMutationResult,
  error: WsRpcError,
});
export const WsProjectAgentLibraryDeleteRpc = Rpc.make(WS_METHODS.projectAgentLibraryDelete, {
  payload: ProjectAgentLibraryDeleteInput,
  success: ProjectAgentLibraryMutationResult,
  error: WsRpcError,
});
export const WsProjectAgentLibraryHistoryRpc = Rpc.make(WS_METHODS.projectAgentLibraryHistory, {
  payload: ProjectAgentLibraryHistoryInput,
  success: ProjectAgentLibraryHistoryResult,
  error: WsRpcError,
});
export const WsProjectAgentLibraryRestoreRpc = Rpc.make(WS_METHODS.projectAgentLibraryRestore, {
  payload: ProjectAgentLibraryRestoreInput,
  success: ProjectAgentLibraryMutationResult,
  error: WsRpcError,
});
export const WsProjectAgentLibraryStatusRpc = Rpc.make(WS_METHODS.projectAgentLibraryStatus, {
  payload: ProjectAgentLibraryStatusInput,
  success: ProjectAgentLibraryStatusResult,
  error: WsRpcError,
});
export const WsProjectAgentResolveWorkerRpc = Rpc.make(WS_METHODS.projectAgentResolveWorker, {
  payload: ProjectAgentResolveWorkerInput,
  success: ProjectAgentResolveWorkerResult,
  error: WsRpcError,
});
export const WsSubscribeProjectAgentEventsRpc = Rpc.make(WS_METHODS.subscribeProjectAgentEvents, {
  payload: ProjectAgentSubscribeInput,
  success: ProjectAgentStreamEvent,
  error: WsRpcError,
  stream: true,
});

export const WsBootstrapRpcGroup = RpcGroup.make(WsBootstrapNegotiateRpc);

type WsRpcExports = Omit<typeof import("./rpc"), "WsFeatureRpcGroup" | "WsRpcGroup">;

// RPCs owned by the satellite groups (bootstrap/device/computer/project-agent/
// library) must stay out of the feature union; computer-history RPCs belong to
// the feature group even though they share the WsComputer prefix.
type WsSatelliteRpcKey =
  | "WsBootstrapNegotiateRpc"
  | "WsSubscribeDeviceEventsRpc"
  | "WsSubscribeComputerEventsRpc"
  | "WsSubscribeProjectAgentEventsRpc"
  | `WsDevice${string}Rpc`
  | `WsProjectAgent${string}Rpc`
  | `WsMossbotRoom${string}Rpc`
  | `WsLibrary${string}Rpc`
  | `WsPages${string}Rpc`
  // Page RPC names predate the grouped WsPages convention.
  | `WsPage${string}Rpc`;

// The explicit mapped annotation keeps declaration emit finite: with 200+
// members the group's inferred type exceeds the compiler's serialize limit.
type WsFeatureRpc = {
  [Key in keyof WsRpcExports]: Key extends WsSatelliteRpcKey
    ? never
    : Key extends `WsComputer${string}Rpc`
      ? // Computer-history RPCs belong to this group even though the computer
        // satellite shares the WsComputer prefix.
        Key extends `WsComputerHistory${string}Rpc`
        ? WsRpcExports[Key] extends Rpc.Any
          ? WsRpcExports[Key]
          : never
        : never
      : WsRpcExports[Key] extends Rpc.Any
        ? WsRpcExports[Key]
        : never;
}[keyof WsRpcExports];

export const WsFeatureRpcGroup: RpcGroup.RpcGroup<WsFeatureRpc> = RpcGroup.make(
  WsOrchestrationDispatchCommandRpc,
  WsGuestShareCreateRpc,
  WsGuestShareCloseRpc,
  WsGuestShareResolveMessageRpc,
  WsGuestShareSubscribeRpc,
  WsAccountSignInSubscribeRpc,
  WsAccountSignInApproveRpc,
  WsAccountSignInDenyRpc,
  WsOrchestrationSettleTurnDispatchRpc,
  WsOrchestrationImportThreadRpc,
  WsListProjectImportsRpc,
  WsImportProjectRpc,
  WsLoadProjectImportHistoryRpc,
  WsOrchestrationRegenerateThreadTitleRpc,
  WsOrchestrationPredictNextMessageRpc,
  WsOrchestrationGetSnapshotRpc,
  WsOrchestrationGetShellSnapshotRpc,
  WsOrchestrationGetThreadDetailSnapshotRpc,
  WsOrchestrationSearchThreadsRpc,
  WsOrchestrationRepairStateRpc,
  WsOrchestrationGetTurnDiffRpc,
  WsOrchestrationGetInlineVisualRpc,
  WsOrchestrationGetFullThreadDiffRpc,
  WsOrchestrationReplayEventsRpc,
  WsOrchestrationListProviderDeliveryBlockersRpc,
  WsOrchestrationReconcileProviderDeliveryRpc,
  WsOrchestrationPrepareQuitResumeRpc,
  WsOrchestrationSubscribeShellRpc,
  WsOrchestrationUnsubscribeShellRpc,
  WsOrchestrationSubscribeThreadRpc,
  WsOrchestrationUnsubscribeThreadRpc,
  WsOrchestrationSubscribeDomainEventsRpc,
  WsProjectsDiscoverScriptsRpc,
  WsProjectsListDirectoriesRpc,
  WsProjectsSearchEntriesRpc,
  WsProjectsSearchLocalEntriesRpc,
  WsProjectsSearchContentRpc,
  WsProjectsPrewarmSearchIndexRpc,
  WsProjectsReadFileRpc,
  WsProjectsSubscribeFileChangeRpc,
  WsProjectsResolveWorkspaceFileReferencesRpc,
  WsProjectsResolveOutOfRootFileReferenceRpc,
  WsProjectsStatThreadOutputFilesRpc,
  WsProjectsCreateLocalFilePreviewGrantRpc,
  WsProjectsWriteFileRpc,
  WsProjectsRunDevServerRpc,
  WsProjectsStopDevServerRpc,
  WsProjectsListDevServersRpc,
  WsProjectsReadDevServerLogRpc,
  WsProjectsReadLaunchConfigurationsRpc,
  WsSubscribeProjectDevServerEventsRpc,
  WsProjectsProvisionFromGitHubRpc,
  WsStudioListThreadOutputsRpc,
  WsFilesystemBrowseRpc,
  WsDialogsPickFolderRpc,
  WsShellOpenInEditorRpc,
  WsGitGithubRepositoryRpc,
  WsGitStatusRpc,
  WsGitReadWorkingTreeDiffRpc,
  WsGitBlameLineRpc,
  WsGitReadFileAtRevRpc,
  WsGitWorkingTreeDiffStatsRpc,
  WsGitSummarizeDiffRpc,
  WsGitPullRpc,
  WsGitRunStackedActionRpc,
  WsGitResolvePullRequestRpc,
  WsGitPullRequestSnapshotRpc,
  WsGitPreparePullRequestThreadRpc,
  WsGitHubInboxConnectionRpc,
  WsGitHubInboxListRpc,
  WsGitHubInboxListMoreRpc,
  WsGitHubInboxIssueDetailRpc,
  WsGitHubInboxIssueCommentRpc,
  WsGitHubInboxIssueUpdateRpc,
  WsGitHubInboxIssueCandidatesRpc,
  WsIssueSourcesStatusRpc,
  WsIssueSourcesListRpc,
  WsIssueSourcesDetailRpc,
  WsIssueSourcesUpdateRpc,
  WsIssueSourcesCommentRpc,
  WsIssueSourcesCandidatesRpc,
  WsPullRequestsDetailRpc,
  WsPullRequestsReviewCommentsRpc,
  WsPullRequestsDiffRpc,
  WsPullRequestsActionRpc,
  WsPullRequestsCommentRpc,
  WsPullRequestsSetPinnedRpc,
  WsPullRequestsGetAutoFixRpc,
  WsPullRequestsSetAutoFixRpc,
  WsGitListBranchesRpc,
  WsGitListRecentCommitsRpc,
  WsGitCreateWorktreeRpc,
  WsGitCreateDetachedWorktreeRpc,
  WsGitRemoveWorktreeRpc,
  WsGitCreateBranchRpc,
  WsGitCheckoutRpc,
  WsGitStashAndCheckoutRpc,
  WsGitStashDropRpc,
  WsGitStashInfoRpc,
  WsGitRemoveIndexLockRpc,
  WsGitInitRpc,
  WsGitStageFilesRpc,
  WsGitUnstageFilesRpc,
  WsGitHandoffThreadRpc,
  WsTerminalOpenRpc,
  WsTerminalWriteRpc,
  WsTerminalAckOutputRpc,
  WsTerminalResizeRpc,
  WsTerminalClearRpc,
  WsTerminalRestartRpc,
  WsTerminalCloseRpc,
  WsSubscribeTerminalEventsRpc,
  WsServerGetRuntimeStatusRpc,
  WsServerGetConfigRpc,
  WsServerGetEnvironmentRpc,
  WsServerGetSettingsRpc,
  WsServerGetAuthSessionRpc,
  WsServerCreateAuthPairingTokenRpc,
  WsServerListAuthPairingLinksRpc,
  WsServerRevokeAuthPairingLinkRpc,
  WsServerListAuthClientsRpc,
  WsServerRevokeAuthClientRpc,
  WsServerRevokeOtherAuthClientsRpc,
  WsServerWorkspaceImportProbeRpc,
  WsServerWorkspaceImportApplyRpc,
  WsServerWorkspaceImportSyncRpc,
  WsServerUpdateSettingsRpc,
  WsServerSaveUnifiedProviderRpc,
  WsServerDeleteUnifiedProviderRpc,
  WsServerTestUnifiedProviderRpc,
  WsServerRefreshProvidersRpc,
  WsServerUpdateProviderRpc,
  WsServerInstallProviderRpc,
  WsServerManageProviderInstallationRpc,
  WsServerStartProviderLoginRpc,
  WsServerCancelProviderLoginRpc,
  WsServerListExternalMcpIntegrationsRpc,
  WsServerCreateExternalMcpIntegrationRpc,
  WsServerRevokeExternalMcpIntegrationRpc,
  WsServerRefreshExternalMcpPairingRpc,
  WsServerListMcpConnectorsRpc,
  WsServerConnectMcpConnectorRpc,
  WsServerDisconnectMcpConnectorRpc,
  WsServerGetMcpConnectorSetupRpc,
  WsServerListMcpConnectorToolsRpc,
  WsServerListMossServicePluginsRpc,
  WsServerSetMossServicePluginInstalledRpc,
  WsServerGetHtmlRenderMapConfigRpc,
  WsMossAppsGetStatusRpc,
  WsMossAppsListToolkitsRpc,
  WsMossAppsListConnectionsRpc,
  WsMossAppsConnectFieldsRpc,
  WsMossAppsConnectRpc,
  WsMossAppsDisconnectRpc,
  WsServerListWorktreesRpc,
  WsServerListLocalServersRpc,
  WsServerStopLocalServerRpc,
  WsServerGetProviderUsageSnapshotRpc,
  WsServerListProviderUsageRpc,
  WsServerConsumeCodexResetCreditRpc,
  WsStatsGetProfileStatsRpc,
  WsStatsGetProfileTokenStatsRpc,
  WsStatsGetRecapRpc,
  WsStatsGetUsageAnalyticsRpc,
  WsProfileGetRpc,
  WsProfileUpdateRpc,
  WsProfileCheckHandleRpc,
  WsProfileUploadAvatarRpc,
  WsServerGetDiagnosticsRpc,
  WsServerPrepareDevsReportRpc,
  WsServerSubmitDevsReportRpc,
  WsServerListDevsReportsRpc,
  WsServerReadThreadDiagnosticsRpc,
  WsServerPrewarmVoiceRpc,
  WsServerTranscribeVoiceRpc,
  WsServerGenerateThreadRecapRpc,
  WsServerGenerateComposerPredictionRpc,
  WsServerGenerateAutomationIntentRpc,
  WsServerUpsertKeybindingRpc,
  WsServerMossAccountSessionRpc,
  WsServerMossAccountSelectRealmRpc,
  WsServerMossAccountStartPhoneLoginRpc,
  WsServerMossAccountVerifyPhoneLoginRpc,
  WsServerMossAccountLogoutRpc,
  WsServerMossCloudAccountStateRpc,
  WsServerMossCloudAccountListRpc,
  WsServerMossCloudAccountSelectRpc,
  WsServerMossCloudAccountRemoveRpc,
  WsServerMossCloudAccountSignUpRpc,
  WsServerMossCloudAccountSignInRpc,
  WsServerMossCloudAccountRefreshRpc,
  WsServerMossCloudAccountStartGoogleOAuthRpc,
  WsServerMossCloudAccountExchangeGoogleOAuthCodeRpc,
  WsServerMossCloudAccountRequestPasswordResetRpc,
  WsServerMossCloudAccountExchangeCodeRpc,
  WsServerMossCloudAccountUpdatePasswordRpc,
  WsServerMossCloudAccountLogoutRpc,
  WsServerMossEnterpriseKeyStateRpc,
  WsServerMossEnterpriseKeySignInRpc,
  WsServerMossEnterpriseKeyActivateRpc,
  WsServerMossEnterpriseKeySignOutRpc,
  WsServerMossDeveloperKeyListRpc,
  WsServerMossDeveloperKeyCreateRpc,
  WsServerMossDeveloperKeyRevokeRpc,
  WsServerMossPayCatalogRpc,
  WsServerMossPayQuotaRpc,
  WsServerMossPayCreateOrderRpc,
  WsServerMossPayGetOrderRpc,
  WsServerMossPayCloseOrderRpc,
  WsServerMossPaySubscriptionRpc,
  WsServerMossPayCreateSubscriptionRpc,
  WsServerMossPayUpgradeSubscriptionRpc,
  WsServerMossPayDowngradeSubscriptionRpc,
  WsServerMossPayCancelSubscriptionRpc,
  WsServerMossPayPaymentHistoryRpc,
  WsServerMossPayDismissNotificationRpc,
  WsRealtimeVoiceListVoicesRpc,
  WsRealtimeVoiceClaimRpc,
  WsRealtimeVoiceReleaseClaimRpc,
  WsRealtimeVoiceStartRpc,
  WsRealtimeVoiceReportClientStateRpc,
  WsRealtimeVoiceResolveScreenContextRpc,
  WsRealtimeVoiceAppendTextRpc,
  WsRealtimeVoiceAppendSpeechRpc,
  WsRealtimeVoiceStopRpc,
  WsRealtimeVoiceGetStateRpc,
  WsRealtimeVoiceSubscribeRpc,
  WsServerEditKeybindingsRpc,
  WsSubscribeServerLifecycleRpc,
  WsSubscribeServerConfigRpc,
  WsSubscribeServerProviderStatusesRpc,
  WsSubscribeServerKeepAwakeRpc,
  WsSubscribeServerSettingsRpc,
  WsProviderGetComposerCapabilitiesRpc,
  WsProviderCompactThreadRpc,
  WsProviderListCommandsRpc,
  WsProviderListSkillsRpc,
  WsProviderReadSkillRpc,
  WsProviderListSkillsCatalogRpc,
  WsProviderListPluginsRpc,
  WsProviderReadPluginRpc,
  WsProviderAddMarketplaceRpc,
  WsProviderRemoveMarketplaceRpc,
  WsProviderUpgradeMarketplaceRpc,
  WsProviderInstallPluginRpc,
  WsProviderUninstallPluginRpc,
  WsProviderSetPluginEnabledRpc,
  WsProviderListAppsRpc,
  WsProviderSetAppEnabledRpc,
  WsProviderReadAppToolsRpc,
  WsProviderReadAppConnectorRpc,
  WsProviderReadAppConnectorTermsRpc,
  WsProviderStartAppConnectionRpc,
  WsProviderCompleteAppConnectionRpc,
  WsProviderListModelsRpc,
  WsProviderGetCatalogSnapshotRpc,
  WsProviderListAgentsRpc,
  WsProviderListMcpRpc,
  WsProviderCatalogSelectionRpc,
  WsProviderResourceImportInventoryRpc,
  WsProviderResourceImportPlanRpc,
  WsProviderResourceImportApplyRpc,
  WsProviderResourceImportRollbackRpc,
  WsProviderPrepareMossResourceMutationRpc,
  WsProviderCreateMossResourceRpc,
  WsProviderDeleteMossResourceRpc,
  WsProviderUpdateMossResourceRpc,
  WsProviderListSessionsRpc,
  WsProviderGetLaunchPlanRpc,
  WsProviderGetLoopLedgerDashboardSnapshotRpc,
  WsProviderSubmitPermissionActionRpc,
  WsProviderSubscribeNormalizedSessionEventsRpc,
  WsAutomationListRpc,
  WsAutomationGetMemoryRpc,
  WsAutomationCreateRpc,
  WsAutomationUpdateRpc,
  WsAutomationDeleteRpc,
  WsAutomationRunNowRpc,
  WsAutomationCancelRunRpc,
  WsAutomationMarkRunReadRpc,
  WsAutomationArchiveRunRpc,
  WsAutomationResolveProposalRpc,
  WsSubscribeAutomationEventsRpc,
  WsComputerHistoryGetStateRpc,
  WsComputerHistoryGetSettingsRpc,
  WsComputerHistoryUpdateSettingsRpc,
  WsComputerHistoryListApplicationsRpc,
  WsComputerHistoryResolveApplicationsRpc,
  WsComputerHistorySetEnabledRpc,
  WsComputerHistoryRetryActivationRpc,
  WsComputerHistoryPauseRpc,
  WsComputerHistoryResumeRpc,
  WsComputerHistoryListHistoryRpc,
  WsComputerHistoryListSuggestionsRpc,
  WsComputerHistoryListSummaryIntervalsRpc,
  WsComputerHistoryRevealInFinderRpc,
  WsComputerHistoryClearHistoryRpc,
  WsTodoListRpc,
  WsTodoCreateRpc,
  WsTodoUpdateRpc,
  WsTodoDeleteRpc,
  WsSubscribeTodoEventsRpc,
  WsSecretRequestAnswerRpc,
  WsAgentFeedbackListRpc,
  WsAgentFeedbackDismissRpc,
);

// Project-agent RPCs live in a satellite group: folding them into
// WsFeatureRpcGroup pushes its inferred type past the declaration emit limit.
export const WsProjectAgentRpcGroup = RpcGroup.make(
  WsMossbotRoomUpdateRpc,
  WsMossbotRoomCancelRpc,
  WsMossbotRoomListRpc,
  WsMossbotRoomCreateRpc,
  WsMossbotRoomGetRpc,
  WsMossbotRoomSendRpc,
  WsMossbotRoomDeleteRpc,
  WsProjectAgentGetOverviewRpc,
  WsProjectAgentListSummariesRpc,
  WsProjectAgentConfigureRpc,
  WsProjectAgentLinkProjectRpc,
  WsProjectAgentUnlinkProjectRpc,
  WsProjectAgentPauseGroupRpc,
  WsProjectAgentResumeGroupRpc,
  WsProjectAgentArchiveGroupRpc,
  WsProjectAgentUnarchiveGroupRpc,
  WsProjectAgentRestartCoordinatorRpc,
  WsProjectAgentDeleteGroupRpc,
  WsProjectAgentStartGoalRpc,
  WsProjectAgentUpdateGoalRpc,
  WsProjectAgentPauseGoalRpc,
  WsProjectAgentResumeGoalRpc,
  WsProjectAgentStopGoalRpc,
  WsProjectAgentListTasksRpc,
  WsProjectAgentUpdateTaskRpc,
  WsProjectAgentCreateTaskRpc,
  WsProjectAgentListEvidenceRpc,
  WsProjectAgentListThreadIndexRpc,
  WsProjectAgentExcludeThreadRpc,
  WsProjectAgentBackfillSummariesRpc,
  WsProjectAgentListActivityRpc,
  WsProjectAgentListDocumentsRpc,
  WsProjectAgentReadDocumentRpc,
  WsProjectAgentWriteDocumentRpc,
  WsProjectAgentExportDocumentsRpc,
  WsProjectAgentRefreshDigestRpc,
  WsProjectAgentLibraryListRpc,
  WsProjectAgentLibraryMkdirRpc,
  WsProjectAgentLibraryRenameRpc,
  WsProjectAgentLibraryDeleteRpc,
  WsProjectAgentLibraryHistoryRpc,
  WsProjectAgentLibraryRestoreRpc,
  WsProjectAgentLibraryStatusRpc,
  WsProjectAgentResolveWorkerRpc,
  WsSubscribeProjectAgentEventsRpc,
);

// Library RPCs live in a satellite group for the same declaration-emit reason
// as the project-agent group; the server merges it into the admitted union.
export const WsLibraryRpcGroup = RpcGroup.make(
  WsLibraryListRpc,
  WsLibrarySyncRpc,
  WsLibraryFavoriteRpc,
  WsLibraryMoveRpc,
  WsLibraryRenameRpc,
  WsLibraryTrashRpc,
  WsLibraryRestoreRpc,
  WsLibraryDeleteRpc,
  WsLibraryCreateFolderRpc,
  WsLibraryRenameFolderRpc,
  WsLibraryDeleteFolderRpc,
  WsLibraryRegisterRpc,
  WsLibraryImportRpc,
);

/** @deprecated Use WsFeatureRpcGroup. Bootstrap is intentionally a separate endpoint/group. */
export const WsRpcGroup: typeof WsFeatureRpcGroup = WsFeatureRpcGroup;
