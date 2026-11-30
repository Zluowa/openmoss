// FILE: SegmentedPicker.tsx
// Purpose: Choosing one option among a few, as a radio group. It is the shared segmented control
//          (`Tabs` variant="segmented" with radio semantics) filling its row; this wrapper only
//          keeps the old props for its callers.
// Layer: Shared presentation
// Exports: SegmentedPicker, SegmentedPickerOption

import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Tabs } from "./ui/tabs";

export interface SegmentedPickerOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly title?: string;
}

export function SegmentedPicker<T extends string>({
  value,
  options,
  onValueChange,
  ariaLabel,
  disabled,
  className,
}: {
  value: T;
  options: ReadonlyArray<SegmentedPickerOption<T>>;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("px-1", className)}>
      <Tabs
        variant="segmented"
        semantics="radio"
        fill
        ariaLabel={ariaLabel}
        disabled={disabled ?? false}
        selected={value}
        onSelect={onValueChange}
        tabs={options.map((option) => ({
          id: option.value,
          label: option.label,
          leading: option.icon,
          ...(option.disabled ? { disabled: true } : {}),
          ...(option.title ? { title: option.title } : {}),
        }))}
      />
    </div>
  );
}
