// FILE: useComposerVoiceController.ts
// Purpose: Own the composer voice-note state machine for recording, cancellation, and transcription.
// Layer: Chat composer hook
// Depends on: useVoiceRecorder, ChatView voice helper logic, and the native API voice endpoint.

import {
  type ProviderInstanceId,
  type ProviderKind,
  type ServerProviderStatus,
  type ThreadId,
} from "@moss/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useMossSignInState } from "../auth/useMossGatewayUnreachable";
import type { Project } from "../../types";
import {
  formatVoiceRecordingDuration,
  isVoiceRecordingCancelledError,
  useVoiceRecorder,
} from "../../lib/voiceRecorder";
import { readNativeApi } from "../../nativeApi";
import type { RefreshProviderStatusesNow } from "../../hooks/useProviderStatusRefresh";
import { toastManager, reportToastIssue } from "../ui/toast";
import { diagnosticIssueReason } from "../../lib/rendererErrorDiagnostics";
import {
  deriveComposerVoiceState,
  describeVoiceRecordingStartError,
  isVoiceAuthExpiredMessage,
  sanitizeVoiceErrorMessage,
} from "../ChatView.logic";
import { describeVoiceTranscriptionFailure } from "./voiceTranscriptionErrorPresentation";
import { useGT, msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface ComposerVoiceFailureCopy {
  transcriptionFailedTitle: string;
  fallbackDescription: string;
  authExpiredTitle: string;
  authExpiredDescription: string;
  refreshActionLabel: string;
}

interface ComposerVoiceGuardDetails {
  readonly [key: string]: unknown;
}

export interface UseComposerVoiceControllerOptions {
  activeProject: Project | undefined;
  activeThreadId: ThreadId | null;
  threadId: ThreadId;
  selectedProvider: ProviderKind;
  selectedProviderInstanceId: ProviderInstanceId;
  voiceProviderInstanceId: ProviderInstanceId;
  activeProviderStatus: ServerProviderStatus | null;
  pendingUserInputCount: number;
  onTranscriptReady: (transcript: string) => void;
  refreshVoiceStatus: RefreshProviderStatusesNow;
  actionArmDelayMs?: number;
  /** UI locale for the default failure copy (zh locales get Chinese copy). */
  locale?: string;
  failureCopy?: Partial<ComposerVoiceFailureCopy>;
  onGuardWarning?: (message: string, details: ComposerVoiceGuardDetails) => void;
}

export interface UseComposerVoiceControllerResult {
  isVoiceRecording: boolean;
  // The microphone is opening; nothing is recording yet.
  isVoiceStarting: boolean;
  // Recording, but the device has not delivered real audio yet.
  isVoiceWaitingForAudio: boolean;
  isVoiceTranscribing: boolean;
  voiceWaveformLevels: readonly number[];
  voiceRecordingDurationLabel: string;
  showVoiceNotesControl: boolean;
  startComposerVoiceRecording: () => Promise<void>;
  // Resolves true only when a current transcript reached onTranscriptReady.
  submitComposerVoiceRecording: () => Promise<boolean>;
  cancelComposerVoiceRecording: () => void;
}

const DEFAULT_FAILURE_COPY: ComposerVoiceFailureCopy = {
  transcriptionFailedTitle: m(msg("Voice transcription failed")),
  fallbackDescription: m(msg("The voice note could not be transcribed.")),
  authExpiredTitle: m(msg("Sign in to ChatGPT again")),
  authExpiredDescription: m(
    msg(
      "Voice transcription uses your ChatGPT session in Codex. That session was rejected, so sign in again there and retry.",
    ),
  ),
  refreshActionLabel: m(msg("Refresh status")),
};

// Keeps the async transcription lifecycle out of ChatView so the component can stay UI-focused.
export function useComposerVoiceController(
  options: UseComposerVoiceControllerOptions,
): UseComposerVoiceControllerResult {
  const gt = useGT();

  const {
    activeProject,
    activeThreadId,
    threadId,
    selectedProvider,
    selectedProviderInstanceId,
    voiceProviderInstanceId,
    activeProviderStatus,
    pendingUserInputCount,
    onTranscriptReady,
    refreshVoiceStatus,
    actionArmDelayMs: actionArmDelayMsProp,
    locale: localeOption,
    failureCopy: failureCopyOverrides,
    onGuardWarning,
  } = options;
  const actionArmDelayMs = actionArmDelayMsProp ?? 0;
  const {
    isRecording: isVoiceRecording,
    isStarting: isVoiceStarting,
    hasAudioSignal: hasVoiceAudioSignal,
    durationMs: voiceRecordingDurationMs,
    waveformLevels: voiceWaveformLevels,
    startRecording: startVoiceRecording,
    stopRecording: stopVoiceRecording,
    cancelRecording: cancelVoiceRecording,
  } = useVoiceRecorder();
  const [isVoiceTranscribing, setIsVoiceTranscribing] = useState(false);
  const voiceTranscriptionRequestIdRef = useRef(0);
  const voiceThreadIdRef = useRef(threadId);
  const voiceProviderRef = useRef<ProviderKind>(selectedProvider);
  const composerProviderInstanceRef = useRef<ProviderInstanceId>(selectedProviderInstanceId);
  const voiceProviderInstanceRef = useRef<ProviderInstanceId>(voiceProviderInstanceId);
  const voiceRecordingStartedAtRef = useRef<number | null>(null);
  const locale = localeOption ?? "en";
  const chineseLocale = /^zh(?:-|$)/iu.test(locale);
  const localizedDefaultFailureCopy: ComposerVoiceFailureCopy = chineseLocale
    ? {
        transcriptionFailedTitle: m(msg("Voice-to-text failed", { $locale: locale })),
        fallbackDescription: m(
          msg("Couldn't recognize this voice note. Try again later.", { $locale: locale }),
        ),
        authExpiredTitle: m(msg("Sign in to ChatGPT again", { $locale: locale })),
        authExpiredDescription: m(
          msg("Your ChatGPT sign-in in Codex has expired. Sign in again and retry.", {
            $locale: locale,
          }),
        ),
        refreshActionLabel: m(msg("Refresh status", { $locale: locale })),
      }
    : DEFAULT_FAILURE_COPY;
  const failureCopy = {
    ...localizedDefaultFailureCopy,
    ...failureCopyOverrides,
  };
  // A transcription can resolve immediately after navigation commits, so stamp
  // its identity before passive effects and browser events can observe it.
  useLayoutEffect(() => {
    voiceThreadIdRef.current = threadId;
    voiceProviderRef.current = selectedProvider;
    composerProviderInstanceRef.current = selectedProviderInstanceId;
    voiceProviderInstanceRef.current = voiceProviderInstanceId;
  }, [threadId, selectedProvider, selectedProviderInstanceId, voiceProviderInstanceId]);

  const voiceRecordingDurationLabel = formatVoiceRecordingDuration(voiceRecordingDurationMs);
  const mossSignIn = useMossSignInState();
  const personalVoice = deriveComposerVoiceState({
    enabled: activeProviderStatus?.enabled,
    available: activeProviderStatus?.available === true,
    authStatus: activeProviderStatus?.authStatus,
    voiceTranscriptionAvailable: activeProviderStatus?.voiceTranscriptionAvailable,
    isRecording: isVoiceRecording,
    isTranscribing: isVoiceTranscribing,
  });

  const canStartVoiceNotes = mossSignIn === "signed-in" || personalVoice.canStartVoiceNotes;
  // The mic is on every composer whatever the model, so the buttons never change with it
  // (walk 2026-11-24, V-1). Where dictation cannot run, pressing it says why.
  const showVoiceNotesControl = true;

  useEffect(() => {
    const invalidatedRequestId = voiceTranscriptionRequestIdRef.current + 1;
    voiceTranscriptionRequestIdRef.current = invalidatedRequestId;
    voiceRecordingStartedAtRef.current = null;
    // The spinner reset rides the cancel promise so no state is written
    // synchronously inside the effect (keeps the hook compiler-eligible).
    void cancelVoiceRecording().finally(() => {
      if (voiceTranscriptionRequestIdRef.current === invalidatedRequestId) {
        setIsVoiceTranscribing(false);
      }
    });
  }, [
    cancelVoiceRecording,
    selectedProvider,
    selectedProviderInstanceId,
    threadId,
    voiceProviderInstanceId,
  ]);

  useEffect(
    () => () => {
      voiceTranscriptionRequestIdRef.current += 1;
      voiceRecordingStartedAtRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (canStartVoiceNotes || !isVoiceRecording) {
      return;
    }
    onGuardWarning?.("cancelled active voice recording because voice became unavailable", {
      authStatus: activeProviderStatus?.authStatus ?? null,
      voiceTranscriptionAvailable: activeProviderStatus?.voiceTranscriptionAvailable ?? null,
      isVoiceRecording,
    });
    const invalidatedRequestId = voiceTranscriptionRequestIdRef.current + 1;
    voiceTranscriptionRequestIdRef.current = invalidatedRequestId;
    voiceRecordingStartedAtRef.current = null;
    void cancelVoiceRecording().finally(() => {
      if (voiceTranscriptionRequestIdRef.current === invalidatedRequestId) {
        setIsVoiceTranscribing(false);
      }
    });
  }, [
    activeProviderStatus?.authStatus,
    activeProviderStatus?.voiceTranscriptionAvailable,
    canStartVoiceNotes,
    cancelVoiceRecording,
    isVoiceRecording,
    onGuardWarning,
  ]);

  const isVoiceActionArmed = () => {
    if (actionArmDelayMs <= 0 || voiceRecordingStartedAtRef.current === null) {
      return true;
    }
    const recordedForMs = Math.round(performance.now() - voiceRecordingStartedAtRef.current);
    if (recordedForMs < 0 || recordedForMs >= actionArmDelayMs) {
      return true;
    }
    onGuardWarning?.("ignored recorder action immediately after start", {
      recordedForMs,
    });
    return false;
  };

  const startComposerVoiceRecording = async () => {
    if (!activeProject) {
      return;
    }
    if (!canStartVoiceNotes) {
      toastManager.add({
        type: "error",
        title:
          mossSignIn === "checking"
            ? gt("Checking your Moss account. Try dictation again in a moment.")
            : gt("Sign in to Moss or connect a personal account that supports dictation."),
      });
      return;
    }
    if (pendingUserInputCount > 0) {
      toastManager.add({
        type: "error",
        title: gt("Answer plan questions before recording a voice note."),
      });
      return;
    }

    try {
      await startVoiceRecording();
      voiceRecordingStartedAtRef.current = performance.now();
      // Personal prewarming starts a Codex process. Moss transcribes on its own gateway.
      if (mossSignIn === "signed-in") return;
      const api = readNativeApi();
      void api?.server
        .prewarmVoice?.({
          provider: "codex",
          providerInstanceId: voiceProviderInstanceId,
          cwd: activeProject.cwd,
          ...(activeThreadId ? { threadId: activeThreadId } : {}),
        })
        .catch(() => undefined);
    } catch (error) {
      if (isVoiceRecordingCancelledError(error)) {
        return;
      }
      const toastId = toastManager.add({
        type: "error",
        title: gt("Could not start recording"),
        description: describeVoiceRecordingStartError(error),
      });
      reportToastIssue(toastId, {
        code: "voice.record.failed",
        reason: diagnosticIssueReason(error),
      });
    }
  };

  const submitComposerVoiceRecording = (): Promise<boolean> => {
    if (!activeProject || !isVoiceRecording) {
      return Promise.resolve(false);
    }
    if (!isVoiceActionArmed()) {
      return Promise.resolve(false);
    }

    const api = readNativeApi();
    if (!api) {
      toastManager.add({
        type: "error",
        title: gt("Voice transcription is unavailable right now."),
      });
      void cancelVoiceRecording();
      return Promise.resolve(false);
    }

    setIsVoiceTranscribing(true);
    const startedAt = performance.now();
    let transcriptionStarted = false;
    const requestId = voiceTranscriptionRequestIdRef.current + 1;
    voiceTranscriptionRequestIdRef.current = requestId;
    const requestThreadId = threadId;
    const requestProvider = selectedProvider;
    const requestProviderInstanceId = selectedProviderInstanceId;
    const requestVoiceProviderInstanceId = voiceProviderInstanceId;
    const isCurrentVoiceRequest = () =>
      voiceTranscriptionRequestIdRef.current === requestId &&
      voiceThreadIdRef.current === requestThreadId &&
      voiceProviderRef.current === requestProvider &&
      composerProviderInstanceRef.current === requestProviderInstanceId &&
      voiceProviderInstanceRef.current === requestVoiceProviderInstanceId;

    // Promise chain instead of async/try-catch-finally: React Compiler does
    // not yet support try/finally, and it would skip optimizing this hook.
    return stopVoiceRecording()
      .then((payload): Promise<boolean> | boolean => {
        if (!isCurrentVoiceRequest()) {
          return false;
        }
        if (!payload) {
          toastManager.add({
            type: "warning",
            title: gt("No audio was captured."),
          });
          return false;
        }
        transcriptionStarted = true;
        return api.server
          .transcribeVoice({
            provider: "codex",
            providerInstanceId: requestVoiceProviderInstanceId,
            cwd: activeProject.cwd,
            ...(activeThreadId ? { threadId: activeThreadId } : {}),
            ...payload,
          })
          .then((result) => {
            if (!isCurrentVoiceRequest()) {
              return false;
            }
            onTranscriptReady(result.text);
            return true;
          });
      })
      .catch((error: unknown) => {
        if (!isCurrentVoiceRequest()) {
          return false;
        }

        // A server failure carries a stable code and is worded only from that code, in the
        // UI language. Raw provider text ("Provider adapter request failed…") never reaches
        // the toast.
        const presentation = describeVoiceTranscriptionFailure(error, localeOption);
        const refreshAction = {
          actionProps: {
            children: failureCopy.refreshActionLabel,
            onClick: () => {
              void refreshVoiceStatus();
            },
          },
        };
        if (presentation.code !== null) {
          const offersRefresh =
            presentation.needsSignIn &&
            presentation.code !== "VOICE_ACCOUNT_AUTHENTICATION_REQUIRED";
          if (presentation.needsSignIn) {
            void refreshVoiceStatus();
          }
          const toastId = toastManager.add({
            type: "error",
            title: failureCopy.transcriptionFailedTitle,
            description: presentation.message ?? failureCopy.fallbackDescription,
            ...(offersRefresh ? refreshAction : {}),
          });
          reportToastIssue(toastId, {
            code: transcriptionStarted ? "voice.transcribe.failed" : "voice.record.failed",
            reason: presentation.needsSignIn ? "auth" : diagnosticIssueReason(error),
            durationMs: performance.now() - startedAt,
          });
          return false;
        }

        const rawDescription =
          error instanceof Error ? sanitizeVoiceErrorMessage(error.message) : "";
        const authExpired = isVoiceAuthExpiredMessage(rawDescription);
        if (authExpired) {
          void refreshVoiceStatus();
        }
        const toastId = toastManager.add({
          type: "error",
          title: authExpired ? failureCopy.authExpiredTitle : failureCopy.transcriptionFailedTitle,
          description: authExpired
            ? failureCopy.authExpiredDescription
            : failureCopy.fallbackDescription,
          ...(authExpired ? refreshAction : {}),
        });
        reportToastIssue(toastId, {
          code: transcriptionStarted ? "voice.transcribe.failed" : "voice.record.failed",
          reason: authExpired ? "auth" : diagnosticIssueReason(error),
          durationMs: performance.now() - startedAt,
        });
        return false;
      })
      .finally(() => {
        if (isCurrentVoiceRequest()) {
          voiceRecordingStartedAtRef.current = null;
          setIsVoiceTranscribing(false);
        }
      });
  };

  const cancelComposerVoiceRecording = () => {
    if (!isVoiceActionArmed()) {
      return;
    }
    voiceTranscriptionRequestIdRef.current += 1;
    voiceRecordingStartedAtRef.current = null;
    setIsVoiceTranscribing(false);
    void cancelVoiceRecording();
  };

  return {
    isVoiceRecording,
    isVoiceStarting,
    isVoiceWaitingForAudio: isVoiceRecording && !hasVoiceAudioSignal,
    isVoiceTranscribing,
    voiceWaveformLevels,
    voiceRecordingDurationLabel,
    showVoiceNotesControl,
    startComposerVoiceRecording,
    submitComposerVoiceRecording,
    cancelComposerVoiceRecording,
  };
}
