import {
  PROVIDER_DISPLAY_NAMES,
  type ModelSelection,
  type ProviderKind,
  type ProviderStartOptions,
} from "@moss/contracts";
import {
  mergeProviderStartOptions,
  providerStartOptionsFromInstance,
  withServerSelectedAgentProgram,
  resolveModelSelectionInstanceId,
  resolveProviderInstance,
} from "@moss/shared/providerInstances";
import { Effect, Layer, Option } from "effect";

import { parseOpenCodeModelSlug } from "../../provider/opencodeRuntime.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { ServerConfig } from "../../config.ts";
import { makeCodexStateBindingSelection } from "../../provider/codexStateBinding.ts";
import { makeClaudeStateBindingSelection } from "../../provider/claudeStateBinding.ts";
import { TextGenerationError } from "../Errors.ts";
import * as TextGen from "../Services/TextGeneration.ts";
import * as Selection from "../textGenerationSelection.ts";
import { MossPayService } from "../../account/Services/MossPayService.ts";
import {
  resolveLiveMossManagedAccountContext,
  resolveServerMossManagedModelSelection,
} from "../../provider/mossManagedModelResolution.ts";
import { GitCore } from "../Services/GitCore.ts";
import { GitHubCli } from "../Services/GitHubCli.ts";

interface RoutableTextGenerationInput {
  readonly model?: string;
  readonly modelSelection?: ModelSelection;
  readonly providerOptions?: ProviderStartOptions;
  readonly cwd: string;
}

const makeProviderTextGeneration = Effect.gen(function* () {
  const claudeTextGeneration = yield* TextGen.ClaudeTextGeneration;
  const codexTextGeneration = yield* TextGen.CodexTextGeneration;
  const cursorTextGeneration = yield* TextGen.CursorTextGeneration;
  const openCodeTextGeneration = yield* TextGen.OpenCodeTextGeneration;
  const serverSettings = yield* ServerSettingsService;
  const mossPay = Option.getOrUndefined(yield* Effect.serviceOption(MossPayService));
  const serverConfig = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));
  const selectCodexState = yield* makeCodexStateBindingSelection({
    ...(serverConfig
      ? { stateDir: serverConfig.stateDir, runtimeHomePath: serverConfig.baseDir }
      : {}),
    readSettings: () => Effect.runSync(serverSettings.getSettings),
  });
  const selectClaudeState = yield* makeClaudeStateBindingSelection({
    ...(serverConfig ? { stateDir: serverConfig.stateDir } : {}),
    readSettings: () => Effect.runSync(serverSettings.getSettings),
  });
  const gitCore = yield* GitCore;
  const gitHubCli = yield* GitHubCli;

  // Optional style references must not block generation in empty/offline repositories.
  const readRepositoryWritingExamples = (cwd: string) =>
    Effect.all(
      {
        recentCommitSubjects: gitCore.listRecentCommits({ cwd, limit: 10 }).pipe(
          Effect.map(({ commits }) => commits.map((commit) => commit.subject)),
          Effect.catch(() => Effect.succeed([] as string[])),
          Effect.timeoutOption("3 seconds"),
          Effect.map(Option.getOrElse(() => [] as string[])),
        ),
        recentPrTitles: gitHubCli
          .withRead(
            gitHubCli.execute({
              cwd,
              args: ["pr", "list", "--state", "all", "--limit", "10", "--json", "title"],
              timeoutMs: 2500,
              maxBufferBytes: 16_000,
            }),
          )
          .pipe(
            Effect.map((result) => {
              try {
                const rows: unknown = JSON.parse(result.stdout);
                return Array.isArray(rows)
                  ? rows.flatMap((row: unknown) =>
                      typeof row === "object" &&
                      row !== null &&
                      "title" in row &&
                      typeof row.title === "string"
                        ? [row.title]
                        : [],
                    )
                  : [];
              } catch {
                return [];
              }
            }),
            Effect.catch(() => Effect.succeed([] as string[])),
            Effect.timeoutOption("3 seconds"),
            Effect.map(Option.getOrElse(() => [] as string[])),
          ),
      },
      { concurrency: "unbounded" },
    );

  const implementations = {
    claudeAgent: claudeTextGeneration,
    codex: codexTextGeneration,
    cursor: cursorTextGeneration,
    opencode: openCodeTextGeneration,
  } satisfies Record<Selection.GitTextGenerationProvider, TextGen.TextGenerationShape>;

  const implementationForDriver = (
    operation: TextGen.TextGenerationOperation,
    driver: ProviderKind,
  ): Effect.Effect<TextGen.TextGenerationShape, TextGenerationError> => {
    if (Selection.hasDedicatedTextGenerationProvider(driver)) {
      return Effect.succeed(implementations[driver]);
    }
    return Effect.fail(
      new TextGenerationError({
        operation,
        detail: `${PROVIDER_DISPLAY_NAMES[driver]} does not support Git text generation.`,
      }),
    );
  };

  const resolveRequestedProvider = (input: RoutableTextGenerationInput): ProviderKind =>
    input.modelSelection?.provider ??
    (parseOpenCodeModelSlug(input.model) !== null ? "opencode" : "codex");

  const resolveInvocation = <TInput extends RoutableTextGenerationInput>(
    operation: TextGen.TextGenerationOperation,
    input: TInput,
  ): Effect.Effect<
    { readonly implementation: TextGen.TextGenerationShape; readonly input: TInput },
    TextGenerationError
  > =>
    Effect.gen(function* () {
      const requestedProvider = resolveRequestedProvider(input);
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Failed to load provider instance settings.",
              cause,
            }),
        ),
      );

      // Composer predictions must stay on the chat's own provider instance, so
      // they never borrow the configured Git-writing fallback.
      const fallbackModelSelection =
        Selection.hasDedicatedTextGenerationProvider(requestedProvider) ||
        operation === "generateComposerPrediction"
          ? undefined
          : settings.textGenerationModelSelection;
      const selectedProvider = fallbackModelSelection?.provider ?? requestedProvider;
      if (!Selection.hasDedicatedTextGenerationProvider(selectedProvider)) {
        return yield* new TextGenerationError({
          operation,
          detail: `${PROVIDER_DISPLAY_NAMES[requestedProvider]} does not support Git text generation, and no supported fallback is enabled.`,
        });
      }

      const selectedModelSelection = fallbackModelSelection ?? input.modelSelection;
      const selectedInstanceId = selectedModelSelection
        ? resolveModelSelectionInstanceId(selectedModelSelection)
        : selectedProvider;
      const instance = resolveProviderInstance(settings, {
        instanceId: selectedInstanceId,
      });
      if (!instance) {
        return yield* new TextGenerationError({
          operation,
          detail: `No provider instance registered for id '${selectedInstanceId}'.`,
        });
      }
      if (!instance.enabled) {
        return yield* new TextGenerationError({
          operation,
          detail: `Provider instance '${instance.instanceId}' is disabled.`,
        });
      }

      const implementation = yield* implementationForDriver(operation, instance.driver);
      const rawRoutedSelection = selectedModelSelection
        ? ({
            ...selectedModelSelection,
            provider: instance.driver,
            instanceId: instance.instanceId,
          } as ModelSelection)
        : undefined;
      const accountContext = yield* resolveLiveMossManagedAccountContext({
        instanceId: instance.instanceId,
        instanceConfig: instance.config,
        settings,
        mossPay,
        serverSettings,
      });
      const routedSelection = resolveServerMossManagedModelSelection({
        modelSelection: rawRoutedSelection,
        provider: instance.driver,
        instanceId: instance.instanceId,
        instanceConfig: instance.config,
        settings,
        accountContext,
      });
      const providerOptions = yield* Effect.tryPromise({
        try: async () =>
          selectClaudeState(
            instance.instanceId,
            await selectCodexState(
              instance.instanceId,
              withServerSelectedAgentProgram(
                instance,
                mergeProviderStartOptions(
                  input.providerOptions,
                  providerStartOptionsFromInstance(instance),
                ),
              ),
            ),
          ),
        catch: (cause) =>
          new TextGenerationError({
            operation,
            detail: cause instanceof Error ? cause.message : "历史与账户目录无法验证，请检查设置。",
            cause,
          }),
      });
      const writingPreferences =
        operation === "generateCommitMessage" || operation === "generatePrContent"
          ? {
              style: settings.sourceControlWritingStyle,
              customInstructions: settings.sourceControlCustomInstructions,
              ...(settings.sourceControlWritingStyle === "repository"
                ? yield* readRepositoryWritingExamples(input.cwd)
                : { recentCommitSubjects: [], recentPrTitles: [] }),
            }
          : undefined;
      return {
        implementation,
        input: {
          ...input,
          ...(writingPreferences ? { writingPreferences } : {}),
          ...(selectedModelSelection ? { model: selectedModelSelection.model } : {}),
          ...(routedSelection ? { modelSelection: routedSelection } : {}),
          ...(providerOptions ? { providerOptions } : {}),
        },
      } as { readonly implementation: TextGen.TextGenerationShape; readonly input: TInput };
    });

  const dispatch = <TInput extends RoutableTextGenerationInput, TResult>(
    operation: TextGen.TextGenerationOperation,
    input: TInput,
    run: (
      service: TextGen.TextGenerationShape,
      routedInput: TInput,
    ) => Effect.Effect<TResult, TextGenerationError>,
  ) =>
    resolveInvocation(operation, input).pipe(
      Effect.flatMap(({ implementation, input: routedInput }) => run(implementation, routedInput)),
    );

  return {
    generateCommitMessage: (input) =>
      dispatch("generateCommitMessage", input, (service, routedInput) =>
        service.generateCommitMessage(routedInput),
      ),
    generatePrContent: (input) =>
      dispatch("generatePrContent", input, (service, routedInput) =>
        service.generatePrContent(routedInput),
      ),
    generateDiffSummary: (input) =>
      dispatch("generateDiffSummary", input, (service, routedInput) =>
        service.generateDiffSummary(routedInput),
      ),
    generateBranchName: (input) =>
      dispatch("generateBranchName", input, (service, routedInput) =>
        service.generateBranchName(routedInput),
      ),
    generateThreadTitle: (input) =>
      dispatch("generateThreadTitle", input, (service, routedInput) =>
        service.generateThreadTitle(routedInput),
      ),
    generateThreadRecap: (input) =>
      dispatch("generateThreadRecap", input, (service, routedInput) =>
        service.generateThreadRecap(routedInput),
      ),
    generateComposerPrediction: (input) =>
      dispatch("generateComposerPrediction", input, (service, routedInput) =>
        service.generateComposerPrediction(routedInput),
      ),
    // Routed exactly like the generation it answers for. A request that cannot even be
    // routed is left to the generation, which reports why, as before.
    getComposerPredictionSupport: (input) =>
      resolveInvocation("generateComposerPrediction", input).pipe(
        Effect.flatMap(({ implementation, input: routedInput }) =>
          implementation.getComposerPredictionSupport
            ? implementation.getComposerPredictionSupport(routedInput)
            : Effect.succeed<TextGen.IsolatedTextGenerationSupport>({ kind: "supported" }),
        ),
        Effect.orElseSucceed((): TextGen.IsolatedTextGenerationSupport => ({ kind: "supported" })),
      ),
    generateProjectDigest: (input) =>
      dispatch("generateProjectDigest", input, (service, routedInput) =>
        service.generateProjectDigest(routedInput),
      ),
    generateAutomationIntent: (input) =>
      dispatch("generateAutomationIntent", input, (service, routedInput) =>
        service.generateAutomationIntent(routedInput),
      ),
    evaluateAutomationCompletion: (input) =>
      dispatch("evaluateAutomationCompletion", input, (service, routedInput) =>
        service.evaluateAutomationCompletion(routedInput),
      ),
    generateBoardAssistLines: (input) =>
      dispatch("generateBoardAssistLines", input, (service, routedInput) =>
        service.generateBoardAssistLines
          ? service.generateBoardAssistLines(routedInput)
          : Effect.fail(
              new TextGenerationError({
                operation: "generateBoardAssistLines",
                detail: "Selected provider does not support board assist generation.",
              }),
            ),
      ),
  } satisfies TextGen.TextGenerationShape;
});

export const ProviderTextGenerationLive = Layer.effect(
  TextGen.TextGeneration,
  makeProviderTextGeneration,
);
