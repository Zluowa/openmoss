// FILE: DeckViewer.tsx
// Purpose: Moss's own deck view, used when the Canvas deck editor cannot load: slide rail,
//          the current slide fitted to the space, speaker notes, present / download / share,
//          the agent's proposed changes with preview · 接受 · 放弃, and a "描述修改或提问"
//          box that sends the current slide to the selected Moss agent.
// Layer: 资料空间 幻灯片

import { applyDeckOps } from "@moss/shared/spaceItems/deckOps";
import {
  bodyText,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type SlidesDeck,
} from "@moss/shared/spaceItems/slidesDeck";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { DeckTarget, DeckViewContext } from "~/lib/deckEditorChannel";
import { cn } from "~/lib/utils";
import {
  ComposerPickerMenuPopup,
  ComposerPickerMenuSubPopup,
} from "../../chat/ComposerPickerMenuPopup";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubTrigger,
  MenuTrigger,
} from "../../ui/menu";
import type { DeckDraftView, DeckRun } from "./DeckEditorHost";
import { SlideView } from "./SlideView";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

const CHIPS = [
  {
    label: m(msg("Polish design")),
    text: m(
      msg("Polish this slide’s layout and visual hierarchy, keeping the content and theme style."),
    ),
  },
  {
    label: m(msg("Emphasize key point")),
    text: m(msg("Emphasize the most important point on this slide and tone down the rest.")),
  },
  {
    label: m(msg("Add visual")),
    text: m(
      msg(
        "Add a suitable visual to this slide (chart, diagram or image placeholder), keeping the text content.",
      ),
    ),
  },
  {
    label: m(msg("Shorten content")),
    text: m(
      msg(
        "Shorten the text on this slide to no more than 20 words per bullet, keeping the key information.",
      ),
    ),
  },
];

export function DeckViewer(props: {
  deck: SlidesDeck;
  title: string;
  readOnly: boolean;
  notice: string | null;
  drafts: readonly DeckDraftView[];
  highlight: ReadonlySet<string>;
  running: readonly DeckRun[];
  aiAvailable: boolean;
  agentLabel: string | null;
  onRequestChange: (instruction: string, target: DeckTarget) => void;
  onAccept: (draftIds: string[]) => void;
  onDiscard: (draftIds: string[]) => void;
  onPresent: (slideId: string | null, surface: "fullscreen" | "presenter") => void;
  onExport: (
    format: "pptx" | "pdf" | "png",
    options: { slideIds?: string[]; slideId?: string; includeNotes?: boolean },
  ) => void;
  onShare: () => void;
  onViewChange: (context: DeckViewContext) => void;
  onRetryEditor: () => void;
}) {
  const gt = useGT();

  const { deck } = props;
  const [current, setCurrent] = useState(deck.slides[0]?.id ?? null);
  const [preview, setPreview] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [includeNotes, setIncludeNotes] = useState(false);
  const [range, setRange] = useState<"all" | "current">("all");
  const stage = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 800, height: 450 });
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setStageSize({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const previewDeck = useMemo(() => {
    const entry = props.drafts.find((d) => d.draft.id === preview);
    if (!entry) return null;
    try {
      return applyDeckOps(deck, entry.ops);
    } catch {
      return null;
    }
  }, [deck, preview, props.drafts]);
  const shown = previewDeck ?? deck;
  const index = Math.max(
    0,
    shown.slides.findIndex((slide) => slide.id === current),
  );
  const slide = shown.slides[index];
  useEffect(() => {
    if (!deck.slides.some((s) => s.id === current)) setCurrent(deck.slides[0]?.id ?? null);
  }, [current, deck.slides]);
  useEffect(() => {
    const title = slide?.elements.find((e) => e.type === "text" && e.role === "title");
    props.onViewChange({
      mode: "edit",
      slideId: slide?.id ?? null,
      slideIndex: index,
      slideCount: shown.slides.length,
      ...(title && title.type === "text" ? { slideTitle: bodyText(title.body).slice(0, 200) } : {}),
      selected: [],
      selection: [],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slide?.id, index, shown.slides.length]);

  const fit = Math.max(
    160,
    Math.min(stageSize.width - 48, ((stageSize.height - 32) * SLIDE_WIDTH) / SLIDE_HEIGHT),
  );
  const send = (text: string) => {
    const words = text.trim();
    if (!words || !slide) return;
    props.onRequestChange(words, { slideIds: [slide.id], elementIds: [] });
    setInstruction("");
  };
  const running = props.running.filter((run) => run.status !== "failed");

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-deck-viewer>
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border px-3">
        <span
          className="min-w-0 flex-1 truncate text-ui-sm text-muted-foreground"
          title={props.notice ?? undefined}
        >
          {props.notice}
        </span>
        <Button size="xs" variant="ghost" onClick={props.onRetryEditor}>
          <T>Retry editor</T>
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => props.onPresent(slide?.id ?? null, "fullscreen")}
        >
          <T>Present</T>
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => props.onPresent(slide?.id ?? null, "presenter")}
        >
          <T>Presenter view</T>
        </Button>
        <Menu>
          <MenuTrigger
            render={
              <Button size="xs" variant="ghost">
                <T>Download</T>
              </Button>
            }
          />
          <ComposerPickerMenuPopup align="end" className="w-56" data-download-menu>
            {(
              [
                ["pdf", "PDF"],
                ["pptx", "PowerPoint (.pptx)"],
                ["png", gt("Current slide (PNG)")],
              ] as const
            ).map(([format, label]) => (
              <MenuItem
                key={format}
                onClick={() => {
                  props.onExport(format, {
                    ...(format === "png" && slide ? { slideId: slide.id } : {}),
                    ...(format !== "png" && range === "current" && slide
                      ? { slideIds: [slide.id] }
                      : {}),
                    includeNotes,
                  });
                }}
              >
                {label}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuCheckboxItem
              variant="checkbox"
              checked={includeNotes}
              onCheckedChange={setIncludeNotes}
            >
              <T>Include notes</T>
            </MenuCheckboxItem>
            <MenuSub>
              <MenuSubTrigger>
                <T>Range:</T>
                {range === "current" ? gt("Current slide") : gt("All slides")}
              </MenuSubTrigger>
              <ComposerPickerMenuSubPopup>
                <MenuRadioGroup
                  value={range}
                  onValueChange={(value) => setRange(value as "all" | "current")}
                >
                  <MenuRadioItem value="all">
                    <T>All slides</T>
                  </MenuRadioItem>
                  <MenuRadioItem value="current">
                    <T>Current slide</T>
                  </MenuRadioItem>
                </MenuRadioGroup>
              </ComposerPickerMenuSubPopup>
            </MenuSub>
          </ComposerPickerMenuPopup>
        </Menu>
        <Button size="xs" variant="outline" onClick={props.onShare}>
          <T>Share</T>
        </Button>
      </div>
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={gt("Slides")}
          className="flex w-44 shrink-0 flex-col gap-2 overflow-y-auto border-r border-border p-3"
        >
          <span className="text-ui-xs text-muted-foreground">
            {shown.slides.length} <T>slides</T>
          </span>
          {shown.slides.map((item, i) => (
            <Button
              key={item.id}
              variant="ghost"
              size="xs"
              aria-current={item.id === slide?.id}
              onClick={() => setCurrent(item.id)}
              className={cn(
                "h-auto w-full items-start justify-start gap-1.5 rounded-control p-1 text-left font-normal",
                item.id === slide?.id ? "bg-accent" : "hover:bg-accent/60",
                item.hidden && "opacity-50",
              )}
            >
              <span className="w-4 pt-0.5 text-right text-ui-xs text-muted-foreground tabular-nums">
                {i + 1}
              </span>
              <span className="overflow-hidden rounded-inline border border-border">
                <SlideView slide={item} theme={shown.theme} width={120} />
              </span>
            </Button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div
            ref={stage}
            className="flex min-h-0 flex-1 items-center justify-center bg-muted/40 p-4"
          >
            {slide ? (
              <div
                className="overflow-hidden rounded-inline shadow-md"
                data-current-slide={slide.id}
              >
                <SlideView
                  slide={slide}
                  theme={shown.theme}
                  width={fit}
                  {...(previewDeck ? {} : { highlight: props.highlight })}
                />
              </div>
            ) : null}
          </div>
          {slide?.notes ? (
            <div className="max-h-28 shrink-0 overflow-auto border-t border-border px-4 py-2 text-ui-sm whitespace-pre-wrap text-muted-foreground">
              <span className="mr-2 text-ui-xs">
                <T>Speaker notes</T>
              </span>
              {slide.notes}
            </div>
          ) : null}
          {props.drafts.length ? (
            <div
              className="flex shrink-0 flex-col gap-1.5 border-t border-border px-4 py-2"
              data-deck-review
            >
              <div className="flex items-center gap-2 text-ui-sm">
                <span className="font-medium">
                  {props.drafts.length} <T>suggested changes</T>
                </span>
                <span className="text-muted-foreground">{props.agentLabel ?? ""}</span>
                <span className="flex-1" />
                <Button
                  size="xs"
                  onClick={() => props.onAccept(props.drafts.map((d) => d.draft.id))}
                >
                  <T>Accept all</T>
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => props.onDiscard(props.drafts.map((d) => d.draft.id))}
                >
                  <T>Discard all</T>
                </Button>
              </div>
              {props.drafts.map((entry) => (
                <div
                  key={entry.draft.id}
                  className="flex items-center gap-2 text-ui-sm"
                  data-deck-draft={entry.draft.id}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {entry.draft.summary || gt("Suggested changes")}
                  </span>
                  <Button
                    size="xs"
                    variant={preview === entry.draft.id ? "secondary" : "ghost"}
                    onClick={() => {
                      setPreview(preview === entry.draft.id ? null : entry.draft.id);
                      const first = entry.target?.slideIds[0];
                      if (first) setCurrent(first);
                    }}
                  >
                    {preview === entry.draft.id ? gt("View original") : gt("Preview")}
                  </Button>
                  <Button
                    size="xs"
                    onClick={() => {
                      setPreview(null);
                      props.onAccept([entry.draft.id]);
                    }}
                  >
                    <T>Accept</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => props.onDiscard([entry.draft.id])}
                  >
                    <T>Discard</T>
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          {props.aiAvailable && !props.readOnly ? (
            <div className="flex shrink-0 flex-col gap-1.5 border-t border-border px-4 py-2">
              <div className="flex flex-wrap gap-1.5">
                {CHIPS.map((chip) => (
                  <Button
                    key={chip.label}
                    size="xs"
                    variant="outline"
                    onClick={() => send(chip.text)}
                  >
                    {chip.label}
                  </Button>
                ))}
                {running.length ? (
                  <span role="status" className="ml-auto text-ui-xs text-muted-foreground">
                    <T>Moss is working on</T> {running.length} <T>requests…</T>
                  </span>
                ) : null}
              </div>
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  send(instruction);
                }}
              >
                <Input
                  size="sm"
                  aria-label={gt("Describe a change or ask a question")}
                  value={instruction}
                  onChange={(event) => setInstruction(event.target.value)}
                  placeholder={gt("Describe the change to slide {value}, or ask a question", {
                    value: index + 1,
                  })}
                  className="min-w-0 flex-1"
                />
                <Button size="sm" type="submit" disabled={!instruction.trim()}>
                  <T>Request a change</T>
                </Button>
              </form>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
