// FILE: GitWritingStyleSection.tsx
// Purpose: How Moss writes commit notes, PR titles and branch names (General › Git). The model
//          that writes them is chosen in Models & agents with every other model.
// Layer: Settings panel

import {
  MAX_SOURCE_CONTROL_CUSTOM_INSTRUCTIONS_LENGTH,
  type SourceControlWritingStyle,
} from "@moss/contracts";
import { msg, useGT } from "gt-react";

import type { AppSettings } from "~/appSettings";
import { m } from "~/i18n/catalog";

import { DisclosureRegion } from "../ui/DisclosureRegion";
import { SelectItem } from "../ui/select";
import { DebouncedSettingTextarea } from "./DebouncedSettingTextInput";
import { SettingsSelectControl } from "./SettingControls";
import { SettingsRow, SettingsSection } from "./SettingsPanelPrimitives";

const SOURCE_CONTROL_WRITING_OPTIONS: readonly {
  value: SourceControlWritingStyle;
  label: string;
}[] = [
  { value: "repository", label: m(msg("Like the project's earlier commits")) },
  { value: "conventional", label: m(msg("Conventional Commits")) },
  { value: "custom", label: m(msg("My own instructions")) },
];

export function GitWritingStyleSection({
  settings,
  updateSettings,
  resetEpoch,
}: {
  readonly settings: AppSettings;
  readonly updateSettings: (patch: Partial<AppSettings>) => void;
  readonly resetEpoch: number;
}) {
  const gt = useGT();
  const writingOption = SOURCE_CONTROL_WRITING_OPTIONS.find(
    (option) => option.value === settings.sourceControlWritingStyle,
  )!;

  return (
    <SettingsSection title={gt("Git")}>
      <SettingsRow
        title={gt("How commit notes are written")}
        control={
          <SettingsSelectControl
            value={settings.sourceControlWritingStyle}
            onValueChange={(value) => {
              const option = SOURCE_CONTROL_WRITING_OPTIONS.find(
                (option) => option.value === value,
              );
              if (option) updateSettings({ sourceControlWritingStyle: option.value });
            }}
            ariaLabel={gt("How commit notes are written")}
            triggerClassName="w-full sm:w-60"
            valueContent={writingOption.label}
          >
            {SOURCE_CONTROL_WRITING_OPTIONS.map((option) => (
              <SelectItem hideIndicator key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SettingsSelectControl>
        }
      >
        <DisclosureRegion open={settings.sourceControlWritingStyle === "custom"}>
          <DebouncedSettingTextarea
            key={resetEpoch}
            className="mt-3 [&_textarea]:min-h-28 [&_textarea]:resize-y"
            aria-label={gt("Custom source control writing instructions")}
            placeholder={gt("Keep titles concise. Use short bullet points in descriptions.")}
            maxLength={MAX_SOURCE_CONTROL_CUSTOM_INSTRUCTIONS_LENGTH}
            value={settings.sourceControlCustomInstructions}
            onCommit={(value) => updateSettings({ sourceControlCustomInstructions: value })}
          />
        </DisclosureRegion>
      </SettingsRow>
    </SettingsSection>
  );
}
