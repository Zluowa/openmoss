// FILE: RealtimeVoiceComposerControls.tsx
// Purpose: Keep active Realtime Voice controls at the right edge of the normal composer.
// Layer: Chat composer presentation

import type { RealtimeVoiceState } from "@moss/contracts";
import { MicIcon, MicrophoneOffIcon, VolumeIcon, VolumeOffIcon, XIcon } from "~/lib/icons";

import { Button } from "../ui/button";
import { useGT } from "gt-react";

export function RealtimeVoiceComposerControls(props: {
  readonly state: RealtimeVoiceState;
  readonly onStop: () => void;
  readonly onToggleInputMuted: () => void;
  readonly onToggleOutputMuted: () => void;
}) {
  const gt = useGT();

  const mediaReady = props.state.phase === "starting" || props.state.phase === "active";

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      aria-label={gt("Realtime Voice controls")}
      data-moss-realtime-voice-composer-controls="true"
    >
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        className="rounded-full"
        style={{ width: 28, height: 28 }}
        disabled={!mediaReady}
        aria-label={props.state.outputMuted ? gt("Unmute voice output") : gt("Mute voice output")}
        title={props.state.outputMuted ? gt("Unmute voice output") : gt("Mute voice output")}
        aria-pressed={props.state.outputMuted}
        onClick={props.onToggleOutputMuted}
      >
        {props.state.outputMuted ? (
          <VolumeOffIcon aria-hidden="true" style={{ width: 14, height: 14 }} />
        ) : (
          <VolumeIcon aria-hidden="true" style={{ width: 14, height: 14 }} />
        )}
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        className="rounded-full"
        style={{ width: 28, height: 28 }}
        disabled={!mediaReady}
        aria-label={props.state.inputMuted ? gt("Unmute microphone") : gt("Mute microphone")}
        title={props.state.inputMuted ? gt("Unmute microphone") : gt("Mute microphone")}
        aria-pressed={props.state.inputMuted}
        onClick={props.onToggleInputMuted}
      >
        {props.state.inputMuted ? (
          <MicrophoneOffIcon aria-hidden="true" style={{ width: 14, height: 14 }} />
        ) : (
          <MicIcon aria-hidden="true" style={{ width: 14, height: 14 }} />
        )}
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="prominent"
        className="rounded-full"
        style={{ width: 28, height: 28 }}
        aria-label={gt("End voice chat")}
        title={gt("End voice chat")}
        onClick={props.onStop}
      >
        <XIcon aria-hidden="true" style={{ width: 14, height: 14 }} />
      </Button>
    </div>
  );
}
