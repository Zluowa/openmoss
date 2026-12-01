// FILE: ErrorReportsSettingsSection.tsx
// Purpose: The switch for error reports, explained in one line.
// Layer: Settings UI
// Depends on: Shared settings row primitives.

import { applyErrorReportsPreference } from "~/components/ErrorReportsPreferenceSync";
import { Switch } from "~/components/ui/switch";

import { SettingResetButton } from "./SettingControls";
import { SettingsRow, SettingsSection } from "./SettingsPanelPrimitives";
import { useGT } from "gt-react";

export function ErrorReportsSettingsSection({
  checked,
  isDefault,
  defaultValue,
  onChange,
}: {
  readonly checked: boolean;
  readonly isDefault: boolean;
  readonly defaultValue: boolean;
  readonly onChange: (enabled: boolean) => void;
}) {
  const gt = useGT();

  // Applied here as well as when the saved setting comes back, so turning reports
  // off stops them at once rather than after a round trip to the server.
  const change = (enabled: boolean) => {
    applyErrorReportsPreference(enabled);
    onChange(enabled);
  };

  return (
    <SettingsSection title={gt("Privacy")}>
      <SettingsRow
        title={gt("Send error reports")}
        description={gt(
          "Send a report when Moss hits an error. Chats, code and keys are never included.",
        )}
        resetAction={
          isDefault ? null : (
            <SettingResetButton
              label={gt("Send error reports")}
              onClick={() => change(defaultValue)}
            />
          )
        }
        control={
          <Switch
            checked={checked}
            onCheckedChange={(next) => change(Boolean(next))}
            aria-label={gt("Send error reports")}
          />
        }
      />
    </SettingsSection>
  );
}
