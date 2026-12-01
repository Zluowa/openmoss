// FILE: ThemeStep.tsx
// Purpose: Appearance step of the welcome tour: System / Light / Dark with the shared
//          theme-mode picker, then the theme pack. Changes apply live behind the dialog.
// Layer: Web UI component

import { ThemeModePicker } from "~/components/settings/ThemeModePicker";
import { useRadioGroupKeyboardNav } from "~/hooks/useRadioGroupKeyboardNav";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { useTranslation } from "~/localization";
import {
  CODE_THEME_OPTIONS,
  codeThemeLabel,
  getCodeThemeSeed,
  type ThemeVariant,
} from "~/theme/theme.logic";
import { useGT, T } from "gt-react";

/**
 * Packs that ship both a light and a dark variant. Picking one here sets it for both
 * variants so the choice holds whichever mode the system lands on; single-variant packs
 * stay in Settings → Appearance where each variant is edited on its own.
 */
const ONBOARDING_THEME_PACKS = CODE_THEME_OPTIONS.filter(
  (option) => option.variants.includes("light") && option.variants.includes("dark"),
);
const ONBOARDING_THEME_PACK_IDS = ONBOARDING_THEME_PACKS.map((option) => option.id);
const THEME_VARIANTS: readonly ThemeVariant[] = ["light", "dark"];

/**
 * The pack as it looks in both modes, side by side: each half is that mode's background with a
 * letter in its text colour and a dot of its accent. These are all a pack's own colours; several
 * packs (经典, Moss, 石板, 纸墨, 柔和, 黑白, 湛蓝) really are a white page, near-black text and a
 * blue accent, differing only in the shade of blue and in their dark background.
 */
function ThemePackSwatch(props: { codeThemeId: string }) {
  return (
    <span
      aria-hidden
      className="flex h-[22px] w-11 shrink-0 overflow-hidden rounded-[5px] border border-foreground/12"
    >
      {THEME_VARIANTS.map((variant) => {
        const seed = getCodeThemeSeed(props.codeThemeId, variant);
        return (
          <span
            key={variant}
            className="flex flex-1 items-center justify-center gap-[3px]"
            style={{ backgroundColor: seed.surface }}
          >
            <span className="text-[11px] leading-none font-semibold" style={{ color: seed.ink }}>
              A
            </span>
            <span className="size-[7px] rounded-full" style={{ backgroundColor: seed.accent }} />
          </span>
        );
      })}
    </span>
  );
}

export function ThemeStep() {
  const gt = useGT();

  const { theme, setTheme, activeTheme, setCodeThemeId } = useTheme();
  const { locale } = useTranslation();
  const selectedPackId = activeTheme.codeThemeId;
  const selectPack = (codeThemeId: string) => {
    for (const variant of THEME_VARIANTS) setCodeThemeId(variant, codeThemeId);
  };
  // A single-variant pack (chosen earlier in Settings) is not in this list; fall back to
  // the first option as the roving tab stop so the group stays reachable by keyboard.
  const rovingValue = ONBOARDING_THEME_PACK_IDS.includes(selectedPackId)
    ? selectedPackId
    : (ONBOARDING_THEME_PACK_IDS[0] ?? selectedPackId);
  const radioItemProps = useRadioGroupKeyboardNav({
    values: ONBOARDING_THEME_PACK_IDS,
    value: rovingValue,
    onValueChange: selectPack,
  });

  return (
    <div className="flex flex-col gap-[22px]">
      <div className="sm:px-[min(100px,12%)]">
        <ThemeModePicker
          value={theme}
          onValueChange={setTheme}
          ariaLabel={gt("Theme preference")}
        />
      </div>
      <div className="flex flex-col gap-2.5">
        <span id="onboarding-theme-pack-label" className="text-ui font-medium text-foreground/80">
          <T>Theme</T>
        </span>
        <div
          role="radiogroup"
          aria-labelledby="onboarding-theme-pack-label"
          className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] gap-ui-gap-xs"
        >
          {ONBOARDING_THEME_PACKS.map((option) => {
            const selected = option.id === selectedPackId;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                className={cn(
                  "flex min-h-control min-w-0 cursor-interaction items-center gap-ui-gap-xs rounded-control border bg-popover px-ui-pad-sm py-1 text-start outline-none transition-colors motion-reduce:transition-none",
                  "focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
                  selected
                    ? "border-foreground ring-1 ring-foreground ring-inset"
                    : "border-foreground/9 hover:border-foreground/25",
                )}
                onClick={() => selectPack(option.id)}
                {...radioItemProps(option.id)}
              >
                <ThemePackSwatch codeThemeId={option.id} />
                <span className={cn("truncate text-ui text-foreground", selected && "font-medium")}>
                  {codeThemeLabel(option.id, locale)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
