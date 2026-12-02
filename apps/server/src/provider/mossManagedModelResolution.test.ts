import { describe, expect, it } from "vitest";
import type { ModelSelection, ServerSettings } from "@moss/contracts";

import {
  resolveClaudeManagedRoleModels,
  resolveServerMossManagedModelSelection,
} from "./mossManagedModelResolution.ts";

function makeSettings(input: {
  readonly realm?: "cn" | "global" | "enterprise";
  readonly isFreeAccount?: boolean;
  readonly codexAllowlist?: string[];
  readonly claudeAllowlist?: string[];
}): Pick<ServerSettings, "providerInstances"> {
  return {
    providerInstances: {
      codex_moss: {
        driver: "codex",
        displayName: "Moss",
        enabled: true,
        config: {
          managed: true,
          ...(input.realm ? { realm: input.realm } : {}),
          ...(input.isFreeAccount !== undefined ? { isFreeAccount: input.isFreeAccount } : {}),
          ...(input.codexAllowlist ? { modelAllowlist: input.codexAllowlist } : {}),
        },
      },
      claude_moss: {
        driver: "claudeAgent",
        displayName: "Moss Claude",
        enabled: true,
        config: {
          managed: true,
          ...(input.realm ? { realm: input.realm } : {}),
          ...(input.isFreeAccount !== undefined ? { isFreeAccount: input.isFreeAccount } : {}),
          ...(input.claudeAllowlist ? { modelAllowlist: input.claudeAllowlist } : {}),
        },
      },
      opencode_moss: {
        driver: "opencode",
        displayName: "Moss",
        enabled: true,
        config: {
          managed: true,
          modelAllowlist: ["moss/deepseek-v4.1-flash", "moss/kimi-k3.1-pro"],
        },
      },
    },
  };
}

describe("resolveServerMossManagedModelSelection", () => {
  it("resolves automation and subagent flagship/dropped requests on Moss managed instances for free accounts", () => {
    const cnFree = makeSettings({ realm: "cn", isFreeAccount: true });
    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: {
          provider: "codex",
          instanceId: "codex_moss",
          model: "deepseek-v4-pro",
        } as ModelSelection,
        provider: "codex",
        instanceId: "codex_moss",
        instanceConfig: cnFree.providerInstances.codex_moss!.config,
        settings: cnFree,
      }),
    ).toMatchObject({
      provider: "codex",
      instanceId: "codex_moss",
      model: "deepseek-v4.1-flash",
    });

    // Subagent on opencode_moss inherits account tier + lane from codex_moss when absent on opencode_moss.
    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: {
          provider: "opencode",
          instanceId: "opencode_moss",
          model: "moss/kimi-k3",
        } as ModelSelection,
        provider: "opencode",
        instanceId: "opencode_moss",
        instanceConfig: cnFree.providerInstances.opencode_moss!.config,
        settings: cnFree,
      }),
    ).toMatchObject({
      provider: "opencode",
      instanceId: "opencode_moss",
      model: "moss/deepseek-v4.1-flash",
    });
  });

  it("resolves Claude Code aliases like opus and opus[1m] through the shared resolver", () => {
    const globalFree = makeSettings({ realm: "global", isFreeAccount: true });
    const globalPaid = makeSettings({ realm: "global", isFreeAccount: false });
    const cnFree = makeSettings({ realm: "cn", isFreeAccount: true });

    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: {
          provider: "claudeAgent",
          instanceId: "claude_moss",
          model: "opus",
        } as ModelSelection,
        provider: "claudeAgent",
        instanceId: "claude_moss",
        instanceConfig: globalFree.providerInstances.claude_moss!.config,
        settings: globalFree,
      })?.model,
    ).toBe("claude-sonnet-5-5");

    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: {
          provider: "claudeAgent",
          instanceId: "claude_moss",
          model: "opus[1m]",
        } as ModelSelection,
        provider: "claudeAgent",
        instanceId: "claude_moss",
        instanceConfig: globalFree.providerInstances.claude_moss!.config,
        settings: globalFree,
      })?.model,
    ).toBe("claude-sonnet-5-5");

    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: {
          provider: "claudeAgent",
          instanceId: "claude_moss",
          model: "opus",
        } as ModelSelection,
        provider: "claudeAgent",
        instanceId: "claude_moss",
        instanceConfig: globalPaid.providerInstances.claude_moss!.config,
        settings: globalPaid,
      })?.model,
    ).toBe("claude-opus-5-5");

    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: {
          provider: "claudeAgent",
          instanceId: "claude_moss",
          model: "opus",
        } as ModelSelection,
        provider: "claudeAgent",
        instanceId: "claude_moss",
        instanceConfig: cnFree.providerInstances.claude_moss!.config,
        settings: cnFree,
      })?.model,
    ).toBe("deepseek-v4.1-flash");
  });

  it("leaves non-Moss personal and BYOK selections untouched", () => {
    const personal: ModelSelection = {
      provider: "claudeAgent",
      instanceId: "claudeAgent" as never,
      model: "opus",
    };
    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: personal,
        provider: "claudeAgent",
        instanceId: "claudeAgent",
        instanceConfig: {},
      }),
    ).toBe(personal);
  });

  it("computes Claude managed role env models per lane and tier", () => {
    expect(
      resolveClaudeManagedRoleModels({
        realm: "global",
        isFreeAccount: true,
      }),
    ).toEqual({
      ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-sonnet-5-5",
      CLAUDE_CODE_SUBAGENT_MODEL: "claude-sonnet-5-5",
    });

    expect(
      resolveClaudeManagedRoleModels({
        realm: "global",
        isFreeAccount: false,
      }),
    ).toEqual({
      ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-sonnet-5-5",
      CLAUDE_CODE_SUBAGENT_MODEL: "claude-sonnet-5-5",
    });

    expect(
      resolveClaudeManagedRoleModels({
        realm: "cn",
        isFreeAccount: true,
      }),
    ).toEqual({
      ANTHROPIC_DEFAULT_OPUS_MODEL: "deepseek-v4.1-flash",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "deepseek-v4.1-flash",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "deepseek-v4.1-flash",
      CLAUDE_CODE_SUBAGENT_MODEL: "deepseek-v4.1-flash",
    });
  });
});
