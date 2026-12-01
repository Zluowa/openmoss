import { msg } from "gt-react";
import { m } from "~/i18n/catalog";
// FILE: realtimeVoiceMicrophoneHealth.ts
// Purpose: Converts browser microphone inventory/capture evidence into actionable settings states.
// Layer: Pure renderer helper

export type RealtimeVoiceMicrophoneHealthStatus =
  | "ready"
  | "permission-unchecked"
  | "permission-denied"
  | "no-device"
  | "unsupported"
  | "unavailable";

export interface RealtimeVoiceMicrophoneHealth {
  readonly status: RealtimeVoiceMicrophoneHealthStatus;
  readonly message: string | null;
  readonly actionLabel: string | null;
}

export function resolveRealtimeVoiceMicrophoneHealth(input: {
  readonly audioInputCount: number;
  readonly captureErrorName: string | null;
  readonly enumerationAvailable: boolean;
  readonly enumerationFailed: boolean;
}): RealtimeVoiceMicrophoneHealth {
  if (input.audioInputCount > 0) {
    return { status: "ready", message: null, actionLabel: null };
  }
  if (!input.enumerationAvailable) {
    return {
      status: "unsupported",
      message: m(msg("This environment cannot list microphone inputs.")),
      actionLabel: null,
    };
  }
  if (input.captureErrorName === "NotAllowedError" || input.captureErrorName === "SecurityError") {
    return {
      status: "permission-denied",
      message: m(
        msg(
          "Microphone access is blocked. Enable Moss in macOS Privacy & Security > Microphone, then retry.",
        ),
      ),
      actionLabel: m(msg("Retry microphone access")),
    };
  }
  if (
    input.captureErrorName === "NotFoundError" ||
    input.captureErrorName === "DevicesNotFoundError"
  ) {
    return {
      status: "no-device",
      message: m(msg("No microphone is connected. Connect one, then retry.")),
      actionLabel: m(msg("Refresh microphones")),
    };
  }
  if (input.enumerationFailed || input.captureErrorName !== null) {
    return {
      status: "unavailable",
      message: m(msg("Microphones could not be checked. Close other audio apps, then retry.")),
      actionLabel: m(msg("Retry microphone access")),
    };
  }
  return {
    status: "permission-unchecked",
    message: m(msg("Allow microphone access to discover available inputs.")),
    actionLabel: m(msg("Check microphone access")),
  };
}
