// FILE: DeviceControlRail.tsx
// Purpose: Slim icon toolbar of device actions below the phone bezel.
// Layer: Device pane presentation
// Exports: DeviceControlRail, DEVICE_RAIL_HEIGHT_CLASS, DEVICE_RAIL_GROUPS
//
// The rail carries the actions that have no home on the hardware itself:
// lock and volume moved onto the drawn side buttons of the bezel, where the
// real ones are, leaving this row for Home, capture, and the two session
// actions.

import { msg, useMessages } from "gt-react";
import {
  DeviceDetachIcon,
  DeviceHomeIcon,
  DevicePowerIcon,
  DeviceRecordIcon,
  DeviceRecordStopIcon,
  DeviceRotateIcon,
  DeviceShutterIcon,
  type LucideIcon,
} from "~/lib/icons";
import { cn } from "~/lib/utils";
import { IconButton } from "../ui/icon-button";

export type DeviceRailAction = "home" | "screenshot" | "record" | "rotate" | "shutdown" | "detach";

export interface DeviceRailItem {
  readonly id: DeviceRailAction;
  readonly label: string;
  readonly shortcut?: string;
  readonly Icon: LucideIcon;
}

export interface DeviceRailGroup {
  readonly id: string;
  readonly items: readonly DeviceRailItem[];
}

/**
 * Grouped by what the action touches: what the device is showing, what leaves
 * the device as a file, and what ends the session. A thin divider marks each seam.
 *
 * Rotate turns the pane's picture, not the guest: CoreSimulator exposes no
 * orientation API, so the app inside keeps rendering portrait. The control is
 * still worth having — it is how you look at a landscape layout — and it is
 * named for what it actually turns.
 */
export const DEVICE_RAIL_GROUPS: readonly DeviceRailGroup[] = [
  {
    id: "screen",
    items: [
      { id: "home", label: msg("Home"), shortcut: "⌘⇧H", Icon: DeviceHomeIcon },
      { id: "rotate", label: msg("Rotate view"), Icon: DeviceRotateIcon },
    ],
  },
  {
    id: "capture",
    items: [
      { id: "screenshot", label: msg("Save screenshot"), Icon: DeviceShutterIcon },
      { id: "record", label: msg("Record video"), Icon: DeviceRecordIcon },
    ],
  },
  {
    id: "session",
    items: [
      { id: "shutdown", label: msg("Shut down simulator"), Icon: DevicePowerIcon },
      { id: "detach", label: msg("Detach simulator"), Icon: DeviceDetachIcon },
    ],
  },
];

/**
 * The rail's own height, exported so the panel can reserve a matching spacer
 * above the bezel and keep the *phone* optically centered rather than the
 * phone-plus-rail group. Buttons are size-7 (1.75rem) inside py-2 (0.5rem).
 */
export const DEVICE_RAIL_HEIGHT_CLASS = "h-[2.75rem] shrink-0";

export function DeviceControlRail(props: {
  disabled: boolean;
  recording: boolean;
  /** Rotation is a view transform, so it stays available mid-capture. */
  landscape: boolean;
  onAction: (action: DeviceRailAction) => void;
}) {
  const m = useMessages();
  return (
    <div className={cn("flex items-center justify-center gap-1", DEVICE_RAIL_HEIGHT_CLASS)}>
      {DEVICE_RAIL_GROUPS.map((group, groupIndex) => (
        <div key={group.id} className="flex items-center gap-0.5">
          {groupIndex > 0 ? (
            <span aria-hidden className="mx-1 h-3.5 w-px shrink-0 bg-border" />
          ) : null}
          {group.items.map((item) => {
            const isRecordStop = item.id === "record" && props.recording;
            const Icon = isRecordStop ? DeviceRecordStopIcon : item.Icon;
            const label = isRecordStop ? m(msg("Stop recording")) : m(item.label);
            const pressed =
              item.id === "record"
                ? props.recording
                : item.id === "rotate"
                  ? props.landscape
                  : null;

            return (
              <IconButton
                key={item.id}
                label={label}
                tooltip={item.shortcut ? `${label}  ${item.shortcut}` : label}
                size="icon-sm"
                disabled={props.disabled}
                {...(pressed === null
                  ? {}
                  : {
                      "aria-pressed": pressed,
                      "data-pressed": pressed && !isRecordStop ? "" : undefined,
                    })}
                onClick={() => props.onAction(item.id)}
                className={cn(
                  // A recording in progress is the one state worth
                  // colouring: it keeps costing disk until it is stopped.
                  isRecordStop &&
                    "bg-destructive/12 text-destructive [:hover,[data-pressed]]:bg-destructive/20 [:hover,[data-pressed]]:text-destructive",
                )}
              >
                <Icon />
              </IconButton>
            );
          })}
        </div>
      ))}
    </div>
  );
}
