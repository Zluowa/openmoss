import type { ModelSelection } from "@moss/contracts";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";

import { resolveNewConversationDefaultModelSelection, useAppSettings } from "~/appSettings";
import { useProviderStatusesForLocalConfig } from "~/hooks/useProviderStatusesForLocalConfig";
import { useScratchComposerDraft } from "~/hooks/useScratchComposerDraft";
import { useScratchModelCatalog } from "~/hooks/useScratchModelCatalog";
import { buildModelSelection } from "~/providerModelOptions";
import { ComposerSendArrowIcon, PlusIcon } from "~/lib/icons";
import { resolveProviderSendAdmission } from "~/lib/providerAvailability";
import { localizeProviderSendBlockedReason } from "~/lib/providerUnavailablePresentation";
import { useTranslation } from "~/localization";
import type { Project } from "~/types";
import { ComposerPromptEditor, type ComposerPromptEditorHandle } from "../ComposerPromptEditor";
import { ScratchModelPickers } from "../chat/ScratchAgentControls";
import { Button } from "../ui/button";
import { MossImagesVoiceInput } from "./MossImagesVoiceInput";
import { useGT, T } from "gt-react";

/** The normal chat editor, CLI/model picker and voice controls in the Images layout. */
export function MossImagesComposer(props: {
  readonly project?: Project | undefined;
  readonly prompt: string;
  readonly isEditing: boolean;
  readonly busy: boolean;
  readonly canSend: boolean;
  readonly canAttach: boolean;
  readonly requireProviderAdmission?: boolean;
  /**
   * The page already tells the person to sign in: the reason the send is off is not repeated
   * under the composer (send stays off).
   */
  readonly hideUnavailableReason?: boolean;
  readonly onPromptChange: (value: string) => void;
  readonly onSend: (selection: ModelSelection) => void;
  readonly onSelectionChange?: (
    selection: ModelSelection,
    unavailableReason: string | null,
  ) => void;
  readonly onStop: () => void;
  readonly onAttach: () => void;
  readonly onPasteFiles: (files: readonly File[]) => void;
  readonly beforeEditor?: ReactNode;
  readonly attachments?: ReactNode;
  readonly notice?: ReactNode;
}) {
  const gt = useGT();

  const { settings } = useAppSettings();
  const { locale } = useTranslation();
  const draft = useScratchComposerDraft({
    defaultProvider: "codex",
    initialModelSelection: resolveNewConversationDefaultModelSelection(settings, "codex"),
    settings,
  });
  const providerStatuses = useProviderStatusesForLocalConfig();
  const catalog = useScratchModelCatalog({
    draft,
    providerStatuses,
    discoveryCwd: props.project?.cwd ?? null,
  });
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const [cursor, setCursor] = useState(0);
  const selection = useMemo(
    () =>
      buildModelSelection(
        draft.selectedProvider,
        draft.selectedModel ?? "",
        draft.selectedProviderModelOptions,
        draft.selectedModelSupportsAutoMode,
        { instanceId: draft.selectedProviderInstanceId },
      ),
    [
      draft.selectedProvider,
      draft.selectedModel,
      draft.selectedProviderModelOptions,
      draft.selectedModelSupportsAutoMode,
      draft.selectedProviderInstanceId,
    ],
  );
  const admission = resolveProviderSendAdmission(
    catalog.selectedProviderStatus,
    draft.selectedProviderInstanceId,
  );
  // The admission reason is English product truth; show it the way chat's send button does,
  // in the UI language and with what to do next (e.g. where to sign in).
  const unavailableReason = !draft.selectedModel
    ? gt(
        "This CLI has no models available yet. Open the model picker to refresh, or choose another connection.",
      )
    : props.requireProviderAdmission !== false && admission.state === "blocked"
      ? localizeProviderSendBlockedReason(locale, {
          provider: selection.provider,
          status: catalog.selectedProviderStatus,
          unavailableReason: admission.unavailableReason ?? "",
        })
      : null;
  useEffect(() => {
    props.onSelectionChange?.(selection, unavailableReason);
  }, [props.onSelectionChange, selection, unavailableReason]);
  const send = () => {
    if (props.busy || !props.canSend || !draft.selectedModel || unavailableReason) return;
    props.onSend(selection);
  };
  const placeholder = props.isEditing
    ? gt("Describe how to change the current image")
    : gt("Describe the image to create");
  return (
    <form
      data-moss-images-composer-frame
      data-moss-composer-provider={selection.provider}
      data-moss-composer-provider-instance={selection.instanceId}
      className="mx-auto w-full max-w-[768px] rounded-composer border border-border/60 bg-surface p-2 shadow-sm"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      onPasteCapture={(event) => {
        const files = Array.from(event.clipboardData.items)
          .filter((item) => item.kind === "file")
          .flatMap((item) => {
            const file = item.getAsFile();
            return file ? [file] : [];
          });
        if (files.length) {
          event.preventDefault();
          event.stopPropagation();
          props.onPasteFiles(files);
        }
      }}
    >
      {props.beforeEditor}
      <div data-moss-images-composer className="px-1 pt-1.5 pb-1">
        <ComposerPromptEditor
          ref={editorRef}
          value={props.prompt}
          cursor={cursor}
          terminalContexts={[]}
          disabled={props.busy}
          placeholder={placeholder}
          ariaLabel={placeholder}
          onRemoveTerminalContext={() => {}}
          onChange={(value, nextCursor) => {
            setCursor(Math.min(nextCursor, 8_000));
            props.onPromptChange(value.slice(0, 8_000));
          }}
          onPaste={() => {}}
          onCommandKeyDown={(key, event) => {
            if (key !== "Enter" || event.shiftKey || isImeComposingKeyEvent(event)) return false;
            send();
            return true;
          }}
        />
      </div>
      {props.attachments}
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={gt("Add reference image")}
          disabled={!props.canAttach}
          onClick={props.onAttach}
        >
          <PlusIcon className="size-4" />
        </Button>
        <span className="flex-1" />
        <ScratchModelPickers
          variant="combined"
          draft={draft}
          catalog={catalog}
          providerStatuses={providerStatuses}
          prompt={props.prompt}
          onPromptChange={props.onPromptChange}
          onSelectionCommitted={() => editorRef.current?.focus()}
          disabled={props.busy}
        />
        <MossImagesVoiceInput
          project={props.project}
          scopeId={draft.scratchThreadId}
          selection={selection}
          disabled={props.busy}
          onTranscript={(text) =>
            props.onPromptChange([props.prompt, text].filter(Boolean).join(" ").slice(0, 8_000))
          }
        />
        {props.busy ? (
          <Button type="button" variant="ghost" size="sm" onClick={props.onStop}>
            <T>Stop waiting</T>
          </Button>
        ) : (
          <Button
            type="submit"
            variant="prominent"
            size="icon-sm"
            aria-label={props.isEditing ? gt("Edit image") : gt("Generate image")}
            data-moss-images-generate
            className="rounded-full"
            disabled={!props.canSend || !draft.selectedModel || Boolean(unavailableReason)}
          >
            <ComposerSendArrowIcon aria-hidden="true" className="size-5 shrink-0 translate-y-px" />
          </Button>
        )}
      </div>
      {unavailableReason && !props.hideUnavailableReason && (
        <p role="status" className="px-2 pt-2 text-ui-sm text-muted-foreground">
          {unavailableReason}
        </p>
      )}
      {props.notice}
    </form>
  );
}
