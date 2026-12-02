import { describe, expect, it, vi } from "vitest";
import type { ModelSelection, ServerSettings } from "@moss/contracts";
import { Effect } from "effect";

import {
  resolveClaudeManagedRoleModels,
  resolveLiveMossManagedAccountContext,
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

  it("computes Claude managed role env models only for free accounts and never sets CLAUDE_CODE_SUBAGENT_MODEL", () => {
    expect(
      resolveClaudeManagedRoleModels({
        realm: "global",
        isFreeAccount: true,
      }),
    ).toEqual({
      ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-sonnet-5-5",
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
    });

    // Paid and enterprise accounts keep Claude Code's native subagent/alias behavior, identical to main.
    expect(
      resolveClaudeManagedRoleModels({
        realm: "global",
        isFreeAccount: false,
      }),
    ).toBeUndefined();

    expect(
      resolveClaudeManagedRoleModels({
        realm: "enterprise",
        isFreeAccount: false,
      }),
    ).toBeUndefined();

    expect(
      resolveClaudeManagedRoleModels({
        realm: "cn",
        isFreeAccount: false,
      }),
    ).toBeUndefined();
  });

  it("maps a free conversation's flagship model to that vendor's light model while keeping paid/enterprise flagships", () => {
    const cnFree = makeSettings({ realm: "cn", isFreeAccount: true });
    const globalPaid = makeSettings({ realm: "global", isFreeAccount: false });
    const enterprise = makeSettings({ realm: "enterprise", isFreeAccount: false });

    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: {
          provider: "claudeAgent",
          instanceId: "claude_moss",
          model: "glm-5.3",
        } as ModelSelection,
        provider: "claudeAgent",
        instanceId: "claude_moss",
        instanceConfig: cnFree.providerInstances.claude_moss!.config,
        settings: cnFree,
      })?.model,
    ).toBe("glm-5.3-flash");

    expect(
      resolveServerMossManagedModelSelection({
        modelSelection: {
          provider: "claudeAgent",
          instanceId: "claude_moss",
          model: "claude-opus-5-5",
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
          model: "claude-opus-5-5",
        } as ModelSelection,
        provider: "claudeAgent",
        instanceId: "claude_moss",
        instanceConfig: enterprise.providerInstances.claude_moss!.config,
        settings: enterprise,
      })?.model,
    ).toBe("claude-opus-5-5");
  });

  it("overrides stale saved isFreeAccount with live account tier and falls back safely on error", async () => {
    const staleFree = makeSettings({ realm: "cn", isFreeAccount: true });
    let liveFree = false;
    const getAccountTier = vi.fn(() =>
      Effect.succeed({
        isFreeAccount: liveFree,
        accountLane: "cn" as const,
      }),
    );

    const upgraded = await Effect.runPromise(
      resolveLiveMossManagedAccountContext({
        instanceId: "codex_moss",
        instanceConfig: staleFree.providerInstances.codex_moss!.config,
        settings: staleFree,
        mossPay: {
          getQuota: () => Effect.die("unused"),
          getAccountTier,
        },
      }),
    );
    expect(upgraded.isFreeAccount).toBe(false);
    expect(getAccountTier).toHaveBeenCalledTimes(1);

    // Mid-session lapse flips back to free even if saved settings were paid.
    const stalePaid = makeSettings({ realm: "global", isFreeAccount: false });
    liveFree = true;
    const lapsed = await Effect.runPromise(
      resolveLiveMossManagedAccountContext({
        instanceId: "claude_moss",
        instanceConfig: stalePaid.providerInstances.claude_moss!.config,
        settings: stalePaid,
        mossPay: {
          getQuota: () => Effect.die("unused"),
          getAccountTier,
        },
      }),
    );
    expect(lapsed.isFreeAccount).toBe(true);

    // Non-managed personal instances never query MossPayService.
    const personal = await Effect.runPromise(
      resolveLiveMossManagedAccountContext({
        instanceId: "codex",
        instanceConfig: {},
        settings: staleFree,
        mossPay: {
          getQuota: () => Effect.die("unused"),
          getAccountTier,
        },
      }),
    );
    expect(getAccountTier).toHaveBeenCalledTimes(2);
    expect(personal.isFreeAccount).toBe(true);

    // Failed live lookup falls back to saved settings.
    const fallback = await Effect.runPromise(
      resolveLiveMossManagedAccountContext({
        instanceId: "codex_moss",
        instanceConfig: staleFree.providerInstances.codex_moss!.config,
        settings: staleFree,
        mossPay: {
          getQuota: () => Effect.fail("offline" as never),
          getAccountTier: () => Effect.fail("offline" as never),
        },
      }),
    );
    expect(fallback.isFreeAccount).toBe(true);
  });
});
