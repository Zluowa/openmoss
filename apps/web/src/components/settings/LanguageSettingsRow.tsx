// FILE: LanguageSettingsRow.tsx
// Purpose: The UI language choice: follow the system, or one of the languages Moss ships.
// Layer: Settings

import { useGT } from "gt-react";

import { useAppSettings } from "~/appSettings";
import { SelectItem } from "~/components/ui/select";
import { isMossLocaleCode, MOSS_LOCALE_CODES, type MossLocaleCode } from "~/uiLocale";

import { SettingsSelectControl } from "./SettingControls";
import { SettingsRow } from "./SettingsPanelPrimitives";

const SYSTEM = "system";

// Each language is named in itself, so it can be found whatever language is on screen.
const LANGUAGE_NAMES: Readonly<Record<MossLocaleCode, string>> = {
  en: "English",
  "zh-CN": "简体中文",
  ja: "日本語",
  ko: "한국어",
  de: "Deutsch",
  fr: "Français",
  es: "Español",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
  pl: "Polski",
  sv: "Svenska",
};

export function LanguageSettingsRow() {
  const gt = useGT();
  const { settings, updateSettings } = useAppSettings();
  const value = settings.localeOverride ?? SYSTEM;
  const optionLabel = (option: string) =>
    isMossLocaleCode(option) ? LANGUAGE_NAMES[option] : gt("Follow system");

  return (
    <SettingsRow
      title={gt("Language")}
      control={
        <SettingsSelectControl
          value={value}
          onValueChange={(next) =>
            updateSettings({ localeOverride: isMossLocaleCode(next) ? next : null })
          }
          ariaLabel={gt("Language")}
          valueContent={optionLabel(value)}
        >
          {[SYSTEM, ...MOSS_LOCALE_CODES].map((option) => (
            <SelectItem hideIndicator key={option} value={option}>
              {optionLabel(option)}
            </SelectItem>
          ))}
        </SettingsSelectControl>
      }
    />
  );
}
