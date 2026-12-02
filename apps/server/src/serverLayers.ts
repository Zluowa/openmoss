import { MossbotRoomsLive } from "./mossbotRooms/service";
import { ProjectionThreadMessageRepositoryLive } from "./persistence/Layers/ProjectionThreadMessages";
import { OrchestrationCommandReceiptRepositoryLive } from "./persistence/Layers/OrchestrationCommandReceipts";
import { QueuedTurnPromotionRepositoryLive } from "./persistence/Layers/QueuedTurnPromotions";
import { HubWorkRepositoryLive } from "./persistence/Layers/HubWorkRepository";
import { ManagedAttachmentRepositoryLive } from "./persistence/Layers/ManagedAttachments";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Layer } from "effect";

import { AgentGatewayLive } from "./agentGateway/Layers/AgentGateway";
import { AgentGatewayOperationRepositoryLive } from "./agentGateway/Layers/AgentGatewayOperationRepository";
import { AgentGatewayCredentialsWithSecretsLive } from "./agentGateway/Layers/AgentGatewayCredentials";
import { BrowserAutomationHostLive } from "./browserAutomation/Layers/BrowserAutomationHost";
import { AutomationRunReactorLive } from "./automation/Layers/AutomationRunReactor";
import { AutomationSchedulerLive } from "./automation/Layers/AutomationScheduler";
import { AutomationServiceLive } from "./automation/Layers/AutomationService";
import { CheckpointDiffQueryLive } from "./checkpointing/Layers/CheckpointDiffQuery";
import { CheckpointStoreLive } from "./checkpointing/Layers/CheckpointStore";
import { CheckpointReactorLive } from "./orchestration/Layers/CheckpointReactor";
import { OrchestrationReactorLive } from "./orchestration/Layers/OrchestrationReactor";
import { HubOutputReactorLive } from "./orchestration/Layers/HubOutputReactor";
import { ThreadGitMetadataReactorLive } from "./orchestration/Layers/ThreadGitMetadataReactor";
import { ProviderCommandReactorLive } from "./orchestration/Layers/ProviderCommandReactor";
import { ProviderRuntimeIngestionLive } from "./orchestration/Layers/ProviderRuntimeIngestion";
import { RuntimeReceiptBusLive } from "./orchestration/Layers/RuntimeReceiptBus";
import { SidechatExpiryReactorLive } from "./orchestration/Layers/SidechatExpiryReactor";
import { ThreadSnoozeReactorLive } from "./orchestration/Layers/ThreadSnoozeReactor";
import { ThreadDeletionReactorLive } from "./orchestration/Layers/ThreadDeletionReactor";
import { TurnCheckpointCoordinatorLive } from "./orchestration/Layers/TurnCheckpointCoordinator";
import { OrchestrationLayerLive } from "./orchestration/runtimeLayer";

import { DevServerManagerLive } from "./devServerManager";
import { DeviceServiceLive } from "./device/Layers/DeviceService";
import type { DeviceService } from "./device/Services/DeviceService";
import { ComputerServiceLive } from "./computer/Layers/ComputerService";
import { KeybindingsLive } from "./keybindings";
import { GitCoreLive } from "./git/Layers/GitCore";
import { GitLayerLive, TextGenerationLayerLive } from "./git/runtimeLayer";
import { TerminalLayerLive } from "./terminal/runtimeLayer";
import { AuthControlPlaneLive } from "./auth/Layers/AuthControlPlane";
import { BootstrapCredentialServiceLive } from "./auth/Layers/BootstrapCredentialService";
import { ServerAuthLive } from "./auth/Layers/ServerAuth";
import { ServerAuthPolicyLive } from "./auth/Layers/ServerAuthPolicy";
import { ServerSecretStoreLive } from "./auth/Layers/ServerSecretStore";
import { SessionCredentialServiceLive } from "./auth/Layers/SessionCredentialService";
import { ProfileStatsQueryLive } from "./profileStats";
import { RecapStatsQueryLive } from "./recapStats";
import { UsageAnalyticsQueryLive } from "./usageAnalyticsStats";
import { ThreadSearchQueryLive } from "./threadSearch";
import { ProfileStatsArchiveLive } from "./profileStatsArchive";
import { ServerEventLoopMonitorLive } from "./eventLoopMonitor";
import { ServerLifecycleEventsLive } from "./serverLifecycleEvents";
import { ServerRuntimeStartupLive } from "./serverRuntimeStartup";
import { KeepAwakeLive } from "./keepAwake";
import { ErrorReportsPreferenceLive } from "./observability/errorReportsPreference";
import { ServerSettingsLive } from "./serverSettings";
import { WorkspaceLayerLive } from "./workspace/runtimeLayer";
import { ProjectFaviconResolverLive } from "./project/Layers/ProjectFaviconResolver";
import { ExternalMcpRepositoryLive } from "./externalMcp/Layers/ExternalMcpRepository";
import { ExternalMcpServiceLive } from "./externalMcp/Layers/ExternalMcpService";
import { ExternalMcpGatewayLive } from "./externalMcp/Layers/ExternalMcpGateway";
import { McpConnectorsLive } from "./mcpConnectors/Layers/McpConnectors";
import { ServerEnvironmentLive } from "./environment/Layers/ServerEnvironment";
import { AutomationRepositoryLive } from "./persistence/Layers/AutomationRepository";
import { TodoRepositoryLive } from "./persistence/Layers/TodoRepository";
import { LibraryRepositoryLive } from "./persistence/Layers/LibraryRepository";
import { LibraryServiceLive } from "./library/Layers/LibraryService";
import { PageTypesServiceLive } from "./pages/types/PageTypesService";
import { PageSharingServiceLive } from "./pages/sharing/PageSharingServiceLive";
import { PageSpaceSyncLive } from "./pages/realtime/cloud/PageSpaceSyncService";
import {
  AccountPageRecoveryLive,
  AccountRecoveryPublicationLive,
  PageAccountRecoveryRpcLive,
} from "./pages/realtime/cloud/PageAccountRecoveryService";
import { AccountRecoveryRuntimeLive } from "./pages/realtime/cloud/control/accountRecoveryRuntime";
import {
  AccountRecoveryAuthorityConfig,
  AccountRecoveryAuthorityLive as AccountRecoveryAuthorityRuntimeLive,
  type AccountRecoveryAuthorityProvision,
} from "./pages/realtime/cloud/control/accountRecoveryAuthorityRuntime";
import { PageAppPublicationOwnerLive } from "./pages/sharing/PageAppPublicationOwner";
import { PagesRealtimeLive } from "./pages/realtime/PageRealtimeService";
import { PageDraftsServiceLive } from "./pages/drafts/Layers/PageDraftsService";
import { PageAppsServiceLive } from "./pages/apps/PageAppsServiceLive";
import { TodoServiceLive } from "./todo/Layers/TodoService";
import { SecretRequestsLive } from "./secretRequests/Layers/SecretRequests";
import { AgentFeedbackLive } from "./agentFeedback/Layers/AgentFeedback";
import { GuestShareRepositoryLive } from "./persistence/Layers/GuestShareRepository";
import { GuestShareServiceLive } from "./guestShare/Layers/GuestShareService";
import { ShareRelayTransportLive } from "./guestShare/Services/ShareRelayTransport";
import { ProjectAgentRepositoryLive } from "./persistence/Layers/ProjectAgentRepository";
import { ProjectAgentReactorLive } from "./projectAgent/Layers/ProjectAgentReactor";
import { ProjectAgentServiceLive } from "./projectAgent/Layers/ProjectAgentService";
import { ProjectPullRequestPinsLive } from "./persistence/Layers/ProjectPullRequestPins";
import { ProjectionTurnRepositoryLive } from "./persistence/Layers/ProjectionTurns";
import { MossEnterpriseKeyAccountLive } from "./account/Layers/MossEnterpriseKeyAccount";
import { MossCloudAccountServiceLive } from "./account/Layers/MossCloudAccountService";
import { MossManagedProviderLive } from "./account/Layers/MossManagedProvider";
import { makeMossPayServiceLive, MossPayServiceLive } from "./account/Layers/MossPayService";
import type { MossPayServiceShape } from "./account/Services/MossPayService";
import { MossDeveloperKeyServiceLive } from "./account/Layers/MossDeveloperKeyService";
import { MossManagedTurnPreflightLive } from "./account/Layers/MossManagedTurnPreflight";
import { MossPhoneAccountServiceLive } from "./account/Layers/MossPhoneAccountService";
import { MossAccountPhoneAccessLive } from "./account/Layers/MossAccountPhoneAccess";
import { RealtimeVoiceServiceLive } from "./realtimeVoice/Layers/RealtimeVoiceService";
import { OrchestrationEventDeliveryRepositoryLive } from "./persistence/Layers/OrchestrationEventDeliveries";
import { ProviderRuntimeEventRepositoryLive } from "./persistence/Layers/ProviderRuntimeEvents";
import { ThreadDiagnosticsQueryLive } from "./diagnostics/Layers/ThreadDiagnosticsQuery";
import { HtmlRenderLive } from "./htmlRender/HtmlRender";
import { ServerBrowserServiceLive } from "./serverBrowser/ServerBrowserService";
import { ManagedAttachmentCleanupLive } from "./managedAttachmentCleanup";
import { PullRequestServiceLive } from "./pullRequests/Layers/PullRequestService";
import { PullRequestAutoFixRepositoryLive } from "./persistence/Layers/PullRequestAutoFixRepository";
import { PullRequestAutoFixServiceLive } from "./pullRequestAutoFix/Layers/PullRequestAutoFixService";
import { ComposerPredictionServiceLive } from "./composerPrediction/Layers/ComposerPredictionService";
import { GitHubInboxServiceLive } from "./githubInbox/Layers/GitHubInboxService";
import { IssueSourcesLive } from "./issueSources/IssueSources";
import { ServerProviderHealthLive } from "./provider/Layers/ProviderHealth";
import { makeServerProviderLayer } from "./provider/runtimeLayer";
import { MossProjectionAuthorityFactoryLive } from "./provider/mossProjectionAuthorityFactory";

export { makeServerProviderLayer } from "./provider/runtimeLayer";

export function provideThreadDeletionReactorDeviceService<
  ReactorServices,
  ReactorError,
  ReactorRequirements,
  DeviceError,
  DeviceRequirements,
>(
  reactorLayer: Layer.Layer<ReactorServices, ReactorError, ReactorRequirements>,
  deviceServiceLayer: Layer.Layer<DeviceService, DeviceError, DeviceRequirements>,
) {
  return reactorLayer.pipe(Layer.provideMerge(deviceServiceLayer));
}

export function makeServerRuntimeServicesLayer(
  options: {
    readonly agentGatewayCredentialsLayer?: typeof AgentGatewayCredentialsWithSecretsLive;
    readonly onMossPayReady?: (service: MossPayServiceShape) => void;
    /** Test-harness-only services supplied by an alternate process entry point. */
    readonly additionalRuntimeServicesLayer?: Layer.Layer<any, never, never>;
    /** Hosted authority wiring. Omit to keep the recovery authority route unavailable. */
    readonly accountRecoveryAuthorityProvision?: AccountRecoveryAuthorityProvision;
  } = {},
) {
  const agentGatewayCredentialsLayer =
    options.agentGatewayCredentialsLayer ?? AgentGatewayCredentialsWithSecretsLive;
  const serverSettingsLayer = ServerSettingsLive;
  const providerHealthLayer = ServerProviderHealthLive.pipe(
    Layer.provideMerge(serverSettingsLayer),
    Layer.provide(ServerSecretStoreLive),
  );
  const checkpointStoreLayer = CheckpointStoreLive.pipe(Layer.provide(GitCoreLive));

  const checkpointDiffQueryLayer = CheckpointDiffQueryLive.pipe(
    Layer.provideMerge(OrchestrationLayerLive),
    Layer.provideMerge(checkpointStoreLayer),
    Layer.provide(ProviderRuntimeEventRepositoryLive),
  );

  const runtimeServicesLayer = Layer.mergeAll(
    OrchestrationLayerLive,
    checkpointStoreLayer,
    checkpointDiffQueryLayer,
    RuntimeReceiptBusLive,
    TurnCheckpointCoordinatorLive,
    ...(options.additionalRuntimeServicesLayer === undefined
      ? []
      : [options.additionalRuntimeServicesLayer]),
  );
  const managedAttachmentCleanupLayer = ManagedAttachmentCleanupLive.pipe(
    Layer.provideMerge(runtimeServicesLayer),
  );
  const runtimeIngestionLayer = ProviderRuntimeIngestionLive.pipe(
    Layer.provideMerge(runtimeServicesLayer),
    Layer.provideMerge(ComputerServiceLive),
  );
  const hubOutputReactorLayer = HubOutputReactorLive.pipe(Layer.provideMerge(runtimeServicesLayer));
  const mossCloudAccountLayer = MossCloudAccountServiceLive.pipe(
    Layer.provide(MossManagedProviderLive),
    Layer.provide(ServerSecretStoreLive),
  );
  const mossPhoneAccountLayer = MossPhoneAccountServiceLive.pipe(
    Layer.provide(MossManagedProviderLive),
    Layer.provide(ServerSecretStoreLive),
  );
  const mossEnterpriseKeyLayer = MossEnterpriseKeyAccountLive.pipe(
    Layer.provide(MossManagedProviderLive),
    Layer.provide(ServerSecretStoreLive),
  );
  const mossPayLayer = (
    options.onMossPayReady
      ? makeMossPayServiceLive({ onReady: options.onMossPayReady })
      : MossPayServiceLive
  ).pipe(
    Layer.provide(mossCloudAccountLayer),
    Layer.provide(mossPhoneAccountLayer),
    Layer.provide(mossEnterpriseKeyLayer),
  );
  const textGenerationLayer = TextGenerationLayerLive.pipe(Layer.provide(mossPayLayer));
  const mossManagedTurnPreflightLayer = MossManagedTurnPreflightLive.pipe(
    Layer.provide(mossCloudAccountLayer),
    Layer.provide(mossPhoneAccountLayer),
  );
  const mossDeveloperKeyLayer = MossDeveloperKeyServiceLive.pipe(
    Layer.provide(mossCloudAccountLayer),
    Layer.provide(mossPhoneAccountLayer),
  );
  const threadGitMetadataReactorLayer = ThreadGitMetadataReactorLive.pipe(
    Layer.provideMerge(runtimeServicesLayer),
    Layer.provideMerge(GitLayerLive),
  );
  const automationServiceLayer = AutomationServiceLive.pipe(
    Layer.provideMerge(AutomationRepositoryLive),
    Layer.provideMerge(ProjectionTurnRepositoryLive),
    Layer.provideMerge(GitCoreLive),
    Layer.provideMerge(textGenerationLayer),
    Layer.provideMerge(serverSettingsLayer),
    Layer.provideMerge(runtimeServicesLayer),
  );
  const projectAgentServiceLayer = ProjectAgentServiceLive.pipe(
    Layer.provideMerge(HubWorkRepositoryLive),
    Layer.provideMerge(ProjectAgentRepositoryLive),
    Layer.provideMerge(automationServiceLayer),
    Layer.provideMerge(textGenerationLayer),
    Layer.provideMerge(GitCoreLive),
    Layer.provideMerge(runtimeServicesLayer),
    Layer.provideMerge(serverSettingsLayer),
    Layer.provideMerge(providerHealthLayer),
  );
  const providerCommandReactorLayer = ProviderCommandReactorLive.pipe(
    Layer.provideMerge(runtimeServicesLayer),
    Layer.provideMerge(providerHealthLayer),
    Layer.provideMerge(OrchestrationEventDeliveryRepositoryLive),
    Layer.provideMerge(hubOutputReactorLayer),
    Layer.provideMerge(GitCoreLive),
    Layer.provideMerge(textGenerationLayer),
    Layer.provideMerge(serverSettingsLayer),
    Layer.provideMerge(AgentGatewayOperationRepositoryLive),
    Layer.provideMerge(mossPayLayer),
    Layer.provideMerge(mossManagedTurnPreflightLayer),
    Layer.provideMerge(projectAgentServiceLayer),
    // Persistence-level only: the reactor must recognize coordinator threads to
    // pre-approve Moss group tools — the same first lookup the project agent
    // service's principal resolver performs, without going through the service.
    Layer.provideMerge(ProjectAgentRepositoryLive),
  );
  const checkpointReactorLayer = CheckpointReactorLive.pipe(
    Layer.provideMerge(runtimeServicesLayer),
  );
  const sidechatExpiryReactorLayer = SidechatExpiryReactorLive.pipe(
    Layer.provideMerge(runtimeServicesLayer),
  );
  const threadSnoozeReactorLayer = ThreadSnoozeReactorLive.pipe(
    Layer.provideMerge(OrchestrationLayerLive),
  );
  const profileStatsArchiveLayer = ProfileStatsArchiveLive.pipe(
    Layer.provideMerge(checkpointStoreLayer),
  );
  const orchestrationReactorLayer = OrchestrationReactorLive.pipe(
    Layer.provideMerge(runtimeIngestionLayer),
    Layer.provideMerge(providerCommandReactorLayer),
    Layer.provideMerge(checkpointReactorLayer),
    Layer.provideMerge(hubOutputReactorLayer),
    Layer.provideMerge(threadGitMetadataReactorLayer),
    Layer.provideMerge(sidechatExpiryReactorLayer),
  );
  const threadDeletionReactorLayer = provideThreadDeletionReactorDeviceService(
    ThreadDeletionReactorLive.pipe(
      Layer.provideMerge(profileStatsArchiveLayer),
      Layer.provideMerge(OrchestrationLayerLive),
      Layer.provideMerge(TerminalLayerLive),
      Layer.provideMerge(GitCoreLive),
    ),
    DeviceServiceLive,
  );
  // Shares the single memoized TerminalManager with the top-level TerminalLayerLive.
  const devServerManagerLayer = DevServerManagerLive.pipe(Layer.provide(TerminalLayerLive));
  const sessionCredentialLayer = SessionCredentialServiceLive.pipe(
    Layer.provide(ServerSecretStoreLive),
  );
  const authControlPlaneLayer = AuthControlPlaneLive.pipe(
    Layer.provide(BootstrapCredentialServiceLive),
    Layer.provide(sessionCredentialLayer),
  );
  const serverAuthLayer = ServerAuthLive.pipe(
    Layer.provide(ServerAuthPolicyLive),
    Layer.provide(BootstrapCredentialServiceLive),
    Layer.provide(sessionCredentialLayer),
    Layer.provide(authControlPlaneLayer),
  );
  const authServicesLayer = Layer.mergeAll(
    ServerAuthPolicyLive,
    ServerSecretStoreLive,
    BootstrapCredentialServiceLive,
    sessionCredentialLayer,
    authControlPlaneLayer,
    serverAuthLayer,
  );
  // Account sign-in for the owner's phone; it issues and revokes those phones' sessions.
  const mossAccountPhoneAccessLayer = MossAccountPhoneAccessLive.pipe(
    Layer.provide(mossPhoneAccountLayer),
    Layer.provide(mossCloudAccountLayer),
    Layer.provide(serverAuthLayer),
    Layer.provide(ServerSecretStoreLive),
  );
  const todoServiceLayer = TodoServiceLive.pipe(Layer.provideMerge(TodoRepositoryLive));
  // One instance for the gateway tool that asks and the secretRequest.answer RPC that answers.
  const secretRequestsLayer = SecretRequestsLive.pipe(Layer.provide(runtimeServicesLayer));
  // One store for the moss_report_friction tool and the agentFeedback.* RPCs Settings reads.
  const agentFeedbackLayer = AgentFeedbackLive.pipe(Layer.provide(runtimeServicesLayer));
  const libraryServiceLayer = LibraryServiceLive.pipe(Layer.provideMerge(LibraryRepositoryLive));
  // Connectors publish their proxies into the same credential registry the
  // provider adapters read, so new sessions pick them up.
  const mcpConnectorsLayer = McpConnectorsLive.pipe(
    Layer.provideMerge(ServerSecretStoreLive),
    Layer.provideMerge(agentGatewayCredentialsLayer),
    // Mainland China presets are gated on a signed-in phone account; Moss Apps uses the
    // account the account menu shows as current, so it reads all three account services.
    Layer.provide(mossPhoneAccountLayer),
    Layer.provide(mossCloudAccountLayer),
    Layer.provide(mossEnterpriseKeyLayer),
  );
  // Typed items save through the realtime-wrapped PagesService, so open viewers see them.
  // 数据看板 live queries use the same connector proxy as 应用页.
  const pagesServiceLayer = PageTypesServiceLive.pipe(
    Layer.provideMerge(PagesRealtimeLive),
    Layer.provide(mcpConnectorsLayer),
    // Large 数据看板 files are kept in the 资料库.
    Layer.provide(libraryServiceLayer),
  );
  const pageDraftsServiceLayer = PageDraftsServiceLive.pipe(Layer.provideMerge(pagesServiceLayer));
  const realtimeVoiceLayer = RealtimeVoiceServiceLive.pipe(
    Layer.provide(mossCloudAccountLayer),
    Layer.provide(mossPhoneAccountLayer),
    Layer.provide(mossEnterpriseKeyLayer),
    Layer.provide(OrchestrationLayerLive),
    Layer.provide(ServerRuntimeStartupLive),
  );
  const automationSchedulerLayer = AutomationSchedulerLive.pipe(
    Layer.provideMerge(automationServiceLayer),
    Layer.provideMerge(AutomationRepositoryLive),
  );
  const automationRunReactorLayer = AutomationRunReactorLive.pipe(
    Layer.provideMerge(automationServiceLayer),
  );
  const mossbotRoomsLayer = MossbotRoomsLive.pipe(
    Layer.provideMerge(projectAgentServiceLayer),
    Layer.provideMerge(runtimeServicesLayer),
  );
  const projectAgentReactorLayer = ProjectAgentReactorLive.pipe(
    Layer.provideMerge(projectAgentServiceLayer),
    Layer.provideMerge(runtimeServicesLayer),
  );
  const externalMcpServiceLayer = ExternalMcpServiceLive.pipe(
    Layer.provideMerge(ExternalMcpRepositoryLive),
    Layer.provideMerge(runtimeServicesLayer),
  );
  const externalMcpGatewayLayer = ExternalMcpGatewayLive.pipe(
    Layer.provideMerge(externalMcpServiceLayer),
    Layer.provideMerge(ExternalMcpRepositoryLive),
    Layer.provideMerge(runtimeServicesLayer),
    Layer.provideMerge(GitCoreLive),
    Layer.provideMerge(ProjectionTurnRepositoryLive),
    Layer.provideMerge(AgentGatewayOperationRepositoryLive),
    Layer.provideMerge(serverSettingsLayer),
    Layer.provideMerge(providerHealthLayer),
  );
  const pageAppsServiceLayer = PageAppsServiceLive.pipe(
    Layer.provide(mossEnterpriseKeyLayer),
    Layer.provide(mossPhoneAccountLayer),
    Layer.provide(mossCloudAccountLayer),
    // 应用页 `mcp` calls the owner's connectors and Moss 应用 through the same proxy.
    Layer.provide(mcpConnectorsLayer),
    Layer.provide(projectAgentServiceLayer),
    Layer.provide(mossbotRoomsLayer),
    Layer.provide(realtimeVoiceLayer),
  );
  const agentGatewayLayer = AgentGatewayLive.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        // All three sign-in lanes: without any one of them the gateway offers
        // agents no Canvas or media tools at all.
        mossPhoneAccountLayer,
        mossCloudAccountLayer,
        mossEnterpriseKeyLayer,
        ProjectionThreadMessageRepositoryLive,
        OrchestrationCommandReceiptRepositoryLive,
        // The same instance the todo.* RPCs use, so a to-do an agent adds reaches open windows.
        todoServiceLayer,
        pagesServiceLayer,
        pageDraftsServiceLayer,
        pageAppsServiceLayer,
        secretRequestsLayer,
        agentFeedbackLayer,
        mossbotRoomsLayer,
        mcpConnectorsLayer,
      ),
    ),
    Layer.provideMerge(QueuedTurnPromotionRepositoryLive),
    Layer.provideMerge(HubWorkRepositoryLive),
    Layer.provideMerge(ProjectAgentRepositoryLive),
    Layer.provideMerge(ManagedAttachmentRepositoryLive),
    Layer.provideMerge(agentGatewayCredentialsLayer),
    Layer.provideMerge(automationServiceLayer),
    Layer.provideMerge(projectAgentServiceLayer),
    Layer.provideMerge(runtimeServicesLayer),
    Layer.provideMerge(GitLayerLive),
    Layer.provideMerge(ProjectionTurnRepositoryLive),
    Layer.provideMerge(AgentGatewayOperationRepositoryLive),
    Layer.provideMerge(OrchestrationEventDeliveryRepositoryLive),
    Layer.provideMerge(ProviderRuntimeEventRepositoryLive),
    Layer.provideMerge(ThreadDiagnosticsQueryLive),
    Layer.provideMerge(serverSettingsLayer),
    Layer.provideMerge(providerHealthLayer),
    Layer.provideMerge(
      Layer.mergeAll(
        realtimeVoiceLayer,
        BrowserAutomationHostLive,
        HtmlRenderLive,
        // The same instance the browser host routes to, so viewers see the agent's tabs.
        ServerBrowserServiceLive,
      ),
    ),
    // The gateway exposes device_* tools only where a backend can exist, but it
    // resolves the service on every platform to make that decision.
    Layer.provideMerge(DeviceServiceLive),
    Layer.provideMerge(ComputerServiceLive),
  );
  // The inbox owns the repository inventory, GitHub read queue, and snapshots; the pull request
  // service shares them so detail reads and mutations stay consistent with the list.
  const githubInboxServiceLayer = GitHubInboxServiceLive.pipe(
    Layer.provideMerge(GitLayerLive),
    Layer.provideMerge(ProjectPullRequestPinsLive),
    Layer.provideMerge(OrchestrationLayerLive),
    Layer.provideMerge(ServerSettingsLive),
  );
  // Issue sources beside GitHub (Linear, Jira), read through the person's connectors.
  const issueSourcesLayer = IssueSourcesLive.pipe(Layer.provide(mcpConnectorsLayer));
  const pullRequestServiceLayer = PullRequestServiceLive.pipe(
    Layer.provideMerge(githubInboxServiceLayer),
  );
  const pullRequestAutoFixLayer = PullRequestAutoFixServiceLive.pipe(
    Layer.provideMerge(PullRequestAutoFixRepositoryLive),
    Layer.provideMerge(GitLayerLive),
    Layer.provideMerge(runtimeServicesLayer),
  );
  const composerPredictionLayer = ComposerPredictionServiceLive.pipe(
    Layer.provideMerge(runtimeServicesLayer),
    Layer.provideMerge(textGenerationLayer),
    Layer.provideMerge(serverSettingsLayer),
  );
  const keepAwakeLayer = KeepAwakeLive.pipe(
    Layer.provideMerge(runtimeServicesLayer),
    Layer.provideMerge(ServerSettingsLive),
  );
  // Share with guest: owner RPCs and the per-share relay connections share one instance, so a
  // guest's proposal reaches open windows and a closed link drops its socket.
  const guestShareLayer = GuestShareServiceLive.pipe(
    Layer.provideMerge(GuestShareRepositoryLive),
    Layer.provide(ShareRelayTransportLive),
    Layer.provide(mossPhoneAccountLayer),
    Layer.provide(mossCloudAccountLayer),
    Layer.provide(ServerSecretStoreLive),
    Layer.provide(ServerRuntimeStartupLive),
    Layer.provide(runtimeServicesLayer),
  );

  // 资料空间 links and sites reach guests through one relay share (pages/sharing).
  const pageSharingLayer = PageSharingServiceLive.pipe(
    Layer.provide(pageAppsServiceLayer),
    Layer.provide(pagesServiceLayer),
    Layer.provide(libraryServiceLayer),
    Layer.provide(ShareRelayTransportLive),
    Layer.provide(mossPhoneAccountLayer),
    Layer.provide(mossCloudAccountLayer),
    Layer.provide(ServerSecretStoreLive),
  );

  return Layer.mergeAll(
    guestShareLayer,
    pageSharingLayer,
    PageAccountRecoveryRpcLive.pipe(
      Layer.provide(mossPhoneAccountLayer),
      Layer.provide(mossCloudAccountLayer),
      Layer.provide(ServerSecretStoreLive),
      Layer.provideMerge(AccountRecoveryRuntimeLive),
    ),
    AccountPageRecoveryLive.pipe(
      Layer.provideMerge(pagesServiceLayer),
      Layer.provideMerge(AccountRecoveryRuntimeLive),
    ),
    AccountRecoveryPublicationLive.pipe(Layer.provideMerge(AccountRecoveryRuntimeLive)),
    AccountRecoveryAuthorityRuntimeLive.pipe(
      Layer.provideMerge(AccountRecoveryRuntimeLive),
      Layer.provide(
        Layer.succeed(
          AccountRecoveryAuthorityConfig,
          options.accountRecoveryAuthorityProvision ?? null,
        ),
      ),
    ),
    AccountRecoveryRuntimeLive,
    PageSpaceSyncLive.pipe(
      Layer.provide(mossPhoneAccountLayer),
      Layer.provide(mossCloudAccountLayer),
      Layer.provide(ServerSecretStoreLive),
      Layer.provide(ServerEnvironmentLive),
    ),
    PageAppPublicationOwnerLive.pipe(
      Layer.provide(pageSharingLayer),
      Layer.provide(pageAppsServiceLayer),
    ),
    // One server-owned factory is shared by the provider runtime and WS RPC.
    // Its absence is deliberately read-only; neither consumer creates a
    // workspace fallback or a second ownership store.
    MossProjectionAuthorityFactoryLive,
    agentGatewayCredentialsLayer,
    agentGatewayLayer,
    BrowserAutomationHostLive,
    automationServiceLayer,
    automationSchedulerLayer,
    automationRunReactorLayer,
    todoServiceLayer,
    secretRequestsLayer,
    agentFeedbackLayer,
    libraryServiceLayer,
    pagesServiceLayer,
    pageDraftsServiceLayer,
    pageAppsServiceLayer,
    ProjectAgentRepositoryLive,
    projectAgentServiceLayer,
    projectAgentReactorLayer,
    mossbotRoomsLayer,
    managedAttachmentCleanupLayer,
    AutomationRepositoryLive,
    AgentGatewayOperationRepositoryLive,
    ExternalMcpRepositoryLive,
    externalMcpServiceLayer,
    externalMcpGatewayLayer,
    mcpConnectorsLayer,
    providerHealthLayer,
    ProjectPullRequestPinsLive,
    pullRequestServiceLayer,
    issueSourcesLayer,
    pullRequestAutoFixLayer,
    composerPredictionLayer,
    orchestrationReactorLayer,
    providerCommandReactorLayer,
    sidechatExpiryReactorLayer,
    threadSnoozeReactorLayer,
    threadGitMetadataReactorLayer,
    threadDeletionReactorLayer,
    devServerManagerLayer,
    DeviceServiceLive,
    ComputerServiceLive,
    GitLayerLive,
    textGenerationLayer,
    TerminalLayerLive,
    KeybindingsLive,
    keepAwakeLayer,
    ErrorReportsPreferenceLive.pipe(Layer.provide(ServerSettingsLive)),
    ServerEnvironmentLive,
    ProfileStatsQueryLive,
    RecapStatsQueryLive,
    UsageAnalyticsQueryLive,
    mossEnterpriseKeyLayer,
    mossPhoneAccountLayer,
    mossCloudAccountLayer,
    mossAccountPhoneAccessLayer,
    mossPayLayer,
    mossDeveloperKeyLayer,
    realtimeVoiceLayer,
    ThreadSearchQueryLive,
    authServicesLayer,
    ServerLifecycleEventsLive,
    ServerEventLoopMonitorLive,
    ServerRuntimeStartupLive,
    WorkspaceLayerLive,
    ProjectFaviconResolverLive,
  ).pipe(Layer.provideMerge(serverSettingsLayer), Layer.provideMerge(NodeServices.layer));
}

/**
 * Compose the two top-level server graphs around one credential layer. Provider
 * adapters issue tokens from this registry and the HTTP gateway verifies those
 * same tokens, so constructing them independently would break scoped MCP.
 */
export function makeServerApplicationLayers(
  options: {
    readonly additionalRuntimeServicesLayer?: Layer.Layer<any, never, never>;
    readonly accountRecoveryAuthorityProvision?: AccountRecoveryAuthorityProvision;
  } = {},
) {
  const agentGatewayCredentialsLayer = AgentGatewayCredentialsWithSecretsLive;
  let liveMossPay: MossPayServiceShape | undefined;
  const runtimeServicesLayer = makeServerRuntimeServicesLayer({
    agentGatewayCredentialsLayer,
    onMossPayReady: (service) => {
      liveMossPay = service;
    },
    ...(options.additionalRuntimeServicesLayer === undefined
      ? {}
      : { additionalRuntimeServicesLayer: options.additionalRuntimeServicesLayer }),
    ...(options.accountRecoveryAuthorityProvision === undefined
      ? {}
      : { accountRecoveryAuthorityProvision: options.accountRecoveryAuthorityProvision }),
  });
  // Provider start/discovery gates must observe the same settings instance as
  // the RPC layer. Reusing this layer in the final graph lets Effect memoize a
  // single ServerSettings service instead of capturing private defaults.
  const providerLayer = makeServerProviderLayer({
    agentGatewayCredentialsLayer,
    getLiveMossPay: () => liveMossPay,
  }).pipe(Layer.provideMerge(ServerSettingsLive));
  return {
    runtimeServicesLayer,
    providerLayer,
  } as const;
}
