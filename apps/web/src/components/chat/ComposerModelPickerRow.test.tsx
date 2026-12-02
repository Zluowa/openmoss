import { ProviderInstanceId } from "@moss/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { MossLocaleScope } from "~/localization";
import { Menu, MenuRadioGroup } from "../ui/menu";
import { type ComposerModelPickerRow as PickerRow } from "./ComposerModelPicker.logic";
import { ComposerModelPickerRow } from "./ComposerModelPickerRow";
import { ProviderModelOptionGroupList } from "./ProviderModelOptionGroupList";

function renderInMenu(node: React.ReactNode): string {
  return renderToStaticMarkup(
    <MossLocaleScope locale="en">
      <Menu open>{node}</Menu>
    </MossLocaleScope>,
  );
}

describe("locked model picker rows", () => {
  it("keeps the star button on a locked ComposerModelPickerRow", () => {
    const lockedRow: PickerRow = {
      key: "codex_moss:deepseek-v4-pro",
      provider: "codex",
      instanceId: "codex_moss",
      model: "deepseek-v4-pro",
      selectableModel: "deepseek-v4-pro",
      locked: true,
      name: "DeepSeek V4 Pro",
      detail: null,
      selected: false,
      groupLabel: null,
      preset: null,
    };
    const markup = renderInMenu(
      <ComposerModelPickerRow
        row={lockedRow}
        shortcutHint="⌘1"
        providerOptions={undefined}
        runtimeModels={null}
        prompt=""
        starredModelSlots={new Set()}
        onSelect={vi.fn()}
        onSelectEffort={null}
        onToggleStar={vi.fn()}
        onUnstarModel={vi.fn()}
      />,
    );
    expect(markup).toContain("data-model-locked");
    expect(markup).toContain('aria-label="Star DeepSeek V4 Pro with its current effort and speed"');
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).not.toContain("⌘1");
  });

  it("keeps the star button on an already-starred locked preset so users can unstar it", () => {
    const preset = {
      provider: "codex" as const,
      instanceId: "codex_moss",
      model: "deepseek-v4-pro",
      effort: null,
      fastMode: null,
      thinking: null,
    };
    const lockedStarredRow: PickerRow = {
      key: "codex_moss:deepseek-v4-pro",
      provider: "codex",
      instanceId: "codex_moss",
      model: "deepseek-v4-pro",
      selectableModel: "deepseek-v4-pro",
      locked: true,
      name: "DeepSeek V4 Pro",
      detail: null,
      selected: false,
      groupLabel: null,
      preset,
    };
    const markup = renderInMenu(
      <ComposerModelPickerRow
        row={lockedStarredRow}
        shortcutHint={null}
        providerOptions={undefined}
        runtimeModels={null}
        prompt=""
        starredModelSlots={new Set(["codex:codex_moss:deepseek-v4-pro"])}
        onSelect={vi.fn()}
        onSelectEffort={null}
        onToggleStar={vi.fn()}
        onUnstarModel={vi.fn()}
      />,
    );
    expect(markup).toContain("data-model-locked");
    expect(markup).toContain('aria-label="Remove DeepSeek V4 Pro from starred"');
    expect(markup).toContain('aria-pressed="true"');
  });

  it("keeps the star button on a locked row in ProviderModelOptionGroupList", () => {
    const markup = renderInMenu(
      <MenuRadioGroup value="deepseek-v4.1-flash">
        <ProviderModelOptionGroupList
          groupedOptions={[
            {
              key: "all",
              label: null,
              options: [
                { slug: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
                { slug: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
              ],
            },
          ]}
          provider="codex"
          activeModel="deepseek-v4.1-flash"
          isSearching={false}
          instanceId={ProviderInstanceId.makeUnsafe("codex_moss")}
          mossAccountFree={true}
          favoriteProvider="codex"
          favoriteModelSlugSet={new Set(["deepseek-v4-pro"])}
          onToggleFavorite={vi.fn()}
        />
      </MenuRadioGroup>,
    );
    expect(markup).toContain("data-model-locked");
    expect(markup).toContain('aria-label="Remove DeepSeek V4 Pro from favourites"');
    expect(markup).toContain('aria-label="Add DeepSeek V4.1 Flash to favourites"');
  });
});
