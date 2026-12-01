// FILE: ComposerModelMenuTrigger.tsx
// Purpose: The composer footer's "provider icon · model · effort" menu trigger, shared by
//   every picker that opens from it so label degradation and the shortcut tooltip stay identical.
// Layer: Chat composer presentation
// Depends on: menu/tooltip primitives, provider icons, and composer picker text tokens.

import type { ProviderKind } from "@moss/contracts";
import { useState } from "react";

import type { FastModeNotice } from "~/lib/fastModeState";
import { ChevronDownIcon, SettingsIcon } from "~/lib/icons";
import { FastModeBadgeIcon } from "./FastModeBadgeIcon";
import { cn } from "~/lib/utils";
import { ProviderAccountDot } from "../ProviderAccountMark";
import { MossLogo } from "../MossLogo";
import { PROVIDER_ICON_COMPONENT_BY_PROVIDER } from "../ProviderIcon";
import { Button } from "../ui/button";
import { MenuTrigger } from "../ui/menu";
import { ShortcutKbd } from "../ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  COMPOSER_MUTED_ACCENT_TEXT_CLASS_NAME,
  COMPOSER_PICKER_TRIGGER_TEXT_CLASS_NAME,
} from "./composerPickerStyles";
import { getProviderIconClassName } from "./ProviderModelPicker";
import { useGT, T } from "gt-react";

// Effort and context window ("High", "1M") share one muted tone after the model name.
const TRIGGER_TRAIT_LABEL_CLASS_NAME = cn(
  "shrink-0 dark:text-muted-foreground/45",
  COMPOSER_MUTED_ACCENT_TEXT_CLASS_NAME,
);

// Must render inside a `Menu`. `hideAccountName` / `hideStatusLabel` are the narrow-composer
// degradation steps: the text moves to title/sr-only so assistive tech keeps it. The model
// name is never hidden; in a footer too narrow for it, it ellipsizes.
export function ComposerModelMenuTrigger(props: {
  provider: ProviderKind;
  /** The composer runs on a Moss account (a Moss lane): the mark is Moss's, whatever runs it. */
  mossLane?: boolean | undefined;
  /** Set while the provider has several accounts, to tell which one the composer runs in. */
  accountLabel?: string | null | undefined;
  /** The account's own name, written before the model while the provider has several. */
  accountName?: string | null | undefined;
  accountAccentColor?: string | undefined;
  modelLabel: string;
  statusLabel: string | null;
  contextWindowLabel?: string | null | undefined;
  showsFastBadge: boolean;
  /** Fast mode was requested but is not serving; the badge turns into a muted outline. */
  fastModeNotice?: FastModeNotice | null | undefined;
  hideAccountName?: boolean | undefined;
  hideStatusLabel?: boolean | undefined;
  disabled?: boolean | undefined;
  isMenuOpen: boolean;
  /** While the menu is open, the pill keeps its open-time size: an invisible copy of the
   *  label frozen at that value sizes it, and the live label (the current model and effort)
   *  is laid over it. Tuning effort in the open panel cannot resize the trigger and drag
   *  the popup sideways, and the trigger still shows the current choice. */
  freezesSizeWhileOpen?: boolean | undefined;
  shortcutLabel?: string | null | undefined;
}) {
  const gt = useGT();

  const freezesLabel = props.isMenuOpen && Boolean(props.freezesSizeWhileOpen);
  // Opening must not move the trigger at all: Base UI opens on mousedown and cancels the
  // open when the matching mouseup lands outside the trigger, so a resize under the cursor
  // eats the first click.
  const liveLabel = {
    modelLabel: props.modelLabel,
    statusLabel: props.statusLabel,
    contextWindowLabel: props.contextWindowLabel,
    showsFastBadge: props.showsFastBadge,
  };
  const [frozenLabel, setFrozenLabel] = useState<typeof liveLabel | null>(null);
  if (freezesLabel && frozenLabel === null) setFrozenLabel(liveLabel);
  if (!freezesLabel && frozenLabel !== null) setFrozenLabel(null);
  const sizingLabel = freezesLabel && frozenLabel !== null ? frozenLabel : null;
  const ProviderIcon = PROVIDER_ICON_COMPONENT_BY_PROVIDER[props.provider];
  const hiddenTriggerTitle = [
    props.accountLabel,
    props.hideStatusLabel ? props.statusLabel : null,
    props.hideStatusLabel ? props.contextWindowLabel : null,
  ]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(" · ");

  const triggerButton = (
    <Button
      size="sm"
      variant="chrome"
      disabled={props.disabled ?? false}
      className={cn(
        "min-w-0 max-w-full shrink justify-start whitespace-nowrap [&_svg,&_[data-slot=central-icon]]:mx-0",
        props.hideAccountName ? "gap-1 px-1.5" : "gap-1.5 px-2 sm:px-2.5",
        COMPOSER_PICKER_TRIGGER_TEXT_CLASS_NAME,
      )}
      aria-label={gt("Change model and reasoning")}
      data-moss-visible-model-reasoning-control="combined"
      {...(hiddenTriggerTitle.length > 0 ? { title: hiddenTriggerTitle } : {})}
    />
  );

  // `sizes`: this copy is the one that sizes the pill (the frozen copy while it is frozen), so
  // the footer measures its model name to tell whether the name is cut.
  const renderLabel = (label: typeof liveLabel, sizes: boolean) => (
    <>
      {props.mossLane ? (
        <MossLogo
          aria-hidden="true"
          data-moss-lane-mark=""
          className="size-4 shrink-0 opacity-100"
        />
      ) : (
        <ProviderIcon
          aria-hidden="true"
          className={cn(
            // opacity-100 opts out of the Button base's [&_svg]:opacity-80 dimming.
            "size-4 shrink-0 opacity-100",
            getProviderIconClassName(props.provider, "text-[var(--color-text-foreground)]"),
          )}
        />
      )}
      <ProviderAccountDot
        accentColor={props.accountAccentColor}
        className="-ms-1 size-1.5 shrink-0 self-start ring-0"
      />
      {props.accountName ? (
        props.hideAccountName ? (
          <span className="sr-only">{props.accountLabel}</span>
        ) : (
          <span className={cn("max-w-24 shrink-0 truncate", COMPOSER_MUTED_ACCENT_TEXT_CLASS_NAME)}>
            {props.accountName}
          </span>
        )
      ) : null}
      <span
        {...(sizes ? { "data-composer-model-label": "" } : {})}
        className="min-w-0 truncate text-[var(--color-text-foreground)]"
      >
        {label.modelLabel}
      </span>
      {label.showsFastBadge ? (
        <FastModeBadgeIcon
          notice={props.fastModeNotice}
          className="size-4 shrink-0 text-[var(--color-text-foreground)] opacity-100"
        />
      ) : null}
      {label.statusLabel ? (
        props.hideStatusLabel ? (
          <>
            <SettingsIcon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0 dark:text-muted-foreground/45",
                COMPOSER_MUTED_ACCENT_TEXT_CLASS_NAME,
              )}
            />
            <span className="sr-only">{label.statusLabel}</span>
          </>
        ) : (
          <span className={TRIGGER_TRAIT_LABEL_CLASS_NAME}>{label.statusLabel}</span>
        )
      ) : null}
      {label.contextWindowLabel ? (
        <span className={props.hideStatusLabel ? "sr-only" : TRIGGER_TRAIT_LABEL_CLASS_NAME}>
          {label.contextWindowLabel}
        </span>
      ) : null}
    </>
  );

  const compactChrome = Boolean(props.hideAccountName);
  const labelRowClassName = cn(
    "flex min-w-0 items-center overflow-hidden",
    compactChrome ? "gap-1" : "gap-1.5",
  );
  const triggerContent = (
    <span className={cn("flex min-w-0 items-center", compactChrome ? "gap-1" : "gap-1.5")}>
      <span className="relative flex min-w-0 items-center">
        {sizingLabel ? (
          <>
            <span aria-hidden="true" className={cn(labelRowClassName, "invisible")}>
              {renderLabel(sizingLabel, true)}
            </span>
            <span className={cn(labelRowClassName, "absolute inset-0")}>
              {renderLabel(liveLabel, false)}
            </span>
          </>
        ) : (
          <span className={labelRowClassName}>{renderLabel(liveLabel, true)}</span>
        )}
      </span>
      <ChevronDownIcon
        aria-hidden="true"
        className={cn("size-3 shrink-0 opacity-60", !compactChrome && "ms-0.5")}
      />
    </span>
  );

  if (!props.shortcutLabel) {
    return <MenuTrigger render={triggerButton}>{triggerContent}</MenuTrigger>;
  }
  return (
    <Tooltip>
      <TooltipTrigger render={<MenuTrigger render={triggerButton} />}>
        {triggerContent}
      </TooltipTrigger>
      {!props.isMenuOpen ? (
        <TooltipPopup side="top" sideOffset={6} variant="picker">
          <span className="inline-flex items-center gap-2 px-1 py-0.5">
            <span>
              <T>Change model</T>
            </span>
            <ShortcutKbd shortcutLabel={props.shortcutLabel} className="h-4 min-w-4 text-ui-2xs" />
          </span>
        </TooltipPopup>
      ) : null}
    </Tooltip>
  );
}
