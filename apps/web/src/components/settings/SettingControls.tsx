// FILE: SettingControls.tsx
// Purpose: Reusable settings row controls (reset button, select, segmented control).
// Layer: Settings UI components
// Exports: SettingResetButton, SettingsRestoreDefaultsButton, SettingsSelectControl,
//          SettingsSegmentedControl, useSettingsRestoreSignal

import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { Select, SelectTrigger, SelectValue } from "~/components/ui/select";
import { Tabs } from "~/components/ui/tabs";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { ResetIcon, Undo2Icon } from "~/lib/icons";
import { useTranslation } from "~/localization";
import { translateZhCnPresentationText } from "~/localization/zhCN";
import { SETTINGS_CONTROL_RADIUS_CLASS_NAME } from "~/settingsPanelStyles";
import { SettingsSelectPopup } from "./SettingsPanelPrimitives";

export function useSettingsRestoreSignal(epoch: number, onRestore: () => void): void {
  const previousEpochRef = useRef(epoch);
  const restore = useEffectEvent(onRestore);

  useEffect(() => {
    if (previousEpochRef.current === epoch) return;
    previousEpochRef.current = epoch;
    restore();
  }, [epoch]);
}

export function SettingResetButton({ label, onClick }: { label: string; onClick: () => void }) {
  const { format, locale, t } = useTranslation();
  // Most callers pass an English label, which the presentation layer can no longer reach once it
  // sits inside the already translated sentence.
  const displayLabel = locale === "zh-CN" ? translateZhCnPresentationText(label) : label;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={format("settings.resetSettingToDefault", { label: displayLabel })}
            className="size-5 rounded-control-xs p-0 text-muted-foreground hover:text-foreground"
            onClick={(event) => {
              event.stopPropagation();
              onClick();
            }}
          >
            <Undo2Icon className="size-3" />
          </Button>
        }
      />
      <TooltipPopup side="top">{t("settings.resetToDefault")}</TooltipPopup>
    </Tooltip>
  );
}

/** The page-top 恢复默认: the one place a settings page puts its rows back. Same size and
 *  style as the row actions (`xs` outline). */
export function SettingsRestoreDefaultsButton({
  disabled,
  onClick,
}: {
  disabled: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Button size="xs" variant="outline" className="shrink-0" disabled={disabled} onClick={onClick}>
      <ResetIcon className="size-4" />
      {t("settings.dialog.restoreDefaults")}
    </Button>
  );
}

export function SettingsSelectControl({
  value,
  disabled,
  onValueChange,
  ariaLabel,
  triggerClassName: triggerClassNameProp,
  valueContent,
  children,
}: {
  value: string | null;
  disabled?: boolean;
  onValueChange: (value: string) => void;
  ariaLabel: string;
  triggerClassName?: string;
  valueContent: ReactNode;
  children: ReactNode;
}) {
  const triggerClassName = triggerClassNameProp ?? "w-full sm:w-44";
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <SelectTrigger
        className={cn(SETTINGS_CONTROL_RADIUS_CLASS_NAME, triggerClassName)}
        aria-label={ariaLabel}
      >
        <SelectValue>{valueContent}</SelectValue>
      </SelectTrigger>
      <SettingsSelectPopup>{children}</SettingsSelectPopup>
    </Select>
  );
}

export type SettingsSegmentedOption<T extends string> = {
  value: T;
  label: string;
};

/** Choosing one of a handful of mutually exclusive options (UI density, follow-up behaviour):
 *  the shared segmented control as a radio group. */
export function SettingsSegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  ariaLabel,
}: {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SettingsSegmentedOption<T>[];
  ariaLabel: string;
}) {
  return (
    <Tabs
      variant="segmented"
      semantics="radio"
      ariaLabel={ariaLabel}
      selected={value}
      onSelect={onValueChange}
      tabs={options.map((option) => ({ id: option.value, label: option.label }))}
    />
  );
}
