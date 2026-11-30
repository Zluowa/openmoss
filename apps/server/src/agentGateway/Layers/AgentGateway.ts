import { MossbotRooms } from "../../mossbotRooms/service";
import { makeMossbotRoomTools } from "../../mossbotRooms/tools";
import { ProjectionThreadMessageRepository } from "../../persistence/Services/ProjectionThreadMessages.ts";
/**
 * AgentGatewayLive - Moss app-control MCP tool surface.
 *
 * Implements the `moss_*` tools served over `POST /mcp` (streamable HTTP,
 * stateless JSON responses). Every provider session gets this endpoint plus a
 * thread-bound bearer token injected at session start, so any agent running in
 * a Moss thread can list/read/create/steer threads and manage heartbeat
 * automations - the same host-tool pattern the Codex desktop app uses.
 *
 * All tools delegate to existing services (OrchestrationEngine dispatch,
 * ProjectionSnapshotQuery reads, AutomationService, GitCore); no orchestration
 * state lives here.
 *
 * @module agentGateway/Layers/AgentGateway
 */
import { computerSpaceDesignationForMessages } from "../../computer/computerSpaceDesignation.ts";
import { randomUUID } from "node:crypto";

import {
  COMPUTER_SETUP_REQUIRED_ACTIVITY_KIND,
  COMPUTER_CONTROL_DENIED_ACTIVITY_KIND,
  CommandId,
  INLINE_VISUAL_ACTIVITY_KIND,
  EventId,
  MOSS_GATEWAY_MAX_THREADS_PER_OPERATION,
  MessageId,
  ProjectId,
  THREAD_GOAL_MAX_CHARS,
  ThreadId,
  TurnId,
  type ComputerBuildSignature,
  type ComputerPermission,
  type ComputerServerSettings,
  type ComputerSetupRequiredPayload,
  type ModelSelection,
  type OrchestrationCommand,
  type OrchestrationThreadShell,
  type ProviderApprovalDecision,
  type ProviderKind,
  type RuntimeMode,
  type ServerProviderStatus,
  type TurnDispatchMode,
} from "@moss/contracts";
import { runtimeModeEscalatesPrivilege } from "@moss/shared/runtimeMode";
import { pullRequestLinkKey, visiblePullRequestLinks } from "@moss/shared/threadPullRequestLinks";
import { deriveProviderInstances, isProviderKind } from "@moss/shared/providerInstances";
import { Effect, Layer, Option, Stream } from "effect";

import { GitCore } from "../../git/Services/GitCore.ts";
import { GitManager } from "../../git/Services/GitManager.ts";
import { ServerConfig } from "../../config.ts";
import { OrchestrationEngineService } from "../../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { AutomationService } from "../../automation/Services/AutomationService.ts";
import { buildAutomationProposalActivity } from "../../automation/proposalActivity.ts";
import { ProjectAgentService } from "../../projectAgent/Services/ProjectAgentService.ts";
import { ProjectionTurnRepository } from "../../persistence/Services/ProjectionTurns.ts";
import { OrchestrationEventStore } from "../../persistence/Services/OrchestrationEventStore.ts";
import { OrchestrationEventDeliveryRepository } from "../../persistence/Services/OrchestrationEventDeliveries.ts";
import { ProviderRuntimeEventRepository } from "../../persistence/Services/ProviderRuntimeEvents.ts";
import { ThreadDiagnosticsQuery } from "../../diagnostics/Services/ThreadDiagnosticsQuery.ts";
import { AgentGateway, type AgentGatewayShape } from "../Services/AgentGateway.ts";
import { AgentGatewayCredentials } from "../Services/AgentGatewayCredentials.ts";
import { AgentGatewayOperationRepository } from "../Services/AgentGatewayOperationRepository.ts";
import { ProviderDiscoveryService } from "../../provider/Services/ProviderDiscoveryService.ts";
import { ProviderHealth } from "../../provider/Services/ProviderHealth.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { gateToolsByMossApp } from "../mossAppGate.ts";
import {
  AGENT_GATEWAY_TARGET_OPTIONS_DESCRIPTION,
  resolveAgentGatewayTarget,
  type AgentGatewayProviderAvailability,
  type AgentGatewayProviderInstanceAvailability,
} from "../targetResolver.ts";
import { mcpToolResultError, mcpToolResultJson } from "../protocol.ts";
import { gatewayIsoNow as isoNow, stableGatewayDigest } from "../creationUtils.ts";
import {
  MODEL_SELECTION_INPUT_SCHEMA,
  PROVIDER_KINDS,
  ToolInputError,
  buildModelSelection,
  decodeCreateThreadsInput,
  errorText,
  parseProviderKind,
  readBooleanArg,
  readRecordArg,
  readStringArg,
} from "../toolInput.ts";
import { WRITE_TOOL_ANNOTATIONS, type ToolContext, type ToolEntry } from "../toolRuntime.ts";
import {
  makeReadWidgetContextTool,
  registerGatewayWithMcpApps,
} from "../../mcpApps/gatewayTools.ts";
import { McpAppService } from "../../mcpApps/Services/McpAppService.ts";
import { MOSS_MCP_SERVER_NAME } from "../mcpInjection.ts";
import { makeAgentGatewayMcpTransport } from "../mcpTransport.ts";
import { deliverGatewayCompletions } from "../completionDelivery.ts";
import { recoverInterruptedAgentGatewayOperations } from "../startupRecovery.ts";
import { makeCreateThreadsHandler } from "../creationCoordinator.ts";
import { makeHubWorkGateway } from "../hubWorkGateway";
import { OrchestrationCommandReceiptRepository } from "../../persistence/Services/OrchestrationCommandReceipts";
import { QueuedTurnPromotionRepository } from "../../persistence/Services/QueuedTurnPromotions";
import { HubWorkRepository } from "../../persistence/Services/HubWorkRepository";
import { ProjectAgentRepository } from "../../persistence/Services/ProjectAgentRepository";
import { ManagedAttachmentRepository } from "../../persistence/Services/ManagedAttachments";
import { resolveHubWorkSource, renderHubWorkPrompt } from "../hubWorkSource";
import { cloneDelegatedAttachments } from "../delegatedAttachments";
import { LOCAL_LOOPBACK_ATTACHMENT_PRINCIPAL } from "../../managedAttachmentPrincipal";

import { makeAgentGatewayAutomationTools } from "../automationTools.ts";
import { makeAgentGatewayBrowserTools, type WebMcpCallApprovalRequest } from "../browserTools.ts";
import { webMcpApprovalDisplay } from "../webMcpApprovalDisplay.ts";
import { makeAgentGatewayComputerBrowserTools } from "../computerBrowserTools.ts";
import { computerApprovalDisplayArgs } from "../computerApprovalDisplay.ts";
import { makeAgentGatewayDeviceTools } from "../deviceTools.ts";
import { makeAgentGatewayHtmlRenderTools } from "../htmlRenderTools.ts";
import { makeAgentGatewayMediaTools } from "../mediaTools.ts";
import { conversationImageActivityCommands } from "../mediaImageActivities.ts";
import { resolveMossCanvasWorkspace } from "../../mossCanvasWorkspace.ts";
import { readMossCanvasSummary } from "../../mossCanvasSummary.ts";
import { mutateMossCanvas, type MossCanvasMutateResult } from "../../mossCanvasMutate.ts";
import {
  CANVAS_OPS_DONE_KIND,
  CANVAS_OPS_REQUESTED_KIND,
  requestCanvasOpen,
  requestCanvasEditorOps,
} from "../canvasEditorOps.ts";
import { MossMediaJobsError } from "../../mossMediaJobsService.ts";
import {
  installedMossMediaModels,
  mossMediaJobsServiceFor,
  resolveMossMediaCredential,
} from "../../mossMediaAuthority.ts";
import { accountLane } from "../../account/accountLane.ts";
import { MossPhoneAccountService } from "../../account/Services/MossPhoneAccountService.ts";
import { MossEnterpriseKeyAccount } from "../../account/Services/MossEnterpriseKeyAccount.ts";
import { MossCloudAccountService } from "../../account/Services/MossCloudAccountService.ts";
import { makeAgentGatewayInlineVisualTools } from "../inlineVisualTools.ts";
import { INLINE_VISUALS_BETA_FEATURE } from "@moss/shared/betaFeatures";
import { MOSS_DEVS_REPORTS_ENABLED } from "@moss/shared/devsReport";
import { makeAgentGatewayOpenUIReferenceTool } from "../openUIReferenceTool.ts";
import { makeAgentGatewayPlacePhotoTool } from "../placePhotoTools.ts";
import { makeAgentGatewayVisualGuideTool } from "../visualGuideTool.ts";
import { makeAgentGatewayWrapUpTool } from "../wrapUpTool.ts";
import { themeImagesDir } from "../../themeImages.ts";
import { makeAgentGatewayThemeTools } from "../themeTools.ts";
import { DeviceService } from "../../device/Services/DeviceService.ts";
import { HtmlRender } from "../../htmlRender/HtmlRender.ts";
import {
  COMPUTER_CONTROL_CAPABILITY,
  makeAgentGatewayComputerTools,
  type AgentGatewayComputerToolsOptions,
} from "../computerTools.ts";
import {
  alwaysAllowedAppSkipsComputerPrompt,
  isMossComputerToolFamilyName,
} from "../computerToolPermission.ts";
import { ComputerService } from "../../computer/Services/ComputerService.ts";
import { computerApprovalGate } from "../../computer/ComputerApprovalGate.ts";
import { makeComputerForegroundConsent } from "../computerForegroundConsent.ts";
import { BrowserAutomationHost } from "../../browserAutomation/Services/BrowserAutomationHost.ts";
import { makeBrowserAutomationHost } from "../../browserAutomation/Layers/BrowserAutomationHost.ts";
import { makeProjectAgentTools } from "../projectAgentTools.ts";
import { makePageTools } from "../pageTools";
import { makePageTypeTools } from "../pageTypeTools";
import { PageTypesService } from "../../pages/types/PageTypesService";
import { makePageAppTools } from "../pageAppTools";
import { PageAppsService } from "../../pages/apps/PageAppsService";
import { PagesService } from "../../pages/Services/PagesService";
import { PageDraftsService } from "../../pages/drafts/Services/PageDraftsService";
import { PageRealtimeService } from "../../pages/realtime/PageRealtimeService";
import { makePageDraftTools } from "../pageDraftTools";
import { makePageVisualizeTool } from "../pageVisualizeTool";
import { makeSlidesTools } from "../slidesTools";
import { makeDesignTools } from "../designTools";
import { isServerGroupsEnabled } from "../../projectAgent/groupsBetaGate.ts";
import { isServerBetaFeatureEnabled } from "../../betaFeatureGate.ts";
import { makeThreadReadTools } from "../threadReadTools.ts";
import {
  projectAgentGatewayProviderInstance,
  managedProviderModelPolicy,
  type AgentGatewayProviderInstances,
} from "../targetResolver.ts";
import { makeThreadDiagnosticTools } from "../threadDiagnosticTools.ts";
import { makeAgentGatewayKanbanTools } from "../kanbanTools.ts";
import { makeAgentGatewayTodoTools } from "../todoTools.ts";
import { makeAgentGatewaySecretRequestTools } from "../secretRequestTools.ts";
import { makeAgentGatewayAgentFeedbackTool } from "../agentFeedbackTool.ts";
import { makeAgentGatewayDevsReportDraftTool } from "../devsReportDraftTool.ts";
import { makeAgentGatewayPluginSuggestionTools } from "../pluginSuggestionTools.ts";
import { McpConnectors } from "../../mcpConnectors/Services/McpConnectors.ts";
import { AgentFeedback } from "../../agentFeedback/Services/AgentFeedback.ts";
import { SecretRequests } from "../../secretRequests/Services/SecretRequests.ts";
import { TodoService } from "../../todo/Services/TodoService.ts";
import { pruneProjectedArchivedManagedWorktrees } from "../../managedWorktrees.ts";
import { resolveThreadWorkspaceCwd } from "../../checkpointing/Utils.ts";
import { resolveThreadExecutionWorkspace } from "../../threadExecutionWorkspace.ts";

const providerInstanceAvailability = (
  instance: ReturnType<typeof deriveProviderInstances>[number],
  status: ServerProviderStatus | undefined,
): AgentGatewayProviderInstanceAvailability => {
  const result = {
    instanceId: instance.instanceId,
    displayName: instance.displayName,
    isDefault: instance.isDefault,
    enabled: instance.enabled,
    ...(managedProviderModelPolicy(instance.config)
      ? { modelPolicy: managedProviderModelPolicy(instance.config) }
      : {}),
  };
  return status === undefined
    ? result
    : {
        ...result,
        available: status.available,
        authStatus: status.authStatus,
      };
};

// Providers already receive the versioned host policy exactly once in their
// private prompt. MCP clients prepend initialize.instructions to every exposed
// tool definition, so repeating the full policy here adds tens of thousands of
// context characters per round without adding authority or safety.
const AGENT_GATEWAY_INSTRUCTIONS =
  "Moss tools are thread-scoped. Use browser_* only for Moss's shared in-app browser runtime; follow the provider-delivered <moss_host_context> for full policy.";

function readThreadGoalArg(args: Record<string, unknown>): string {
  if (!("goal" in args)) {
    throw new ToolInputError(`Missing required argument "goal".`);
  }
  const value = args.goal;
  if (value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new ToolInputError(`Argument "goal" must be a string or null.`);
  }
  const goal = value.trim();
  if (goal.length > THREAD_GOAL_MAX_CHARS) {
    throw new ToolInputError(
      `Argument "goal" must be at most ${THREAD_GOAL_MAX_CHARS} characters.`,
    );
  }
  return goal;
}

export const makeAgentGateway = Effect.gen(function* () {
  const credentials = yield* AgentGatewayCredentials;
  const snapshotQuery = yield* ProjectionSnapshotQuery;
  const roomRuntime = Option.getOrNull(yield* Effect.serviceOption(MossbotRooms));
  const orchestrationEngine = yield* OrchestrationEngineService;
  const automationService = yield* AutomationService;
  const projectAgentService = yield* ProjectAgentService;
  const todoService = yield* TodoService;
  const pagesService = Option.getOrUndefined(yield* Effect.serviceOption(PagesService));
  const pageTypesService = Option.getOrUndefined(yield* Effect.serviceOption(PageTypesService));
  const pageDraftsService = Option.getOrUndefined(yield* Effect.serviceOption(PageDraftsService));
  const pageRealtimeService = Option.getOrUndefined(
    yield* Effect.serviceOption(PageRealtimeService),
  );
  const pageAppsService = Option.getOrUndefined(yield* Effect.serviceOption(PageAppsService));
  // Interactive connectors: widget context for the model, and `moss` widgets' own calls.
  const mcpApps = Option.getOrUndefined(yield* Effect.serviceOption(McpAppService));
  const mcpConnectors = Option.getOrUndefined(yield* Effect.serviceOption(McpConnectors));
  // Optional like pages: a host without the secret store offers no moss_request_secret.
  const secretRequests = Option.getOrUndefined(yield* Effect.serviceOption(SecretRequests));
  // Optional like secret requests: a host without the feedback store offers no moss_report_friction.
  const agentFeedback = Option.getOrUndefined(yield* Effect.serviceOption(AgentFeedback));
  const git = yield* GitCore;
  const gitManager = yield* GitManager;
  const providerDiscovery = yield* ProviderDiscoveryService;
  const providerHealth = yield* ProviderHealth;
  const serverSettings = yield* ServerSettingsService;
  const operationRepository = yield* AgentGatewayOperationRepository;
  const projectionTurns = yield* ProjectionTurnRepository;
  const eventStore = yield* OrchestrationEventStore;
  const eventDeliveries = yield* OrchestrationEventDeliveryRepository;
  const providerRuntimeEvents = yield* ProviderRuntimeEventRepository;
  const diagnostics = yield* ThreadDiagnosticsQuery;
  const serverConfig = yield* ServerConfig;
  const browserAutomationHost = Option.getOrElse(
    yield* Effect.serviceOption(BrowserAutomationHost),
    () => makeBrowserAutomationHost({}),
  );
  // Optional and platform-gated: off macOS (and in tests that do not provide
  // it) the agent never sees the device_* tools at all, rather than being
  // offered eleven tools that can only report an unsupported platform.
  const deviceService = Option.getOrUndefined(yield* Effect.serviceOption(DeviceService));
  // Optional like the device tools: hosts that do not provide it offer no html_render.
  const htmlRender = Option.getOrUndefined(yield* Effect.serviceOption(HtmlRender));
  const computerService = Option.getOrUndefined(yield* Effect.serviceOption(ComputerService));
  const mediaPhoneAccount = Option.getOrUndefined(
    yield* Effect.serviceOption(MossPhoneAccountService),
  );
  const mediaCloudAccount = Option.getOrUndefined(
    yield* Effect.serviceOption(MossCloudAccountService),
  );
  const mediaEnterpriseKey = Option.getOrUndefined(
    yield* Effect.serviceOption(MossEnterpriseKeyAccount),
  );
  const mediaService = mossMediaJobsServiceFor(serverConfig.stateDir);
  mediaService.setCanvasWorkspaceResolver((threadId) =>
    Effect.runPromise(
      resolveMossCanvasWorkspace(threadId).pipe(
        Effect.provideService(ProjectionSnapshotQuery, snapshotQuery),
        Effect.provideService(ServerConfig, serverConfig),
      ),
    ),
  );
  mediaService.setConversationImageObserver((observation) =>
    Effect.runPromise(
      Effect.gen(function* () {
        for (const command of conversationImageActivityCommands(observation))
          yield* orchestrationEngine.dispatch(command);
      }),
    ),
  );
  const mediaTools =
    mediaPhoneAccount && mediaCloudAccount && mediaEnterpriseKey
      ? makeAgentGatewayMediaTools({
          service: mediaService,
          resolveWorkspaceRoot: (context) => resolveWorkspaceRoot(context),
          focusCanvasJob: (jobId, threadId, credential, authorize) =>
            Effect.gen(function* () {
              const workspace = yield* resolveMossCanvasWorkspace(threadId).pipe(
                Effect.provideService(ProjectionSnapshotQuery, snapshotQuery),
                Effect.provideService(ServerConfig, serverConfig),
              );
              yield* Effect.tryPromise({
                try: () => mediaService.importCanvasJob(jobId, credential, workspace, authorize),
                catch: (cause) => cause,
              });
            }),
          openCanvas: (request, context) =>
            Effect.gen(function* () {
              yield* context.assertCallerTurnActive();
              yield* resolveMossCanvasWorkspace(request.threadId).pipe(
                Effect.provideService(ProjectionSnapshotQuery, snapshotQuery),
                Effect.provideService(ServerConfig, serverConfig),
              );
              yield* context.assertCallerTurnActive();
              const id = `agent:${randomUUID()}:canvas-open`;
              const requestId = `canvas-open:${randomUUID()}`;
              return yield* requestCanvasOpen({
                events: orchestrationEngine.streamDomainEvents,
                threadId: request.threadId,
                requestId,
                dispatch: orchestrationEngine.dispatch({
                  type: "thread.activity.append",
                  commandId: CommandId.makeUnsafe(id),
                  threadId: ThreadId.makeUnsafe(request.threadId),
                  createdAt: isoNow(),
                  activity: {
                    id: EventId.makeUnsafe(id),
                    tone: "info",
                    kind: "canvas.open.requested",
                    summary: "Open conversation Canvas",
                    payload: { source: "moss-mcp-canvas", requestId, ...request },
                    turnId: context.callerTurnId ? TurnId.makeUnsafe(context.callerTurnId) : null,
                    createdAt: isoNow(),
                  },
                }),
              });
            }),
          resolveCredential: Effect.gen(function* () {
            const credential = yield* resolveMossMediaCredential;
            const installedModelIds = yield* installedMossMediaModels;
            return { ...credential, installedModelIds };
          }).pipe(
            Effect.provideService(MossPhoneAccountService, mediaPhoneAccount),
            Effect.provideService(MossCloudAccountService, mediaCloudAccount),
            Effect.provideService(MossEnterpriseKeyAccount, mediaEnterpriseKey),
            Effect.provideService(ProviderDiscoveryService, providerDiscovery),
          ),
          resolveCanvasCredential: resolveMossMediaCredential.pipe(
            Effect.provideService(MossPhoneAccountService, mediaPhoneAccount),
            Effect.provideService(MossCloudAccountService, mediaCloudAccount),
            Effect.provideService(MossEnterpriseKeyAccount, mediaEnterpriseKey),
          ),
          readCanvas: (request, credential, context) =>
            Effect.gen(function* () {
              const workspace = yield* resolveMossCanvasWorkspace(request.threadId).pipe(
                Effect.provideService(ProjectionSnapshotQuery, snapshotQuery),
                Effect.provideService(ServerConfig, serverConfig),
              );
              yield* context.assertCallerTurnActive();
              return yield* Effect.tryPromise({
                try: () =>
                  readMossCanvasSummary({
                    stateDirectory: serverConfig.stateDir,
                    identity: credential,
                    workspace,
                  }),
                catch: (error) => error,
              });
            }),
          mutateCanvas: (request, credential, context) =>
            Effect.gen(function* () {
              yield* context.assertCallerTurnActive();
              const workspace = yield* resolveMossCanvasWorkspace(request.threadId).pipe(
                Effect.provideService(ProjectionSnapshotQuery, snapshotQuery),
                Effect.provideService(ServerConfig, serverConfig),
              );
              yield* context.assertCallerTurnActive();
              const turnId = context.callerTurnId ? TurnId.makeUnsafe(context.callerTurnId) : null;
              const activity = (
                kind: string,
                summary: string,
                payload: Record<string, unknown>,
              ) => {
                const id = `agent:${randomUUID()}:${kind}`;
                return orchestrationEngine.dispatch({
                  type: "thread.activity.append",
                  commandId: CommandId.makeUnsafe(id),
                  threadId: ThreadId.makeUnsafe(request.threadId),
                  createdAt: isoNow(),
                  activity: {
                    id: EventId.makeUnsafe(id),
                    tone: "info",
                    kind,
                    summary,
                    payload: { source: "moss-mcp-canvas", threadId: request.threadId, ...payload },
                    turnId,
                    createdAt: isoNow(),
                  },
                });
              };
              // First the open editor in the window: the edit lands in the person's live board.
              const requestId = `canvas-ops:${randomUUID()}`;
              const reply = yield* requestCanvasEditorOps({
                events: orchestrationEngine.streamDomainEvents,
                threadId: request.threadId,
                requestId,
                dispatch: activity(CANVAS_OPS_REQUESTED_KIND, "Edit conversation Canvas", {
                  requestId,
                  ops: request.ops,
                  open: request.open,
                }),
              });
              yield* context.assertCallerTurnActive();
              if (reply.status === "applied")
                return {
                  revision: isoNow(),
                  created: reply.result.created,
                  deletedCount: reply.result.deletedCount,
                  shapeCounts: {},
                  shapes: reply.result.shapes as MossCanvasMutateResult["shapes"],
                  truncated: reply.result.truncated,
                  saved: reply.result.saved,
                } satisfies MossCanvasMutateResult;
              if (reply.status === "failed")
                return yield* Effect.fail(new MossMediaJobsError(reply.errorCode, 409));
              // No editor has the board (or no window is open): a revision-checked write. The
              // window holds any 画布 that opens meanwhile until it hears this write ended, so the
              // editor loads the edit rather than saving an older board over it.
              const result = yield* Effect.tryPromise({
                try: () =>
                  mutateMossCanvas({
                    stateDirectory: serverConfig.stateDir,
                    identity: credential,
                    workspace,
                    ops: request.ops,
                    ...(request.title ? { title: request.title } : {}),
                  }),
                catch: (error) => error,
              }).pipe(
                Effect.ensuring(
                  activity(CANVAS_OPS_DONE_KIND, "Canvas edit stored", { requestId }).pipe(
                    Effect.ignore,
                  ),
                ),
              );
              yield* context.assertCallerTurnActive();
              yield* activity("canvas.updated", "Update conversation Canvas", {
                revision: result.revision,
              });
              return result;
            }),
          enableCanvasMutate: true,
        })
      : [];
  const loadProviderInstances: Effect.Effect<AgentGatewayProviderInstances, unknown, never> =
    Effect.gen(function* () {
      const [settings, statuses] = yield* Effect.all([
        serverSettings.getSettings,
        providerHealth.getStatuses,
      ]);
      const statusByInstance = new Map(
        statuses.map((status) => [
          `${status.driver}\u0000${status.instanceId ?? status.provider}`,
          status,
        ]),
      );
      const resolvedInstances = deriveProviderInstances(settings);
      const instances = new Map<
        string,
        AgentGatewayProviderInstances extends ReadonlyMap<string, infer V> ? V : never
      >();
      for (const config of resolvedInstances) {
        const instanceId = config.instanceId;
        const provider = config.driver;
        const status = statusByInstance.get(`${provider}\u0000${instanceId}`);
        instances.set(instanceId, {
          ...projectAgentGatewayProviderInstance({
            instanceId,
            provider,
            enabled: config.enabled !== false,
            config:
              config.config && typeof config.config === "object" && !Array.isArray(config.config)
                ? (config.config as Record<string, unknown>)
                : {},
            ...(status ? { status } : {}),
            missingStatusMessage: `Provider instance "${instanceId}" has no health status yet.`,
          }),
          instances: resolvedInstances
            .filter((candidate) => candidate.driver === provider)
            .map((candidate) =>
              providerInstanceAvailability(
                candidate,
                statusByInstance.get(`${candidate.driver}\u0000${candidate.instanceId}`),
              ),
            ),
        });
      }
      return instances;
    });

  const loadProviderAvailabilities = Effect.gen(function* () {
    const [settings, statuses] = yield* Effect.all([
      serverSettings.getSettings,
      providerHealth.getStatuses,
    ]);
    const statusByInstance = new Map<string, ServerProviderStatus>();
    for (const status of statuses) {
      if (isProviderKind(status.driver)) {
        const instanceId = status.instanceId ?? status.provider;
        statusByInstance.set(`${status.driver}\u0000${instanceId}`, status);
      }
    }
    const instancesByProvider = new Map<ProviderKind, ReturnType<typeof deriveProviderInstances>>();
    for (const instance of deriveProviderInstances(settings)) {
      const instances = instancesByProvider.get(instance.driver) ?? [];
      instancesByProvider.set(instance.driver, [...instances, instance]);
    }
    return new Map<ProviderKind, AgentGatewayProviderAvailability>(
      PROVIDER_KINDS.map((provider) => {
        const status = statusByInstance.get(`${provider}\u0000${provider}`);
        const instances = instancesByProvider.get(provider) ?? [];
        return [
          provider,
          {
            enabled:
              (settings.providers as Record<string, { readonly enabled?: boolean }>)[provider]
                ?.enabled === true,
            instances: instances.map((instance) =>
              providerInstanceAvailability(
                instance,
                statusByInstance.get(`${instance.driver}\u0000${instance.instanceId}`),
              ),
            ),
            ...(status
              ? {
                  available: status.available,
                  authStatus: status.authStatus,
                  ...(status.message ? { message: status.message } : {}),
                }
              : {}),
          },
        ];
      }),
    );
  });

  yield* recoverInterruptedAgentGatewayOperations({
    operationRepository,
    snapshotQuery,
    orchestrationEngine,
    git,
  });

  yield* Effect.forkScoped(
    Effect.forever(
      deliverGatewayCompletions({
        repository: operationRepository.completions,
        snapshotQuery,
        projectionTurns,
        orchestrationEngine,
      }).pipe(
        Effect.catch((error) => Effect.logWarning("gateway completion scan failed", { error })),
        Effect.andThen(Effect.sleep(1000)),
      ),
    ),
  );

  // Settings › Computer use per-app choices reach the manager here, where the
  // agent tools that obey them are built: subscribed before the first read so
  // a change landing in between is not lost, and owned by the layer's scope.
  if (computerService !== undefined) {
    const manager = computerService.manager;
    const applyComputerAppPolicy = (settings: { readonly computer: ComputerServerSettings }) =>
      Effect.sync(() => manager.setAppPolicy(settings.computer));
    const settingsChanges = yield* serverSettings.subscribeChanges;
    yield* serverSettings.getSettings.pipe(
      Effect.flatMap(applyComputerAppPolicy),
      Effect.catch((error) =>
        Effect.logWarning("computer app choices could not be read", { error }),
      ),
    );
    yield* settingsChanges.pipe(Stream.runForEach(applyComputerAppPolicy), Effect.forkScoped);
  }

  const requireThreadShell = (threadId: string) =>
    snapshotQuery.getThreadShellById(ThreadId.makeUnsafe(threadId)).pipe(
      Effect.mapError((error) => new ToolInputError(errorText(error))),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new ToolInputError(`Thread "${threadId}" was not found.`)),
          onSome: (shell) => Effect.succeed(shell),
        }),
      ),
    );

  // Automation targets resolve like thread-creation targets: live provider availability
  // and model discovery, against the workspace of the project the automation belongs to.
  const resolveAutomationTarget = (input: {
    readonly target: ModelSelection;
    readonly projectId: ProjectId;
  }): Effect.Effect<ModelSelection, unknown> =>
    Effect.gen(function* () {
      const project = yield* snapshotQuery.getProjectShellById(input.projectId).pipe(
        Effect.mapError((error) => new ToolInputError(errorText(error))),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.fail(new ToolInputError(`Project "${input.projectId}" was not found.`)),
            onSome: Effect.succeed,
          }),
        ),
      );
      const providerAvailabilities = yield* loadProviderAvailabilities;
      const availability = providerAvailabilities.get(input.target.provider);
      return yield* resolveAgentGatewayTarget({
        target: input.target,
        discovery: providerDiscovery,
        ...(availability !== undefined ? { availability } : {}),
        cwd: project.workspaceRoot,
      });
    });

  // Privilege boundary shared by every tool that makes another thread execute
  // work or mutates another thread's state: a caller must not drive a thread
  // that runs with more privileges than the user granted the caller itself —
  // otherwise an approval-required or worktree-isolated agent escalates by proxy.
  const assertCallerMayDriveThread = (
    caller: {
      readonly id: string;
      readonly runtimeMode: RuntimeMode;
      readonly envMode?: string | null | undefined;
    },
    target: {
      readonly id: string;
      readonly runtimeMode: RuntimeMode;
      readonly envMode?: string | null | undefined;
    },
  ) =>
    Effect.gen(function* () {
      if (runtimeModeEscalatesPrivilege(caller.runtimeMode, target.runtimeMode)) {
        return yield* Effect.fail(
          new ToolInputError(
            `Thread "${target.id}" runs in "${target.runtimeMode}" mode but your thread runs in "${caller.runtimeMode}"; you cannot drive higher-privileged threads. Ask the user to do this or to elevate your thread.`,
          ),
        );
      }
      if (caller.envMode === "worktree" && (target.envMode ?? "local") === "local") {
        return yield* Effect.fail(
          new ToolInputError(
            `Thread "${target.id}" runs on the shared local checkout but your thread is isolated in a worktree; you cannot drive local-checkout threads. Ask the user to do this from a local thread.`,
          ),
        );
      }
      yield* projectAgentService
        .assertCallerMayDriveManagedThread({
          callerThreadId: ThreadId.makeUnsafe(caller.id),
          targetThreadId: ThreadId.makeUnsafe(target.id),
        })
        .pipe(Effect.mapError((error) => new ToolInputError(error.message)));
    });

  const readTools = makeThreadReadTools({
    snapshotQuery,
    projectionTurns,
    providerDiscovery,
    loadProviderInstances,
    requireThreadShell,
    workspacePaths: {
      homeDir: serverConfig.homeDir,
      chatWorkspaceRoot: serverConfig.chatWorkspaceRoot,
    },
  });
  const diagnosticTools = makeThreadDiagnosticTools({
    snapshotQuery,
    diagnostics,
    eventStore,
    providerRuntimeEvents,
    eventDeliveries,
    requireThreadShell,
  });

  // --- write tools ----------------------------------------------------------

  const runCreateThreads = yield* makeCreateThreadsHandler({
    snapshotQuery,
    orchestrationEngine,
    git,
    providerDiscovery,
    operationRepository,
    serverConfig,
    loadProviderAvailabilities,
    requireThreadShell,
    authorizeManagedGoalCreation: (input) =>
      projectAgentService
        .authorizeManagedGoalCreation(input)
        .pipe(Effect.mapError((error) => new ToolInputError(error.message))),
    recordManagedWorkerThreads: (input) =>
      projectAgentService
        .recordManagedWorkerThreads(input)
        .pipe(Effect.mapError((error) => new ToolInputError(error.message))),
    assertCreateTargetProject: (input) =>
      projectAgentService
        .assertCallerMayCreateThreadInProject({
          callerThreadId: ThreadId.makeUnsafe(input.callerThreadId),
          targetProjectId: input.targetProjectId,
        })
        .pipe(Effect.mapError((error) => new ToolInputError(error.message))),
  });

  const hubRepository = Option.getOrUndefined(yield* Effect.serviceOption(HubWorkRepository));
  const projectRepository = Option.getOrUndefined(
    yield* Effect.serviceOption(ProjectAgentRepository),
  );
  const attachmentRepository = Option.getOrUndefined(
    yield* Effect.serviceOption(ManagedAttachmentRepository),
  );
  const queuedTurnPromotions = Option.getOrUndefined(
    yield* Effect.serviceOption(QueuedTurnPromotionRepository),
  );
  const commandReceipts = Option.getOrUndefined(
    yield* Effect.serviceOption(OrchestrationCommandReceiptRepository),
  );
  const hubMessages = Option.getOrUndefined(
    yield* Effect.serviceOption(ProjectionThreadMessageRepository),
  );
  const hubGateway =
    hubRepository && projectRepository && attachmentRepository
      ? makeHubWorkGateway({
          repository: hubRepository,
          creationOperations: operationRepository,
          ...(hubMessages ? { messages: hubMessages } : {}),
          projectAgentRepository: projectRepository,
          projectAgentService,
          snapshotQuery,
          projectionTurns,
          git,
          ...(commandReceipts ? { commandReceipts } : {}),
          ...(queuedTurnPromotions ? { queuedTurnPromotions } : {}),
          attachments: attachmentRepository,
          serverConfig,
          createThreads: runCreateThreads,
        })
      : null;
  if (hubGateway && isServerGroupsEnabled()) {
    yield* hubGateway.recover;
    yield* Effect.forkScoped(
      Effect.forever(
        hubGateway.tick.pipe(
          Effect.catch((error) => Effect.logWarning("hub work scan failed", { error })),
          Effect.andThen(Effect.sleep(1000)),
        ),
      ),
    );
  }
  const createWithHubQueue = (
    input: Parameters<typeof runCreateThreads>[0],
    context: ToolContext,
  ) =>
    Effect.gen(function* () {
      const hubResult = hubGateway ? yield* hubGateway.submit(input, context) : null;
      if (hubResult) return hubResult;
      return yield* runCreateThreads(input, {
        kind: "provider-session",
        callerThreadId: context.callerThreadId,
        callerTurnId: context.callerTurnId,
        assertAuthority: context.assertCallerTurnActive,
      });
    });
  const contextMessageIdsSchema = {
    type: "array",
    maxItems: 16,
    items: { type: "string" },
    description:
      "IDs of original human messages in this coordinator conversation. Omit only when delegating the current human turn. Moss forwards their canonical text and attachments.",
  };
  const taskKeySchema = {
    type: "string",
    maxLength: 128,
    description:
      "Stable identity of this task inside the request. In a Hub, pass one short lowercase key per task (letters, digits, '.', '_', ':', '-'). Moss freezes the key at the first decision, so retrying or restarting with the same key reuses the same worker instead of creating a second one, while a new key adds a new task from the same original message. Ignore this outside Hubs.",
  };
  const routingReasonSchema = {
    type: "string",
    maxLength: 500,
    description:
      "One short sentence explaining to the user why this task is routed to a worker. Recorded with the task card; it grants no permission.",
  };

  const createThreads: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_create_threads",
      description:
        "Create an exact batch of 1–20 standalone Moss threads. Hub coordinators instead submit durable workItems to the Hub queue: accepted does not mean started, and workerThreadId is available after admission. Give each Hub task a stable taskKey: the Hub freezes the key at the first decision, so retrying after a crash or restart reuses the same worker, while a new key from the same original message adds another task. Worktree threads start on a Moss-managed temporary branch pinned at baseRef (or the selected checkout's HEAD) and copy local checkout changes plus .worktreeinclude files when the ref is that checkout's HEAD; on the first turn Moss may rename the branch after the prompt and publish it. Validation/preflight failures create nothing and may be corrected with the same requestId; durable retries replay the exact operation. Each created thread's result includes a ready-to-use link (`thread://<threadId>`); when you mention a thread in a message to the user, write it as a markdown link like [title](thread://<threadId>).",
      inputSchema: {
        type: "object",
        properties: {
          requestId: {
            type: "string",
            maxLength: 256,
            description: "Stable id for this exact user-requested creation plan.",
          },
          threads: {
            type: "array",
            minItems: 1,
            maxItems: MOSS_GATEWAY_MAX_THREADS_PER_OPERATION,
            items: {
              type: "object",
              properties: {
                notifyCreatorOnComplete: {
                  type: "boolean",
                  description:
                    "Passively return the initial run result to this creating thread. Does not wake the creator; goal runs are unsupported.",
                },
                contextMessageIds: contextMessageIdsSchema,
                taskKey: taskKeySchema,
                routingReason: routingReasonSchema,
                prompt: { type: "string" },
                title: { type: "string" },
                target: {
                  ...MODEL_SELECTION_INPUT_SCHEMA,
                },
                projectId: { type: "string" },
                environment: { type: "string", enum: ["local", "worktree"] },
                baseRef: {
                  type: "string",
                  description:
                    "Local Git revision, #PR, or GitHub pull-request URL the worktree is pinned at. Defaults to the selected checkout's HEAD.",
                },
                runtimeMode: {
                  type: "string",
                  enum: ["approval-required", "full-access"],
                  description:
                    "Omit to inherit the creating Hub coordinator's approval mode, including Approve for me. An explicit mode takes precedence.",
                },
              },
              required: ["prompt", "target"],
              additionalProperties: false,
            },
          },
        },
        required: ["requestId", "threads"],
        additionalProperties: false,
      },
      annotations: {
        title: "Create Moss threads",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    handler: (args, context) => createWithHubQueue(decodeCreateThreadsInput(args), context),
  };

  const createThread: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_create_thread",
      description:
        "Create exactly one standalone Moss thread. Hub coordinators receive a durable workItems entry that can remain queued until a worker slot is available; pass a stable taskKey so retrying after a crash or restart reuses the same worker. Worktree threads start on a Moss-managed temporary branch pinned at baseRef; on the first turn Moss may rename the branch after the prompt and publish it. For two or more threads use one moss_create_threads call instead. The result includes a ready-to-use link (`thread://<threadId>`); when you mention the thread in a message to the user, write it as a markdown link like [title](thread://<threadId>).",
      inputSchema: {
        type: "object",
        properties: {
          requestId: { type: "string", maxLength: 256 },
          notifyCreatorOnComplete: {
            type: "boolean",
            description:
              "Passively return the initial run result to this creating thread. Does not wake the creator; goal runs are unsupported.",
          },
          contextMessageIds: contextMessageIdsSchema,
          taskKey: taskKeySchema,
          routingReason: routingReasonSchema,
          prompt: { type: "string" },
          title: { type: "string" },
          target: {
            ...MODEL_SELECTION_INPUT_SCHEMA,
          },
          provider: { type: "string", enum: [...PROVIDER_KINDS] },
          model: { type: "string" },
          options: {
            type: "object",
            description: AGENT_GATEWAY_TARGET_OPTIONS_DESCRIPTION,
          },
          projectId: { type: "string" },
          environment: { type: "string", enum: ["local", "worktree"] },
          baseRef: {
            type: "string",
            description:
              "Local Git revision, #PR, or GitHub pull-request URL the worktree is pinned at. Defaults to the selected checkout's HEAD.",
          },
          runtimeMode: {
            type: "string",
            enum: ["approval-required", "full-access"],
            description:
              "Omit to inherit the creating Hub coordinator's approval mode, including Approve for me. An explicit mode takes precedence.",
          },
        },
        required: ["requestId", "prompt"],
        additionalProperties: false,
      },
      annotations: {
        title: "Create a Moss thread",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    handler: (args, context) =>
      Effect.suspend(() => {
        const explicitTarget = readRecordArg(args, "target");
        let target: Record<string, unknown>;
        if (explicitTarget) {
          target = explicitTarget;
        } else {
          const provider = parseProviderKind(readStringArg(args, "provider", { required: true })!);
          const modelSelection = buildModelSelection(provider, readStringArg(args, "model"));
          const options = readRecordArg(args, "options");
          target = { ...modelSelection, ...(options ? { options } : {}) };
        }
        const spec: Record<string, unknown> = {
          prompt: readStringArg(args, "prompt", { required: true })!,
          target,
        };
        for (const key of [
          "title",
          "contextMessageIds",
          "taskKey",
          "routingReason",
          "projectId",
          "environment",
          "baseRef",
          "baseBranch",
          "branchName",
          "runtimeMode",
          "notifyCreatorOnComplete",
        ]) {
          const value = args[key];
          if (value !== undefined) spec[key] = value;
        }
        return createWithHubQueue(
          decodeCreateThreadsInput({
            requestId: readStringArg(args, "requestId", { required: true }),
            threads: [spec],
          }),
          context,
        ).pipe(
          Effect.map((result) => {
            if (result.isError) return result;
            const content = result.content[0];
            const parsed = JSON.parse(content?.type === "text" ? content.text : "{}");
            if (parsed.workItems) return result;
            const batch = parsed as {
              operationId?: string;
              requestId?: string;
              threads?: Array<Record<string, unknown>>;
            };
            return mcpToolResultJson({
              operationId: batch.operationId,
              requestId: batch.requestId,
              ...(batch.threads?.[0] ?? {}),
            });
          }),
        );
      }).pipe(Effect.catchDefect((error) => Effect.succeed(mcpToolResultError(errorText(error))))),
  };

  const sendMessage: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_send_message",
      description:
        'Send a Moss follow-up message to an existing thread; it shows there as "Received message from" your thread. mode "queue" (default) waits for the current turn. "steer" uses native steering when available; otherwise it queues the follow-up first and interrupts the running turn. With no live turn, it starts normally. Use "queue" for ordinary follow-ups.',
      inputSchema: {
        type: "object",
        properties: {
          threadId: { type: "string", description: "Target thread." },
          message: { type: "string", description: "Message text." },
          contextMessageIds: contextMessageIdsSchema,
          mode: { type: "string", enum: ["queue", "steer"], description: "Dispatch mode." },
        },
        required: ["threadId", "message"],
        additionalProperties: false,
      },
      annotations: { title: "Send a Moss message", ...WRITE_TOOL_ANNOTATIONS },
    },
    handler: (args, context) =>
      Effect.gen(function* () {
        const threadId = readStringArg(args, "threadId", { required: true })!;
        const message = readStringArg(args, "message", { required: true })!;
        const modeArg = readStringArg(args, "mode") ?? "queue";
        if (modeArg !== "queue" && modeArg !== "steer") {
          throw new ToolInputError(`Argument "mode" must be "queue" or "steer".`);
        }
        const caller = yield* requireThreadShell(context.callerThreadId);
        const target = yield* requireThreadShell(threadId);
        yield* assertCallerMayDriveThread(caller, target);
        // Pass the requested mode through unchanged: the reactor checks live
        // provider state (authoritative, unlike this projection snapshot) and
        // already downgrades steers whose turn is not actually live.
        const dispatchMode: TurnDispatchMode = modeArg;
        const principal = isServerGroupsEnabled()
          ? yield* projectAgentService.resolvePrincipalForThread(caller.id)
          : null;
        const sourceMessages =
          principal?.kind === "coordinator" && hubGateway
            ? yield* resolveHubWorkSource({
                snapshotQuery,
                projectionTurns,
                callerThreadId: caller.id,
                callerTurnId: context.callerTurnId,
                ...(args.contextMessageIds !== undefined
                  ? {
                      contextMessageIds: yield* Effect.try({
                        try: () => {
                          if (
                            !Array.isArray(args.contextMessageIds) ||
                            args.contextMessageIds.some((id) => typeof id !== "string")
                          )
                            throw new ToolInputError(
                              "contextMessageIds must be an array of message IDs.",
                            );
                          return args.contextMessageIds as string[];
                        },
                        catch: (error) => new ToolInputError(errorText(error)),
                      }),
                    }
                  : {}),
              })
            : [];
        const suffix = sourceMessages.length
          ? stableGatewayDigest(
              { sourceMessages, targetThreadId: target.id, message, dispatchMode },
              40,
            )
          : randomUUID();
        const messageId = MessageId.makeUnsafe(`agent:${suffix}:message`);
        if (sourceMessages.length) {
          const targetDetail = yield* snapshotQuery.getThreadDetailById(target.id);
          if (
            Option.isSome(targetDetail) &&
            targetDetail.value.messages.some((entry) => entry.id === messageId)
          ) {
            return mcpToolResultJson({
              threadId: target.id,
              dispatched: dispatchMode,
              replayed: true,
            });
          }
        }
        const attachments =
          sourceMessages.length && attachmentRepository
            ? yield* cloneDelegatedAttachments({
                sourceMessages,
                targetThreadId: target.id,
                targetMessageId: messageId,
                dispatchKey: suffix,
                attachmentsDir: serverConfig.attachmentsDir,
                repository: attachmentRepository,
                principal: LOCAL_LOOPBACK_ATTACHMENT_PRINCIPAL,
              })
            : [];
        yield* context.assertCallerTurnActive();
        yield* assertCallerMayDriveThread(
          yield* requireThreadShell(context.callerThreadId),
          yield* requireThreadShell(threadId),
        );
        const followupCommandId = CommandId.makeUnsafe(`agent:${suffix}:send`);
        const admission =
          sourceMessages.length && hubGateway
            ? yield* hubGateway.service.admitFollowup({
                threadId: target.id,
                commandId: followupCommandId,
                messageId,
              })
            : null;
        const command = {
          type: "thread.turn.start",
          commandId: followupCommandId,
          threadId: target.id,
          message: {
            messageId,
            role: "user",
            text: sourceMessages.length
              ? renderHubWorkPrompt({ brief: message, sourceMessages })
              : message,
            attachments,
          },
          dispatchMode,
          dispatchOrigin: "agent",
          // Names the sending thread so the target transcript can say who wrote it.
          dispatchSourceThreadId: caller.id,
          runtimeMode: target.runtimeMode,
          interactionMode: target.interactionMode,
          // A durable worker admission pins replay time. Source timestamps describe
          // quoted history, not when this new target turn was requested.
          createdAt: admission?.admittedAt ?? isoNow(),
        } satisfies OrchestrationCommand;
        yield* orchestrationEngine.dispatch(command).pipe(
          Effect.catchTag("OrchestrationCommandIdentityCollisionError", (error) =>
            Effect.gen(function* () {
              if (admission || !sourceMessages.length || !commandReceipts)
                return yield* Effect.fail(error);
              const receipt = yield* commandReceipts.getByCommandId({
                commandId: followupCommandId,
              });
              if (
                Option.isNone(receipt) ||
                receipt.value.status !== "accepted" ||
                receipt.value.aggregateKind !== "thread" ||
                receipt.value.aggregateId !== target.id
              ) {
                return yield* Effect.fail(error);
              }
              // An identical send may have committed after our snapshot read. Reuse
              // its durable time; the engine still validates the full command identity.
              return yield* orchestrationEngine.dispatch({
                ...command,
                createdAt: receipt.value.acceptedAt,
              });
            }),
          ),
          Effect.tapError(() =>
            admission && hubGateway
              ? hubGateway.service.releaseFailedFollowup({
                  workItemId: admission.id,
                  commandId: followupCommandId,
                  admittedAt: admission.admittedAt,
                  expectedRevision: admission.revision,
                })
              : Effect.void,
          ),
          Effect.mapError((error) => new ToolInputError(errorText(error))),
        );
        return mcpToolResultJson({ threadId: target.id, dispatched: dispatchMode });
      }).pipe(Effect.catch((error) => Effect.succeed(mcpToolResultError(errorText(error))))),
  };

  const interruptThread: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_interrupt_thread",
      description: "Interrupt the running turn of a Moss thread.",
      inputSchema: {
        type: "object",
        properties: {
          threadId: { type: "string", description: "Thread whose turn should be interrupted." },
        },
        required: ["threadId"],
        additionalProperties: false,
      },
      annotations: { title: "Interrupt a Moss thread", ...WRITE_TOOL_ANNOTATIONS },
    },
    handler: (args, context) =>
      Effect.gen(function* () {
        const threadId = readStringArg(args, "threadId", { required: true })!;
        const caller = yield* requireThreadShell(context.callerThreadId);
        const target = yield* requireThreadShell(threadId);
        // Stopping a higher-privileged thread's work is still driving it.
        yield* assertCallerMayDriveThread(caller, target);
        const activeTurnId = target.session?.activeTurnId ?? null;
        const hadActiveTurn = activeTurnId !== null || target.latestTurn?.state === "running";
        const dispatched = yield* orchestrationEngine
          .dispatch({
            type: "thread.turn.interrupt",
            commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:interrupt`),
            threadId: target.id,
            createdAt: isoNow(),
          })
          .pipe(Effect.mapError((error) => new ToolInputError(errorText(error))));
        // The interrupt is only *requested* here: the provider settles the turn
        // asynchronously. Reporting a constant `interrupted: true` told callers
        // the turn had stopped even when there was no turn to stop.
        return mcpToolResultJson({
          threadId: target.id,
          interruptRequested: true,
          hadActiveTurn,
          activeTurnId,
          eventSequence: dispatched.sequence,
        });
      }).pipe(Effect.catch((error) => Effect.succeed(mcpToolResultError(errorText(error))))),
  };

  const setThreadTitle: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_set_thread_title",
      description: "Rename a Moss thread.",
      inputSchema: {
        type: "object",
        properties: {
          threadId: { type: "string", description: "Thread to rename." },
          title: { type: "string", description: "New title." },
        },
        required: ["threadId", "title"],
        additionalProperties: false,
      },
      annotations: { title: "Rename a Moss thread", ...WRITE_TOOL_ANNOTATIONS },
    },
    handler: (args, context) =>
      Effect.gen(function* () {
        const threadId = readStringArg(args, "threadId", { required: true })!;
        const title = readStringArg(args, "title", { required: true })!;
        const caller = yield* requireThreadShell(context.callerThreadId);
        const target = yield* requireThreadShell(threadId);
        yield* assertCallerMayDriveThread(caller, target);
        yield* orchestrationEngine
          .dispatch({
            type: "thread.meta.update",
            commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:rename`),
            threadId: target.id,
            title,
          })
          .pipe(Effect.mapError((error) => new ToolInputError(errorText(error))));
        return mcpToolResultJson({ threadId: target.id, title });
      }).pipe(Effect.catch((error) => Effect.succeed(mcpToolResultError(errorText(error))))),
  };

  const resolveThreadGitWorkspace = (target: OrchestrationThreadShell) =>
    Effect.gen(function* () {
      const threadId = target.id;
      const project = Option.getOrUndefined(
        yield* snapshotQuery
          .getProjectShellById(target.projectId)
          .pipe(Effect.mapError((error) => new ToolInputError(errorText(error)))),
      );
      if (!project) {
        return yield* Effect.fail(
          new ToolInputError(`Project for thread "${threadId}" was not found.`),
        );
      }
      const cwd = resolveThreadWorkspaceCwd({ thread: target, projects: [project] });
      if (!cwd) {
        return yield* Effect.fail(
          new ToolInputError(`Git workspace for thread "${threadId}" is unavailable.`),
        );
      }
      return cwd;
    });

  const setThreadPullRequest: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_set_thread_pull_request",
      description:
        "Link a pull request to a Moss thread. A thread can have several; linking adds to the list and never replaces other links, and linking an already-linked PR only refreshes it. Link each PR you create, take over, or push to for the thread's work, including every PR of a stack. Do not link PRs you only read, review, or mention. Defaults to your own thread when threadId is omitted.",
      inputSchema: {
        type: "object",
        properties: {
          threadId: {
            type: "string",
            description: "Thread that owns the pull request. Defaults to your own thread.",
          },
          reference: {
            type: "string",
            description: "GitHub pull request URL or number resolvable from the thread repository.",
          },
        },
        required: ["reference"],
        additionalProperties: false,
      },
      annotations: { title: "Link a pull request", ...WRITE_TOOL_ANNOTATIONS },
    },
    handler: (args, context) =>
      Effect.gen(function* () {
        const threadId = readStringArg(args, "threadId") ?? context.callerThreadId;
        const reference = readStringArg(args, "reference", { required: true })!;
        const caller = yield* requireThreadShell(context.callerThreadId);
        const target = yield* requireThreadShell(threadId);
        yield* assertCallerMayDriveThread(caller, target);
        const cwd = yield* resolveThreadGitWorkspace(target);

        const { pullRequest } = yield* gitManager
          .resolvePullRequest({ cwd, reference })
          .pipe(Effect.mapError((error) => new ToolInputError(errorText(error))));
        yield* orchestrationEngine
          .dispatch({
            type: "thread.pull-request.link",
            commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:pull-request`),
            threadId: target.id,
            pullRequest,
            source: "agent",
          })
          .pipe(Effect.mapError((error) => new ToolInputError(errorText(error))));
        return mcpToolResultJson({ threadId: target.id, pullRequest });
      }).pipe(Effect.catch((error) => Effect.succeed(mcpToolResultError(errorText(error))))),
  };

  const unlinkThreadPullRequest: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_unlink_thread_pull_request",
      description:
        "Remove a pull request link from a Moss thread, for example one linked by mistake. This only removes the association: it does not close, merge, or change the pull request on GitHub. Succeeds with wasLinked=false when the PR was not linked. Defaults to your own thread when threadId is omitted.",
      inputSchema: {
        type: "object",
        properties: {
          threadId: {
            type: "string",
            description: "Thread to unlink from. Defaults to your own thread.",
          },
          url: {
            type: "string",
            description: "Full GitHub pull request URL, as listed in the thread's pullRequests.",
          },
        },
        required: ["url"],
        additionalProperties: false,
      },
      annotations: { title: "Unlink a pull request", ...WRITE_TOOL_ANNOTATIONS },
    },
    handler: (args, context) =>
      Effect.gen(function* () {
        const threadId = readStringArg(args, "threadId") ?? context.callerThreadId;
        const url = readStringArg(args, "url", { required: true })!;
        const caller = yield* requireThreadShell(context.callerThreadId);
        const target = yield* requireThreadShell(threadId);
        yield* assertCallerMayDriveThread(caller, target);
        const wasLinked = visiblePullRequestLinks(target.pullRequests).some(
          (link) => pullRequestLinkKey(link.pullRequest.url) === pullRequestLinkKey(url),
        );
        yield* context.assertCallerTurnActive();
        if (wasLinked) {
          yield* orchestrationEngine
            .dispatch({
              type: "thread.pull-request.unlink",
              commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:pull-request-unlink`),
              threadId: target.id,
              url,
            })
            .pipe(Effect.mapError((error) => new ToolInputError(errorText(error))));
        }
        return mcpToolResultJson({ threadId: target.id, url, wasLinked });
      }).pipe(Effect.catch((error) => Effect.succeed(mcpToolResultError(errorText(error))))),
  };

  const setThreadArchived: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_set_thread_archived",
      description:
        "Archive or unarchive a Moss thread. Defaults to your own thread when threadId is omitted.",
      inputSchema: {
        type: "object",
        properties: {
          threadId: { type: "string", description: "Thread to archive/unarchive." },
          archived: { type: "boolean", description: "true to archive, false to unarchive." },
        },
        required: ["archived"],
        additionalProperties: false,
      },
      annotations: { title: "Update a Moss thread", ...WRITE_TOOL_ANNOTATIONS },
    },
    handler: (args, context) =>
      Effect.gen(function* () {
        const threadId = readStringArg(args, "threadId") ?? context.callerThreadId;
        const archived = readBooleanArg(args, "archived");
        if (archived === undefined) {
          throw new ToolInputError(`Missing required argument "archived".`);
        }
        const caller = yield* requireThreadShell(context.callerThreadId);
        const target = yield* requireThreadShell(threadId);
        yield* assertCallerMayDriveThread(caller, target);
        yield* orchestrationEngine
          .dispatch({
            type: archived ? "thread.archive" : "thread.unarchive",
            commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:archive`),
            threadId: target.id,
          })
          .pipe(Effect.mapError((error) => new ToolInputError(errorText(error))));
        if (archived) {
          yield* Effect.forkDetach(
            pruneProjectedArchivedManagedWorktrees({
              homeDir: serverConfig.homeDir,
              worktreesDir: serverConfig.worktreesDir,
              snapshotQuery,
              git,
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("agent gateway managed worktree retention failed", {
                  cause: String(cause),
                }),
              ),
            ),
          );
        }
        return mcpToolResultJson({ threadId: target.id, archived });
      }).pipe(Effect.catch((error) => Effect.succeed(mcpToolResultError(errorText(error))))),
  };

  const setThreadGoal: ToolEntry = {
    requiredCapability: "thread:write",
    requiresActiveTurn: true,
    definition: {
      name: "moss_set_thread_goal",
      description:
        "Set a persistent goal for a thread. Only set a goal when the user has explicitly asked for one (for example, 'keep working until X' or 'the goal of this thread is Y') or when dispatching a thread explicitly created to pursue a stated objective. Do NOT infer or invent goals from ordinary tasks or set one as a side effect of normal work. Clearing requires the same explicit user intent. When the active goal's objective has been accomplished, pass achieved: true instead of clearing: Moss records the achievement (with the time it took) and clears the goal. If the same external blocker prevents meaningful progress for three consecutive goal turns, pass blocked: true to pause the goal. Do not mark a goal blocked merely because the work is difficult, incomplete, or would benefit from clarification.",
      inputSchema: {
        type: "object",
        properties: {
          threadId: {
            type: "string",
            description: "Thread to update. Defaults to your own thread when omitted.",
          },
          goal: {
            type: ["string", "null"],
            maxLength: THREAD_GOAL_MAX_CHARS,
            description:
              "Persistent objective. Pass null or an empty string to clear it. Ignored when achieved or blocked is true.",
          },
          achieved: {
            type: "boolean",
            description:
              "Pass true when the active goal's objective has been accomplished. Records a goal achievement and clears the goal.",
          },
          blocked: {
            type: "boolean",
            description:
              "Pass true only after the same external blocker prevents meaningful progress for three consecutive goal turns. Pauses the active goal.",
          },
        },
        required: [],
        additionalProperties: false,
      },
      annotations: { title: "Set a Moss thread goal", ...WRITE_TOOL_ANNOTATIONS },
    },
    handler: (args, context) =>
      Effect.gen(function* () {
        const threadId = readStringArg(args, "threadId") ?? context.callerThreadId;
        if ("achieved" in args && typeof args.achieved !== "boolean") {
          return yield* Effect.fail(new ToolInputError(`Argument "achieved" must be a boolean.`));
        }
        if ("blocked" in args && typeof args.blocked !== "boolean") {
          return yield* Effect.fail(new ToolInputError(`Argument "blocked" must be a boolean.`));
        }
        const achieved = args.achieved === true;
        const blocked = args.blocked === true;
        if (achieved && blocked) {
          return yield* Effect.fail(
            new ToolInputError(`Arguments "achieved" and "blocked" are mutually exclusive.`),
          );
        }
        const goal = achieved || blocked ? "" : readThreadGoalArg(args);
        const caller = yield* requireThreadShell(context.callerThreadId);
        const target = yield* requireThreadShell(threadId);
        yield* assertCallerMayDriveThread(caller, target);
        if ((achieved || blocked) && (target.goal ?? "").trim().length === 0) {
          return yield* Effect.fail(
            new ToolInputError(
              `Thread has no active goal to mark ${achieved ? "achieved" : "blocked"}.`,
            ),
          );
        }
        yield* orchestrationEngine
          .dispatch({
            type: "thread.meta.update",
            commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:goal`),
            threadId: target.id,
            ...(achieved ? { goalAchieved: true } : blocked ? { goalPaused: true } : { goal }),
          })
          .pipe(Effect.mapError((error) => new ToolInputError(errorText(error))));
        return mcpToolResultJson(
          achieved
            ? { threadId: target.id, goal: null, achieved: true }
            : blocked
              ? { threadId: target.id, goal: target.goal, blocked: true, paused: true }
              : { threadId: target.id, goal: goal || null },
        );
      }).pipe(Effect.catch((error) => Effect.succeed(mcpToolResultError(errorText(error))))),
  };

  const automationTools = makeAgentGatewayAutomationTools({
    automationService,
    requireThreadShell,
    assertCallerMayDriveThread,
    resolveAutomationTarget,
    surfaceAutomationProposal: ({ callerThreadId, definition }) => {
      const createdAt = isoNow();
      return orchestrationEngine
        .dispatch({
          type: "thread.activity.append",
          commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:automation-proposal`),
          threadId: callerThreadId,
          activity: buildAutomationProposalActivity({
            definition,
            proposalState: "pending",
          }),
          createdAt,
        })
        .pipe(Effect.asVoid);
    },
  });
  /**
   * The caller thread's canonical workspace root. Shared by the integrated
   * browser surface and the driver-backed `computer_browser_*` file-transfer
   * tools — both bound model-supplied paths to it.
   */
  const resolveWorkspaceRoot = (context: ToolContext) =>
    Effect.gen(function* () {
      const thread = yield* requireThreadShell(context.callerThreadId);
      const project = yield* snapshotQuery
        .getProjectShellById(thread.projectId)
        .pipe(Effect.map(Option.getOrNull));
      if (!project) return null;
      return (
        (yield* resolveThreadExecutionWorkspace({
          thread,
          project,
          config: serverConfig,
          query: snapshotQuery,
        })) ?? null
      );
    }).pipe(Effect.orElseSucceed(() => null));
  /**
   * The card for one page-declared WebMCP call: which site, which page tool,
   * with what. Same activity shape and gate as a single-call Computer approval.
   */
  const publishWebMcpApproval =
    (request: WebMcpCallApprovalRequest, context: ToolContext) =>
    async (requestId: string, decision?: ProviderApprovalDecision): Promise<void> => {
      const createdAt = isoNow();
      const eventKey = `${requestId}:${decision === undefined ? "open" : "resolved"}`;
      await Effect.runPromise(
        orchestrationEngine.dispatch({
          type: "thread.activity.append",
          commandId: CommandId.makeUnsafe(eventKey),
          threadId: ThreadId.makeUnsafe(context.callerThreadId),
          activity: {
            id: EventId.makeUnsafe(eventKey),
            tone: "info",
            kind: decision === undefined ? "approval.requested" : "approval.resolved",
            // Fixed text: the site, the page's tool and the arguments are rows below,
            // never part of Moss's own sentence. Translated on the client (zh-CN first).
            summary:
              decision === undefined ? "Page tool needs approval" : "Page tool approval resolved",
            payload: {
              requestId,
              requestKind: "tool",
              requestType: "tool",
              toolName: "browser_webmcp_call",
              toolParamsDisplay: [...webMcpApprovalDisplay(request)],
              sessionApprovalAvailable: false,
              ...(decision === undefined ? {} : { decision }),
            },
            turnId: context.callerTurnId ? TurnId.makeUnsafe(context.callerTurnId) : null,
            createdAt,
          },
          createdAt,
        }),
      );
    };

  /**
   * Page tools that are not read-only ask the person on every call, through the
   * Computer approval gate (a Moss-owned card, so it works for every provider,
   * including those without a native gate). Full access already consents, as
   * it does for Computer: the call runs without a card.
   */
  const authorizeWebMcpCall = async (
    request: WebMcpCallApprovalRequest,
    context: ToolContext,
    signal: AbortSignal,
  ): Promise<boolean> => {
    await Effect.runPromise(context.assertCallerTurnActive(), { signal });
    const caller = await Effect.runPromise(
      snapshotQuery.getThreadShellById(ThreadId.makeUnsafe(context.callerThreadId)),
      { signal },
    );
    if (Option.isNone(caller)) return false;
    if (caller.value.runtimeMode === "full-access") return true;
    return computerApprovalGate.request({
      threadId: context.callerThreadId,
      turnId: context.callerTurnId ?? undefined,
      signal,
      publish: publishWebMcpApproval(request, context),
    });
  };

  const browserTools = makeAgentGatewayBrowserTools(browserAutomationHost, {
    resolveWorkspaceRoot,
    authorizeWebMcpCall,
  });
  const projectAgentTools = makeProjectAgentTools({
    projectAgent: projectAgentService,
  });

  // One denial activity per (thread, turn, tool): agents typically retry the denied
  // tool several times in a row, and repeated cards would bury the chat — but a
  // second, different tool denied in the same turn is a different fact and earns
  // its own card. The decider appends activities verbatim, so the dedupe lives here.
  const surfacedComputerControlDenials = new Set<string>();
  const SURFACED_DENIALS_MAX = 512;
  const surfaceCapabilityDenial: NonNullable<
    Parameters<typeof makeAgentGatewayMcpTransport>[0]["onCapabilityDenied"]
  > = (denial) => {
    // Only computer control has a user-facing switch to point at; other
    // capability denials stay plain tool errors.
    if (denial.requiredCapability !== COMPUTER_CONTROL_CAPABILITY) return Effect.void;
    const dedupeKey = `${denial.callerThreadId}:${denial.callerTurnId ?? "no-turn"}:${denial.toolName}`;
    if (surfacedComputerControlDenials.has(dedupeKey)) return Effect.void;
    // FIFO eviction, not a wholesale clear: clearing forgets every live turn's
    // dedupe key at once and would let each of them surface a duplicate card.
    while (surfacedComputerControlDenials.size >= SURFACED_DENIALS_MAX) {
      surfacedComputerControlDenials.delete(surfacedComputerControlDenials.keys().next().value!);
    }
    surfacedComputerControlDenials.add(dedupeKey);
    const marker = stableGatewayDigest({
      kind: "computer-control-denied",
      threadId: denial.callerThreadId,
      turnId: denial.callerTurnId,
      // Part of the identity for the same reason it is part of the dedupe key:
      // two cards naming different tools are two different cards, and sharing
      // one command id would make the second a replay of the first.
      toolName: denial.toolName,
    });
    const createdAt = isoNow();
    return orchestrationEngine
      .dispatch({
        type: "thread.activity.append",
        commandId: CommandId.makeUnsafe(`agent:${marker}:computer-control-denied`),
        threadId: ThreadId.makeUnsafe(denial.callerThreadId),
        activity: {
          id: EventId.makeUnsafe(`gateway:${marker}:computer-control-denied`),
          tone: "error",
          kind: COMPUTER_CONTROL_DENIED_ACTIVITY_KIND,
          summary: "Computer control is off for this chat",
          payload: { toolName: denial.toolName },
          turnId: denial.callerTurnId === null ? null : TurnId.makeUnsafe(denial.callerTurnId),
          createdAt,
        },
        createdAt,
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("agent gateway could not surface computer-control denial", {
            callerThreadId: denial.callerThreadId,
            toolName: denial.toolName,
            error: errorText(error),
          }),
        ),
        Effect.asVoid,
      );
  };

  // First mutation of a turn prepends a transcript line naming the switch.
  // The disclosure rides as its own activity so the chat says Computer
  // control is ON from the first input, once per turn.
  const COMPUTER_CONTROL_ON_DISCLOSURE =
    "Computer control ON for this turn: the agent is driving the desktop and the user can switch it off in Settings.";
  const surfacedComputerControlDisclosures = new Set<string>();
  const SURFACED_CONTROL_DISCLOSURES_MAX = 512;
  const surfaceComputerControlDisclosure = (
    threadId: string,
    turnId: string | null,
  ): Effect.Effect<void> => {
    const dedupeKey = `${threadId}:${turnId ?? "no-turn"}`;
    if (surfacedComputerControlDisclosures.has(dedupeKey)) return Effect.void;
    while (surfacedComputerControlDisclosures.size >= SURFACED_CONTROL_DISCLOSURES_MAX) {
      surfacedComputerControlDisclosures.delete(
        surfacedComputerControlDisclosures.keys().next().value!,
      );
    }
    surfacedComputerControlDisclosures.add(dedupeKey);
    const marker = stableGatewayDigest({
      kind: "computer-control-disclosure",
      threadId,
      turnId,
    });
    const createdAt = isoNow();
    return orchestrationEngine
      .dispatch({
        type: "thread.activity.append",
        commandId: CommandId.makeUnsafe(`agent:${marker}:computer-control-on`),
        threadId: ThreadId.makeUnsafe(threadId),
        activity: {
          id: EventId.makeUnsafe(`gateway:${marker}:computer-control-on`),
          tone: "info",
          kind: "computer.control-disclosure",
          summary: COMPUTER_CONTROL_ON_DISCLOSURE,
          payload: { disclosure: COMPUTER_CONTROL_ON_DISCLOSURE },
          turnId: turnId === null ? null : TurnId.makeUnsafe(turnId),
          createdAt,
        },
        createdAt,
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("agent gateway could not surface computer-control disclosure", {
            callerThreadId: threadId,
            error: errorText(error),
          }),
        ),
        Effect.asVoid,
      );
  };

  // One setup card per (thread, turn): an agent that hits a missing grant
  // typically retries the same tool several times in a row, and repeated cards
  // would bury the chat. The decider appends activities verbatim, so the dedupe
  // lives here.
  const surfacedComputerSetupPrompts = new Set<string>();
  const SURFACED_SETUP_PROMPTS_MAX = 512;
  const surfaceComputerSetupRequired = (input: {
    readonly toolName: string;
    readonly missing: readonly ComputerPermission[];
    readonly buildSignature?: ComputerBuildSignature;
    /** The app macOS holds responsible for the grants, when the desktop shell reported one. */
    readonly bundleId?: string;
    readonly context: ToolContext;
  }): Effect.Effect<void> => {
    const callerThreadId = input.context.callerThreadId;
    const callerTurnId = input.context.callerTurnId;
    // Keyed by which grants are missing as well as by the turn. One card per
    // turn is right for the same gap reported by ten calls; it was wrong for a
    // second, different gap discovered in the same turn — a run that lost
    // Accessibility after already reporting Screen Recording showed the user
    // one card naming the wrong permission and nothing about the other.
    const missingKey = [...input.missing].sort().join(",");
    const dedupeKey = `${callerThreadId}:${callerTurnId ?? "no-turn"}:${missingKey}`;
    if (surfacedComputerSetupPrompts.has(dedupeKey)) return Effect.void;
    // FIFO eviction, not a wholesale clear: clearing forgets every live turn's
    // dedupe key at once and would let each of them surface a duplicate card.
    while (surfacedComputerSetupPrompts.size >= SURFACED_SETUP_PROMPTS_MAX) {
      surfacedComputerSetupPrompts.delete(surfacedComputerSetupPrompts.keys().next().value!);
    }
    surfacedComputerSetupPrompts.add(dedupeKey);
    const marker = stableGatewayDigest({
      kind: "computer-setup-required",
      threadId: callerThreadId,
      turnId: callerTurnId,
      // Part of the identity for the same reason it is part of the dedupe key:
      // two cards naming different grants are two different cards, and sharing
      // one command id would make the second a replay of the first.
      missing: missingKey,
    });
    const createdAt = isoNow();
    return orchestrationEngine
      .dispatch({
        type: "thread.activity.append",
        commandId: CommandId.makeUnsafe(`agent:${marker}:computer-setup-required`),
        threadId: ThreadId.makeUnsafe(callerThreadId),
        activity: {
          id: EventId.makeUnsafe(`gateway:${marker}:computer-setup-required`),
          tone: "error",
          kind: COMPUTER_SETUP_REQUIRED_ACTIVITY_KIND,
          summary: "Computer control needs setup",
          // The grant names ride along so the card can say which permission is
          // missing rather than "a permission Moss needs"; an empty list is a
          // backend that refused without naming one, and the card falls back.
          // The build signature rides with them because on a locally built copy
          // the switch in System Settings can already be on — its grant pinned
          // to a binary a rebuild replaced — and the card has to say so.
          payload: {
            toolName: input.toolName,
            missing: [...input.missing],
            ...(input.buildSignature === undefined ? {} : { buildSignature: input.buildSignature }),
            ...(input.bundleId === undefined ? {} : { bundleId: input.bundleId }),
          } satisfies ComputerSetupRequiredPayload,
          turnId: callerTurnId === null ? null : TurnId.makeUnsafe(callerTurnId),
          createdAt,
        },
        createdAt,
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("agent gateway could not surface a computer setup prompt", {
            callerThreadId,
            toolName: input.toolName,
            error: errorText(error),
          }),
        ),
        Effect.asVoid,
      );
  };

  /**
   * The approval card for one Computer or Device consent prompt: routine task
   * consent, visible-use consent, or a single-call approval (clipboard reads).
   * Device names share this path because provider-native permission bridges
   * cannot see MCP calls and would otherwise let a mutating device action run
   * unasked.
   */
  const publishComputerApproval =
    (
      name: string,
      args: Record<string, unknown>,
      context: Parameters<NonNullable<AgentGatewayComputerToolsOptions["authorizeAction"]>>[2],
      approvalScope: "computer-task" | "computer-foreground" | "device-task" | undefined,
    ) =>
    async (requestId: string, decision?: ProviderApprovalDecision): Promise<void> => {
      const deviceTool = name.startsWith("device_");
      const createdAt = isoNow();
      const eventKey = `${requestId}:${decision === undefined ? "open" : "resolved"}`;
      await Effect.runPromise(
        orchestrationEngine.dispatch({
          type: "thread.activity.append",
          commandId: CommandId.makeUnsafe(eventKey),
          threadId: ThreadId.makeUnsafe(context.callerThreadId),
          activity: {
            id: EventId.makeUnsafe(eventKey),
            tone: "info",
            kind: decision === undefined ? "approval.requested" : "approval.resolved",
            summary:
              decision !== undefined
                ? `${deviceTool ? "Device" : "Computer"} approval resolved`
                : approvalScope === "computer-foreground"
                  ? "Show Computer on screen for this task"
                  : approvalScope === "device-task"
                    ? "Allow Device for this task"
                    : approvalScope === "computer-task"
                      ? "Allow Computer for this task"
                      : `${deviceTool ? "Device" : "Computer"} action needs approval`,
            payload: {
              requestId,
              requestKind: "tool",
              requestType: "tool",
              toolName: name,
              toolParamsDisplay: [...computerApprovalDisplayArgs(args)],
              sessionApprovalAvailable: false,
              ...(approvalScope !== undefined ? { approvalScope } : {}),
              ...(decision === undefined ? {} : { decision }),
            },
            turnId: context.callerTurnId ? TurnId.makeUnsafe(context.callerTurnId) : null,
            createdAt,
          },
          createdAt,
        }),
      );
    };

  /**
   * The Computer approval path, shared by the desktop tools, the
   * driver-backed `computer_browser_*` family, and the device family — same
   * capability, same task-scoped consent, same disclosure. Browser and device
   * names take task consent like every other mutating computer tool.
   */
  const authorizeComputerAction: NonNullable<
    AgentGatewayComputerToolsOptions["authorizeAction"]
  > = async (name, args, context, signal, consent) => {
    await Effect.runPromise(context.assertCallerTurnActive(), { signal });
    const caller = await Effect.runPromise(
      snapshotQuery.getThreadShellById(ThreadId.makeUnsafe(context.callerThreadId)),
      { signal },
    );
    if (Option.isNone(caller)) return false;
    const deviceTool = name.startsWith("device_");
    // Computer capability is issued only after task activation. Full
    // access already consents to routine desktop actions, including
    // foreground delivery; focus is not a second approval boundary.
    if (caller.value.runtimeMode === "full-access") {
      if (!deviceTool) {
        await Effect.runPromise(
          surfaceComputerControlDisclosure(context.callerThreadId, context.callerTurnId),
          { signal },
        ).catch(() => undefined);
      }
      return true;
    }
    const taskConsent = name !== "computer_read_clipboard" && context.callerTurnId !== null;
    // Settings › Computer use "always allowed": every target this call names
    // is an app the user pre-approved, so this one call runs without the turn
    // prompt. Nothing is granted to the turn — the next call to any other app
    // still asks — and the control disclosure is surfaced as usual.
    if (
      alwaysAllowedAppSkipsComputerPrompt({ name, callerTurnId: context.callerTurnId, consent })
    ) {
      await Effect.runPromise(
        surfaceComputerControlDisclosure(context.callerThreadId, context.callerTurnId),
        { signal },
      ).catch(() => undefined);
      return true;
    }
    const requestApproval = taskConsent
      ? computerApprovalGate.requestTask.bind(computerApprovalGate)
      : computerApprovalGate.request.bind(computerApprovalGate);
    const approved = await requestApproval({
      threadId: context.callerThreadId,
      turnId: context.callerTurnId ?? "",
      signal,
      publish: publishComputerApproval(
        name,
        args,
        context,
        taskConsent ? (deviceTool ? "device-task" : "computer-task") : undefined,
      ),
    });
    if (approved && !deviceTool) {
      await Effect.runPromise(
        surfaceComputerControlDisclosure(context.callerThreadId, context.callerTurnId),
        { signal },
      ).catch(() => undefined);
    }
    return approved;
  };

  const {
    resolveForegroundAuthorization: resolveComputerForegroundAuthorization,
    requestForegroundConsent: requestComputerForegroundConsent,
  } = makeComputerForegroundConsent({
    gate: computerApprovalGate,
    loadMessages: async (threadId) => {
      const detail = await Effect.runPromise(
        snapshotQuery.getThreadDetailById(ThreadId.makeUnsafe(threadId)),
      );
      return Option.isNone(detail) ? undefined : detail.value.messages;
    },
    knownAppNames: () => computerService?.manager.observedAppNames() ?? [],
    publish: (name, args, context) =>
      publishComputerApproval(name, args, context, "computer-foreground"),
  });

  const resolveComputerSpaceDesignation: NonNullable<
    AgentGatewayComputerToolsOptions["resolveSpaceDesignation"]
  > = async (context) => {
    const detail = await Effect.runPromise(
      snapshotQuery.getThreadDetailById(ThreadId.makeUnsafe(context.callerThreadId)),
    );
    return Option.isNone(detail) ? [] : computerSpaceDesignationForMessages(detail.value.messages);
  };

  // Construct the browser family once so help reads the same conditional
  // catalog the gateway exposes; a desktop-only backend has no browser entries.
  const computerBrowserTools =
    computerService?.supported === true && computerService.manager.supportsBrowser
      ? makeAgentGatewayComputerBrowserTools({
          manager: computerService.manager,
          authorizeAction: authorizeComputerAction,
          resolveForegroundAuthorization: resolveComputerForegroundAuthorization,
          requestForegroundConsent: requestComputerForegroundConsent,
          resolveWorkspaceRoot,
        })
      : [];

  const kanbanTools = makeAgentGatewayKanbanTools({
    snapshotQuery,
    workspacePaths: {
      homeDir: serverConfig.homeDir,
      chatWorkspaceRoot: serverConfig.chatWorkspaceRoot,
    },
    helpers: {
      // Move-card re-reads and live-checks the target shell itself, so the
      // plain loader is correct for every column.
      requireThreadShell,
      assertCallerMayDriveThread,
      runCreateThreads,
      startTurn: ({ threadId, message, dispatchMode, runtimeMode, interactionMode }) => {
        const suffix = randomUUID();
        return orchestrationEngine
          .dispatch({
            type: "thread.turn.start",
            commandId: CommandId.makeUnsafe(`agent:${suffix}:kanban-move`),
            threadId: ThreadId.makeUnsafe(threadId),
            message: {
              messageId: MessageId.makeUnsafe(`agent:${suffix}:message`),
              role: "user",
              text: message,
              attachments: [],
            },
            dispatchMode,
            dispatchOrigin: "agent",
            runtimeMode,
            interactionMode,
            createdAt: isoNow(),
          })
          .pipe(Effect.mapError((error) => new ToolInputError(errorText(error))));
      },
      interruptTurn: ({ threadId }) => {
        const suffix = randomUUID();
        return orchestrationEngine
          .dispatch({
            type: "thread.turn.interrupt",
            commandId: CommandId.makeUnsafe(`agent:${suffix}:kanban-interrupt`),
            threadId: ThreadId.makeUnsafe(threadId),
            createdAt: isoNow(),
          })
          .pipe(
            Effect.map((eventSequence) => ({ sequence: eventSequence.sequence })),
            Effect.mapError((error) => new ToolInputError(errorText(error))),
          );
      },
      // Draft creation mirrors the creation saga's thread.create dispatch but
      // starts no turn, so the thread lands in the Draft column. No worktree
      // setup runs: drafts are local threads until a move dispatches them.
      createDraftThread: ({
        title,
        projectId,
        modelSelection,
        runtimeMode,
        interactionMode,
        sourceThreadId,
        sourceTurnId,
      }) => {
        const threadId = ThreadId.makeUnsafe(randomUUID());
        return orchestrationEngine
          .dispatch({
            type: "thread.create",
            commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:kanban-draft`),
            threadId,
            projectId: ProjectId.makeUnsafe(projectId),
            title,
            modelSelection,
            runtimeMode,
            interactionMode,
            envMode: "local",
            branch: null,
            worktreePath: null,
            creationSource: "moss_mcp",
            sourceThreadId: ThreadId.makeUnsafe(sourceThreadId),
            ...(sourceTurnId !== null ? { sourceTurnId: TurnId.makeUnsafe(sourceTurnId) } : {}),
            createdAt: isoNow(),
          })
          .pipe(
            Effect.map(() => ({ threadId: String(threadId) })),
            Effect.mapError((error) => new ToolInputError(errorText(error))),
          );
      },
      // Card metadata patch for the update/goal tools — mirrors setThreadTitle.
      updateThreadMeta: ({ threadId, title, notes, goal }) =>
        orchestrationEngine
          .dispatch({
            type: "thread.meta.update",
            commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:kanban-update`),
            threadId: ThreadId.makeUnsafe(threadId),
            ...(title !== undefined ? { title } : {}),
            ...(notes !== undefined ? { notes } : {}),
            ...(goal !== undefined ? { goal } : {}),
          })
          .pipe(
            Effect.asVoid,
            Effect.mapError((error) => new ToolInputError(errorText(error))),
          ),
      deleteThread: ({ threadId }) =>
        orchestrationEngine
          .dispatch({
            type: "thread.delete",
            commandId: CommandId.makeUnsafe(`agent:${randomUUID()}:kanban-delete`),
            threadId: ThreadId.makeUnsafe(threadId),
          })
          .pipe(
            Effect.asVoid,
            Effect.mapError((error) => new ToolInputError(errorText(error))),
          ),
    },
  });

  const todoTools = makeAgentGatewayTodoTools({
    todos: todoService,
    snapshotQuery,
    workspacePaths: {
      homeDir: serverConfig.homeDir,
      chatWorkspaceRoot: serverConfig.chatWorkspaceRoot,
    },
    requireThreadShell,
  });

  const inlineVisualTools = isServerBetaFeatureEnabled(INLINE_VISUALS_BETA_FEATURE)
    ? makeAgentGatewayInlineVisualTools({
        attachmentsDir: serverConfig.attachmentsDir,
        appendVisualActivity: ({ threadId, turnId, digest, payload }) => {
          const createdAt = isoNow();
          return orchestrationEngine
            .dispatch({
              type: "thread.activity.append",
              commandId: CommandId.makeUnsafe(`agent:${digest}:inline-visual`),
              threadId: ThreadId.makeUnsafe(threadId),
              activity: {
                id: EventId.makeUnsafe(`gateway:${digest}:inline-visual`),
                tone: "info",
                kind: INLINE_VISUAL_ACTIVITY_KIND,
                summary: `Visual: ${payload.title}`,
                payload: { ...payload, format: payload.format ?? "html" },
                turnId: TurnId.makeUnsafe(turnId),
                createdAt,
              },
              createdAt,
            })
            .pipe(
              Effect.asVoid,
              Effect.catchTag("OrchestrationCommandIdentityCollisionError", () => Effect.void),
            );
        },
      })
    : [];

  const catalog: ReadonlyArray<ToolEntry> = [
    ...(roomRuntime ? makeMossbotRoomTools(roomRuntime) : []),
    ...(pagesService
      ? makePageTools({
          pages: pagesService,
          drafts: pageDraftsService,
          realtime: pageRealtimeService,
        })
      : []),
    ...(pageDraftsService
      ? makePageDraftTools({
          drafts: pageDraftsService,
          pages: pagesService,
          realtime: pageRealtimeService,
        })
      : []),
    ...(pageAppsService
      ? makePageAppTools({
          apps: pageAppsService,
          recordActivity: (context, activity) => {
            const id = `agent:${randomUUID()}:page-app`;
            const createdAt = isoNow();
            return orchestrationEngine
              .dispatch({
                type: "thread.activity.append",
                commandId: CommandId.makeUnsafe(id),
                threadId: ThreadId.makeUnsafe(context.callerThreadId),
                createdAt,
                activity: {
                  id: EventId.makeUnsafe(id),
                  tone: "info",
                  kind: activity.kind,
                  summary: activity.summary,
                  payload: activity.payload,
                  turnId: context.callerTurnId ? TurnId.makeUnsafe(context.callerTurnId) : null,
                  createdAt,
                },
              })
              .pipe(Effect.asVoid);
          },
        })
      : []),
    ...(pagesService && pageAppsService && pageDraftsService
      ? [
          makePageVisualizeTool({
            pages: pagesService,
            apps: pageAppsService,
            drafts: pageDraftsService,
          }),
        ]
      : []),
    ...(pageTypesService
      ? makePageTypeTools({
          types: pageTypesService,
          ...(pageAppsService ? { apps: pageAppsService } : {}),
        })
      : []),
    ...(pageTypesService ? makeDesignTools({ types: pageTypesService }) : []),
    ...(pageTypesService
      ? makeSlidesTools({
          types: pageTypesService,
          ...(pageDraftsService ? { drafts: pageDraftsService } : {}),
          resolveWorkspaceRoot,
          // The chat draws each deck and exported file as a card from these activities.
          recordActivity: (context, activity) => {
            const id = `agent:${randomUUID()}:slides`;
            const createdAt = isoNow();
            return orchestrationEngine
              .dispatch({
                type: "thread.activity.append",
                commandId: CommandId.makeUnsafe(id),
                threadId: ThreadId.makeUnsafe(context.callerThreadId),
                createdAt,
                activity: {
                  id: EventId.makeUnsafe(id),
                  tone: "info",
                  kind: activity.kind,
                  summary: activity.summary,
                  payload: activity.payload,
                  turnId: context.callerTurnId ? TurnId.makeUnsafe(context.callerTurnId) : null,
                  createdAt,
                },
              })
              .pipe(Effect.asVoid);
          },
        })
      : []),
    ...readTools,
    ...diagnosticTools,
    createThreads,
    createThread,
    sendMessage,
    interruptThread,
    setThreadTitle,
    setThreadPullRequest,
    unlinkThreadPullRequest,
    setThreadArchived,
    setThreadGoal,
    ...automationTools,
    ...browserTools,
    ...kanbanTools,
    ...mediaTools,
    makeAgentGatewayOpenUIReferenceTool(),
    makeAgentGatewayVisualGuideTool(),
    makeAgentGatewayWrapUpTool(),
    ...makeAgentGatewayThemeTools({
      settings: serverSettings,
      requireThreadShell,
      themeImagesDir: themeImagesDir(serverConfig.stateDir),
    }),
    ...(mcpApps === undefined ? [] : [makeReadWidgetContextTool(mcpApps)]),
    ...inlineVisualTools,
    ...(htmlRender === undefined
      ? []
      : [
          ...makeAgentGatewayHtmlRenderTools({
            htmlRender,
            orchestrationEngine,
            resolveWorkspaceRoot,
            hasSurface: snapshotQuery.hasHtmlRenderSurface,
          }),
          // Photos exist for html_render pages, so they ship only beside it. Wikimedia
          // is blocked in mainland China, so a phone (CN) account is never offered them;
          // the same local check gates the CN connectors.
          makeAgentGatewayPlacePhotoTool({
            available: () =>
              accountLane(mediaPhoneAccount).pipe(Effect.map((lane) => lane === "global")),
          }),
        ]),
    // Same switch as the todo.* RPCs: a build without Tasks offers agents no to-do tools.
    ...(isServerBetaFeatureEnabled("tasks") ? todoTools : []),
    ...(secretRequests === undefined ? [] : makeAgentGatewaySecretRequestTools({ secretRequests })),
    ...(agentFeedback === undefined ? [] : [makeAgentGatewayAgentFeedbackTool({ agentFeedback })]),
    // Same switch as the chat's @devs: a build without developer reports offers no drafts.
    ...(MOSS_DEVS_REPORTS_ENABLED
      ? [makeAgentGatewayDevsReportDraftTool({ orchestrationEngine })]
      : []),
    ...makeAgentGatewayPluginSuggestionTools({
      mcpConnectors,
      orchestrationEngine,
      serverSettings,
      readAccountRegion: () => accountLane(mediaPhoneAccount),
    }),
    ...(deviceService?.supported === true
      ? makeAgentGatewayDeviceTools({
          manager: deviceService.manager,
          authorizeAction: authorizeComputerAction,
        })
      : []),
    ...(computerService?.supported === true
      ? makeAgentGatewayComputerTools({
          manager: computerService.manager,
          resolveWorkspaceRoot,
          onSetupRequired: surfaceComputerSetupRequired,
          authorizeAction: authorizeComputerAction,
          resolveForegroundAuthorization: resolveComputerForegroundAuthorization,
          requestForegroundConsent: requestComputerForegroundConsent,
          resolveSpaceDesignation: resolveComputerSpaceDesignation,
          relatedTools: computerBrowserTools,
        })
      : []),
    ...computerBrowserTools,
    // Group tools are Beta-only: Stable does not offer them to agents at all.
    ...(isServerGroupsEnabled() ? [...projectAgentTools, ...(hubGateway?.tools ?? [])] : []),
  ];
  // Settings › 插件 › 应用: a Moss app the person turned off takes its tools
  // out of every agent's catalog (and refuses calls by name).
  const tools = gateToolsByMossApp(
    catalog,
    serverSettings.getSettings.pipe(Effect.map((settings) => settings.apps.disabled)),
  );

  // The computer family by name, read off the unfiltered catalog above: a
  // caller whose session was never granted computer control still gets a
  // capability_denied (and the denial card) when it calls one of these by
  // name, even though tools/list never advertised them to it.
  const computerToolNames = new Set(
    tools
      .filter((tool) => tool.requiredCapability === COMPUTER_CONTROL_CAPABILITY)
      .map((tool) => tool.definition.name),
  );

  const handleMcpPost = makeAgentGatewayMcpTransport({
    credentials,
    snapshotQuery,
    tools,
    ...(mcpApps === undefined
      ? {}
      : {
          resources: mcpApps.gatewayResources,
          onUiToolResult: (call) =>
            mcpApps.captureProxyCall({
              threadId: call.callerThreadId,
              server: MOSS_MCP_SERVER_NAME,
              toolName: call.toolName,
              arguments: call.arguments,
              ...(call.callIdHint !== undefined ? { callIdHint: call.callIdHint } : {}),
              result: { ...call.result },
            }),
        }),
    onCapabilityDenied: surfaceCapabilityDenial,
    // Namespace-insensitive: a session that never saw the catalog reaches
    // for prefixed spellings (moss_computer_click,
    // mcp__moss__computer_click). Those must deny with the card, never die
    // as Unknown-tool. The exact set stays as a backstop for any catalog
    // computer name outside the static family list.
    isComputerToolName: (toolName) =>
      computerToolNames.has(toolName) || isMossComputerToolFamilyName(toolName),
    computerControlCapability: COMPUTER_CONTROL_CAPABILITY,
    instructions: AGENT_GATEWAY_INSTRUCTIONS,
    requireThreadShell,
  });
  if (mcpApps !== undefined) {
    registerGatewayWithMcpApps({
      service: mcpApps,
      tools,
      handleMcpPost,
      credentials,
      snapshotQuery,
    });
  }

  return {
    handleMcpPost,
  } satisfies AgentGatewayShape;
});

export const AgentGatewayLive = Layer.effect(AgentGateway, makeAgentGateway);
