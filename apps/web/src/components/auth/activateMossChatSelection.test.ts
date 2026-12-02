import { QueryClient } from "@tanstack/react-query";
import {
  ProviderInstanceId,
  ProjectId,
  ThreadId,
  type MossAccountSessionId,
  type MossAccountUserId,
} from "@moss/contracts";
import { beforeEach, describe, expect, it } from "vitest";

import { useComposerDraftStore } from "~/composerDraftStore";
import { serverQueryKeys } from "~/lib/serverReactQuery";
import {
  serverMossAccountSessionQueryOptions,
  serverMossCloudAccountStateQueryOptions,
  serverMossEnterpriseKeyStateQueryOptions,
  serverMossPayQuotaQueryOptions,
} from "./mossServerReactQuery";
import {
  activateMossChatSelection,
  MOSS_IMMEDIATE_MODEL_SELECTION,
} from "./activateMossChatSelection";

function resetComposerDraftStore() {
  useComposerDraftStore.setState({
    draftsByThreadId: {},
    draftThreadsByThreadId: {},
    projectDraftThreadIdByProjectId: {},
    stickyModelSelectionByProvider: {},
    stickyActiveProvider: null,
  });
}

describe("activateMossChatSelection", () => {
  beforeEach(resetComposerDraftStore);

  it("uses the cheapest light model (GPT-6 Luna) as the immediate post-login model", () => {
    expect(MOSS_IMMEDIATE_MODEL_SELECTION).toEqual({
      provider: "codex",
      instanceId: "codex_moss",
      model: "gpt-6-luna",
    });
  });

  it("snaps a foreign Moss selection onto the CN allowlist", () => {
    const queryClient = new QueryClient();
    const threadId = ThreadId.makeUnsafe("draft-remap-cn-allowlist");
    const store = useComposerDraftStore.getState();
    store.registerDraftThread(threadId, {
      projectId: ProjectId.makeUnsafe("project-remap-cn-allowlist"),
    });
    queryClient.setQueryData(serverQueryKeys.settings(), {
      textGenerationModelSelection: {
        provider: "codex",
        instanceId: "codex_moss",
        model: "gpt-5.6-luna",
      },
      providerInstances: {
        codex_moss: {
          driver: "codex",
          enabled: true,
          config: {
            modelAllowlist: ["deepseek-v4-pro", "glm-5.3"],
          },
        },
      },
    });

    expect(activateMossChatSelection(queryClient)).toBe(true);
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex_moss).toEqual({
      provider: "codex",
      instanceId: "codex_moss",
      model: "deepseek-v4-pro",
    });
  });

  it.each([
    { model: "gpt-5.6-luna", expected: "gpt-6-luna" },
    { model: "gpt-5.6-terra", expected: "gpt-6-luna" },
    { model: "gpt-5.5", expected: "gpt-6.2-astra" },
  ])("resolves the persisted Moss selection $model to $expected", ({ model, expected }) => {
    const queryClient = new QueryClient();
    const threadId = ThreadId.makeUnsafe("draft-remap-luna-moss-selection");
    const store = useComposerDraftStore.getState();
    store.registerDraftThread(threadId, {
      projectId: ProjectId.makeUnsafe("project-remap-luna-moss-selection"),
    });
    queryClient.setQueryData(serverQueryKeys.settings(), {
      textGenerationModelSelection: {
        provider: "codex",
        instanceId: "codex_moss",
        model,
      },
    });

    expect(activateMossChatSelection(queryClient, undefined, { lane: "global" })).toBe(true);
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex_moss).toEqual({
      provider: "codex",
      instanceId: "codex_moss",
      model: expected,
    });
  });

  it("never picks an overseas-only model when the account lane is unknown", () => {
    const queryClient = new QueryClient();
    const threadId = ThreadId.makeUnsafe("draft-unknown-lane-moss-selection");
    const store = useComposerDraftStore.getState();
    store.registerDraftThread(threadId, {
      projectId: ProjectId.makeUnsafe("project-unknown-lane-moss-selection"),
    });
    queryClient.setQueryData(serverQueryKeys.settings(), {
      textGenerationModelSelection: {
        provider: "codex",
        instanceId: "codex_moss",
        model: "gpt-6-luna",
      },
    });

    expect(activateMossChatSelection(queryClient)).toBe(true);
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex_moss).toEqual({
      provider: "codex",
      instanceId: "codex_moss",
      model: "deepseek-v4.1-flash",
    });
  });

  it("activates the synchronized server selection and preserves draft content", () => {
    const queryClient = new QueryClient();
    const threadId = ThreadId.makeUnsafe("draft-synchronized-moss-selection");
    const store = useComposerDraftStore.getState();
    store.registerDraftThread(threadId, {
      projectId: ProjectId.makeUnsafe("project-synchronized-moss-selection"),
    });
    store.setPrompt(threadId, "keep this prompt");
    store.setModelSelection(threadId, {
      provider: "codex",
      instanceId: ProviderInstanceId.makeUnsafe("codex"),
      model: "gpt-5.4",
    });
    queryClient.setQueryData(serverQueryKeys.settings(), {
      textGenerationModelSelection: {
        provider: "codex",
        instanceId: "codex_moss",
        model: "gpt-5.5",
      },
    });

    expect(activateMossChatSelection(queryClient)).toBe(true);
    expect(useComposerDraftStore.getState().draftsByThreadId[threadId]).toMatchObject({
      prompt: "keep this prompt",
      activeProvider: "codex_moss",
    });
  });

  it("silently resolves a free account flagship login selection to vendor light or lane default and respects disabled defaults", () => {
    const queryClient = new QueryClient();
    const threadId = ThreadId.makeUnsafe("draft-free-login-selection");
    const store = useComposerDraftStore.getState();
    store.registerDraftThread(threadId, {
      projectId: ProjectId.makeUnsafe("project-free-login-selection"),
    });
    queryClient.setQueryData(serverQueryKeys.settings(), {
      textGenerationModelSelection: {
        provider: "codex",
        instanceId: "codex_moss",
        model: "deepseek-v4-pro",
      },
      providerInstances: {
        codex_moss: {
          driver: "codex",
          enabled: true,
          config: {
            realm: "cn",
            modelAllowlist: ["deepseek-v4-pro", "deepseek-v4.1-flash", "glm-5.3"],
          },
        },
      },
    });

    expect(activateMossChatSelection(queryClient, undefined, { isFreeAccount: true })).toBe(true);
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex_moss).toEqual({
      provider: "codex",
      instanceId: "codex_moss",
      model: "deepseek-v4.1-flash",
    });

    // Disabled default (gpt-6-luna absent from gateway allowlist) falls to next enabled light model.
    queryClient.setQueryData(serverQueryKeys.settings(), {
      textGenerationModelSelection: {
        provider: "codex",
        instanceId: "codex_moss",
        model: "gpt-6-luna",
      },
      providerInstances: {
        codex_moss: {
          driver: "codex",
          enabled: true,
          config: {
            realm: "global",
            modelAllowlist: ["gpt-6.2-astra", "deepseek-v4.1-flash", "glm-5.3-flash"],
          },
        },
      },
    });
    expect(activateMossChatSelection(queryClient, undefined, { isFreeAccount: true })).toBe(true);
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex_moss).toEqual({
      provider: "codex",
      instanceId: "codex_moss",
      model: "deepseek-v4.1-flash",
    });
  });

  it("never leaks a previous free account's cached quota into a different signed-in or enterprise account", () => {
    const queryClient = new QueryClient();
    const threadId = ThreadId.makeUnsafe("draft-cross-account-isolation");
    const store = useComposerDraftStore.getState();
    store.registerDraftThread(threadId, {
      projectId: ProjectId.makeUnsafe("project-cross-account-isolation"),
    });
    const staleFreeIdentity = "phone:user-free:session-free";
    queryClient.setQueryData(
      serverMossPayQuotaQueryOptions({ enabled: true, accountIdentity: staleFreeIdentity })
        .queryKey,
      { isFreeAccount: true, accountLane: "cn" } as never,
    );
    queryClient.setQueryData(serverMossAccountSessionQueryOptions().queryKey, {
      configured: true,
      aliyunSmsConfigured: true,
      smsProvider: "aliyun",
      authenticated: true,
      activeRealm: "cn",
      session: {
        id: "session-paid" as MossAccountSessionId,
        user: {
          id: "user-paid" as MossAccountUserId,
          phoneNumber: "+8613800000001",
          displayName: "Paid",
          role: "member",
          status: "active",
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          lastLoginAt: "2026-12-01T00:00:00.000Z",
        },
        createdAt: "2026-12-01T00:00:00.000Z",
        expiresAt: "2026-12-08T00:00:00.000Z",
        lastSeenAt: "2026-12-01T00:00:00.000Z",
      },
    });
    queryClient.setQueryData(serverMossCloudAccountStateQueryOptions().queryKey, {
      configured: true,
      authenticated: false,
      activeRealm: "cn",
      account: null,
      session: null,
      emailVerificationRequired: false,
      modelGatewayConfigured: true,
      authProvider: "supabase_google",
    });
    queryClient.setQueryData(serverQueryKeys.settings(), {
      textGenerationModelSelection: {
        provider: "codex",
        instanceId: "codex_moss",
        model: "deepseek-v4-pro",
      },
      providerInstances: {
        codex_moss: {
          driver: "codex",
          enabled: true,
          config: {
            realm: "cn",
            modelAllowlist: ["deepseek-v4-pro", "deepseek-v4.1-flash"],
          },
        },
      },
    });

    expect(activateMossChatSelection(queryClient)).toBe(true);
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex_moss).toEqual({
      provider: "codex",
      instanceId: "codex_moss",
      model: "deepseek-v4-pro",
    });

    // Active enterprise key overrides even a same-account free quota and preserves enterprise lane.
    queryClient.setQueryData(
      serverMossPayQuotaQueryOptions({
        enabled: true,
        accountIdentity: "phone:user-paid:session-paid",
      }).queryKey,
      { isFreeAccount: true, accountLane: "cn" } as never,
    );
    queryClient.setQueryData(serverMossEnterpriseKeyStateQueryOptions().queryKey, {
      configured: true,
      authenticated: true,
      active: true,
      keyPrefix: "moss_ent_",
      modelCount: 14,
      verifiedAt: "2026-12-01T00:00:00.000Z",
    });
    queryClient.setQueryData(serverQueryKeys.settings(), {
      textGenerationModelSelection: {
        provider: "codex",
        instanceId: "codex_moss",
        model: "gpt-6.2-astra",
      },
      providerInstances: {
        codex_moss: {
          driver: "codex",
          enabled: true,
          config: {
            realm: "enterprise",
            modelAllowlist: ["gpt-6.2-astra", "gpt-6-luna"],
          },
        },
      },
    });
    expect(activateMossChatSelection(queryClient)).toBe(true);
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex_moss).toEqual({
      provider: "codex",
      instanceId: "codex_moss",
      model: "gpt-6.2-astra",
    });
  });
});
