// FILE: ComposerModelPickerRow.tsx
// Purpose: One model row of the composer model picker — name, mod+digit hint, star toggle,
//   and (for models with an effort ladder, in menu mode) a hover side block that picks model + effort at once.
// Layer: Chat composer presentation
// Depends on: composer trait resolution, starred model keys, and shared menu primitives.

import { type ProviderModelDescriptor } from "@moss/contracts";

import { LockIcon } from "~/lib/icons";
import { type StarredModel, starredModelSlotKey } from "~/lib/starredModels";
import { cn } from "~/lib/utils";
import { type ProviderOptions } from "../../providerModelOptions";
import { MossLogo } from "../MossLogo";
import { PROVIDER_ICON_COMPONENT_BY_PROVIDER } from "../ProviderIcon";
import { ShortcutKbd } from "../ui/kbd";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubTrigger,
} from "../ui/menu";
import {
  type ComposerModelPickerRow as PickerRow,
  resolveStarredTraits,
} from "./ComposerModelPicker.logic";
import { ComposerPickerMenuSubPopup } from "./ComposerPickerMenuPopup";
import { COMPOSER_MUTED_ACCENT_TEXT_CLASS_NAME } from "./composerPickerStyles";
import { getComposerTraitSelection } from "./composerTraits";
import { ModelStarButton } from "./ModelStarButton";
import { PICKER_PANEL_ROW_SELECTED_CLASS_NAME } from "./pickerPanelStyles";
import { isMossManagedSourceInstanceId } from "./providerAccountSources";
import { getProviderIconClassName } from "./ProviderModelPicker";
import { resolveRuntimeModelDescriptor } from "./runtimeModelCapabilities";
import { useGT } from "gt-react";

// Each row resolves its own traits, so a long catalog only recomputes the rows whose
// inputs changed instead of the whole list on every keystroke.
export function ComposerModelPickerRow(props: {
  row: PickerRow;
  /** "⌘1"-style hint, or null beyond the addressable rows. */
  shortcutHint: string | null;
  /** Provider options the row's model would run with (drives its effort + star state). */
  providerOptions: ProviderOptions | undefined;
  runtimeModels: ReadonlyArray<ProviderModelDescriptor> | null | undefined;
  prompt: string;
  /** `starredModelSlotKey`s of every starred preset. */
  starredModelSlots: ReadonlySet<string>;
  onSelect: (row: PickerRow) => void;
  /** Null hides the hover effort side block (the picker's footer slider owns effort). */
  onSelectEffort: ((row: PickerRow, effort: string) => void) | null;
  onToggleStar: (entry: StarredModel) => void;
  onUnstarModel: (entry: Pick<StarredModel, "provider" | "instanceId" | "model">) => void;
}) {
  const gt = useGT();

  const { row } = props;
  const selection = getComposerTraitSelection(
    row.provider,
    row.model,
    props.prompt,
    props.providerOptions,
    resolveRuntimeModelDescriptor({
      provider: row.provider,
      model: row.model,
      runtimeModels: props.runtimeModels,
    }),
  );
  const starEntry: StarredModel = row.preset ?? {
    provider: row.provider,
    ...(row.instanceId ? { instanceId: row.instanceId } : {}),
    model: row.model,
    ...resolveStarredTraits(selection),
  };
  // Provider rows ignore the pinned traits: the provider's current traits are shared by
  // all of its models, so matching them would hide the star of every other preset.
  const starred = row.preset !== null || props.starredModelSlots.has(starredModelSlotKey(row));
  const locked = row.locked === true;
  // Starred rows already pin their effort; Ultrathink locks the ladder to the prompt.
  const onSelectEffort = props.onSelectEffort;
  const effortLevels =
    !locked &&
    onSelectEffort !== null &&
    row.preset === null &&
    !selection.ultrathinkPromptControlled
      ? selection.effortLevels
      : [];
  const RowProviderIcon = PROVIDER_ICON_COMPONENT_BY_PROVIDER[row.provider];
  const isMossLane = Boolean(row.instanceId && isMossManagedSourceInstanceId(row.instanceId));
  const rowClassName = cn(
    "pe-1",
    locked && "text-muted-foreground",
    row.selected && PICKER_PANEL_ROW_SELECTED_CLASS_NAME,
  );
  const starButton = (
    <ModelStarButton
      starred={starred}
      iconClassName="size-4"
      label={
        starred
          ? gt("Remove {name} from starred", { name: row.name })
          : gt("Star {name} with its current effort and speed", { name: row.name })
      }
      onToggle={() =>
        row.preset === null && starred ? props.onUnstarModel(row) : props.onToggleStar(starEntry)
      }
    />
  );

  const rowContent = (
    <>
      {row.preset ? (
        isMossLane ? (
          <MossLogo
            aria-hidden="true"
            data-moss-lane-mark=""
            className="size-4 shrink-0 opacity-100"
          />
        ) : (
          <RowProviderIcon
            aria-hidden="true"
            className={cn("size-4 shrink-0", getProviderIconClassName(row.provider))}
          />
        )
      ) : null}
      <span className={cn("truncate", row.detail !== null && "max-w-[62%] shrink-0")}>
        {row.name}
      </span>
      <span className={cn("min-w-0 flex-1 truncate", COMPOSER_MUTED_ACCENT_TEXT_CLASS_NAME)}>
        {row.detail}
      </span>
      {!locked && props.shortcutHint ? (
        <ShortcutKbd
          shortcutLabel={props.shortcutHint}
          className="h-4 min-w-4 shrink-0 text-ui-2xs"
        />
      ) : null}
      {locked ? (
        <LockIcon
          aria-hidden="true"
          data-model-locked=""
          className="me-1 size-3.5 shrink-0 text-muted-foreground"
        />
      ) : null}
      {row.selectableModel !== null && !row.isDefaultRow ? starButton : null}
    </>
  );

  if (row.selectableModel === null) {
    return (
      <div className="relative">
        <MenuItem disabled className="pe-8" closeOnClick={false}>
          {rowContent}
        </MenuItem>
        <div className="absolute inset-y-0 end-1 flex items-center">{starButton}</div>
      </div>
    );
  }

  if (onSelectEffort === null || effortLevels.length === 0) {
    return (
      <MenuItem
        aria-current={row.selected ? "true" : undefined}
        className={rowClassName}
        // The picker decides whether a pick closes it (slider mode keeps it open).
        closeOnClick={false}
        onClick={() => props.onSelect(row)}
      >
        {rowContent}
      </MenuItem>
    );
  }
  return (
    <MenuSub>
      <MenuSubTrigger
        aria-current={row.selected ? "true" : undefined}
        className={rowClassName}
        // Clicking the row keeps the current effort; the side block picks another.
        onClick={() => props.onSelect(row)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // preventDefault also keeps the submenu trigger's own Enter handling from running.
          event.preventDefault();
          props.onSelect(row);
        }}
      >
        {rowContent}
      </MenuSubTrigger>
      <ComposerPickerMenuSubPopup>
        <MenuGroup>
          <MenuGroupLabel>
            {row.provider === "opencode" ? gt("Variant") : gt("Effort")}
          </MenuGroupLabel>
          <MenuRadioGroup value={selection.effort ?? ""}>
            {effortLevels.map((level) => (
              <MenuRadioItem
                key={level.value}
                value={level.value}
                onClick={() => onSelectEffort(row, level.value)}
              >
                {level.label}
                {level.value === selection.defaultEffort ? gt(" (default)") : ""}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </ComposerPickerMenuSubPopup>
    </MenuSub>
  );
}
