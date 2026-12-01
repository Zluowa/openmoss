// FILE: TemplatePickerDialog.tsx
// Purpose: 从模板开始: a gallery of Moss templates and the user's saved templates for pages,
//          幻灯片, 电子表格, 应用页 (dashboards, trackers, polls) and 设计; picking one creates the item.
// Layer: 资料空间 types stream. space-ui's 创建 menu opens it.

import type {
  PageSpaceId,
  PageTypedItem,
  SpaceId,
  SpaceTemplate,
  SpaceTemplateKind,
} from "@moss/contracts";
import { parseDesignCanvas } from "@moss/shared/spaceItems/designCanvas";
import { isDashboardPayload } from "@moss/shared/spaceItems/dashboard";
import { parseAppItem } from "@moss/shared/spaceItems/itemData";
import { parseSheetWorkbook, readSheetRange } from "@moss/shared/spaceItems/sheetWorkbook";
import { parseSlidesDeck } from "@moss/shared/spaceItems/slidesDeck";
import { BUILT_IN_TEMPLATES } from "@moss/shared/spaceItems/templates";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { ensureNativeApi } from "~/nativeApi";
import {
  DashboardLayoutIcon,
  PaletteIcon,
  PageTextIcon,
  SlideDeckIcon,
  SpreadsheetIcon,
  TrashCanIcon,
  type LucideIcon,
} from "~/lib/icons";
import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../../ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { ReadonlyAppItemFrame } from "../app/ReadonlyAppItemFrame";
import { DesignThumbnail } from "../design/DesignThumbnail";
import { DashboardThumbnail } from "../dashboard/DashboardPanels";
import { coverSlide, SlideView } from "../slides/SlideView";
import { createSpaceItem, pageTypesQueryKeys } from "../spaceItemTypes";
import { useGT, useMessages, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

// Template thumbnails are fixed-scale miniatures (like the slide cover beside them), so their text
// keeps a fixed size instead of following the UI text size from Settings.
const THUMBNAIL_TEXT = { fontSize: 10 } as const;
const THUMBNAIL_TEXT_SMALL = { fontSize: 9 } as const;

const KIND_ICONS: Record<SpaceTemplateKind, LucideIcon> = {
  page: PageTextIcon,
  slides: SlideDeckIcon,
  sheet: SpreadsheetIcon,
  app: DashboardLayoutIcon,
  design: PaletteIcon,
};
const FILTERS: ReadonlyArray<{ id: SpaceTemplateKind | "all"; label: string }> = [
  { id: "all", label: msg("All") },
  { id: "page", label: msg("Document") },
  { id: "slides", label: msg("Slides") },
  { id: "sheet", label: msg("Sheet") },
  { id: "app", label: msg("App page") },
  { id: "design", label: msg("Design") },
];
const builtInData = new Map(BUILT_IN_TEMPLATES.map((template) => [template.id, template]));

export const SPACE_TEMPLATE_LAUNCH_EVENT = "moss:space-template-launch";

/** Structured launch metadata shared by 从模板开始 & 首页「快速开始」. */
export interface SpaceTemplateLaunchMetadata {
  readonly templateId: string;
  readonly kind: SpaceTemplateKind;
  readonly title: string;
  /** Keeps the created canvas/editor open alongside the dock rather than queuing silently. */
  readonly keepItemOpen: true;
  readonly starterPrompt: string;
  readonly prefillPrompt: string;
  readonly autoRun: boolean;
}

export const STARTER_TEMPLATE_PROMPTS: Readonly<
  Record<string, { readonly starterPrompt: string; readonly autoRun?: boolean }>
> = {
  "builtin:meeting-notes": {
    starterPrompt: msg(
      "From this meeting’s agenda and attendees, sum up the key conclusions and add a list of next steps",
    ),
    autoRun: false,
  },
  "builtin:project-brief": {
    starterPrompt: msg(
      "Write a review-ready project brief covering the background, core goals, milestones and risks",
    ),
    autoRun: false,
  },
  "builtin:weekly-report-deck": {
    starterPrompt: msg(
      "From this week’s key progress, metrics and next week’s plan, make a clearly structured report deck",
    ),
    autoRun: false,
  },
  "builtin:pitch-deck": {
    starterPrompt: msg(
      "Fill in each slide’s talking points following the problem, solution highlights, business model and roadmap",
    ),
    autoRun: false,
  },
  "builtin:budget-sheet": {
    starterPrompt: msg(
      "Complete the budget details by month and expense category, with sum formulas and notes on overspending alerts",
    ),
    autoRun: false,
  },
  "builtin:task-sheet": {
    starterPrompt: msg(
      "Organize the task list by priority, owner and due date, and add a status summary",
    ),
    autoRun: false,
  },
  "builtin:sales-dashboard": {
    starterPrompt: msg(
      "Analyze sales trends, regional distribution and high-value customer metrics, and draw out three key business insights",
    ),
    autoRun: false,
  },
  "builtin:kpi-dashboard": {
    starterPrompt: msg(
      "Compare this quarter’s targets with actual attainment, and flag the metrics that moved most with suggestions to improve",
    ),
    autoRun: false,
  },
  "builtin:tracker": {
    starterPrompt: msg(
      "Go through the tracked items by stage: their status, possible blockers and next actions",
    ),
    autoRun: false,
  },
  "builtin:poll-signup": {
    starterPrompt: msg(
      "Improve the order of the sign-up fields and the success message so people can fill it in quickly",
    ),
    autoRun: false,
  },
  "builtin:design-landing": {
    starterPrompt: msg(
      "Improve the visual hierarchy and spacing of the hero headline, feature sections and call-to-action buttons",
    ),
    autoRun: false,
  },
};

export function getTemplateLaunchMetadata(
  template: Pick<SpaceTemplate, "id" | "kind" | "title" | "description">,
  options?: { autoRun?: boolean },
): SpaceTemplateLaunchMetadata {
  const preset = STARTER_TEMPLATE_PROMPTS[template.id];
  const description = template.description?.trim();
  const starterPrompt = preset
    ? m(preset.starterPrompt)
    : description
      ? m(
          msg("Keep refining the “{title}” template: {description}", {
            title: template.title,
            description,
          }),
        )
      : m(
          msg("Help me refine the structure and key details of “{title}”", {
            title: template.title,
          }),
        );
  return {
    templateId: template.id,
    kind: template.kind,
    title: template.title,
    keepItemOpen: true,
    starterPrompt,
    prefillPrompt: starterPrompt,
    autoRun: options?.autoRun ?? preset?.autoRun ?? false,
  };
}

export function dispatchSpaceTemplateLaunch(detail: {
  item: PageTypedItem;
  launch: SpaceTemplateLaunchMetadata;
}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SPACE_TEMPLATE_LAUNCH_EVENT, { detail }));
}
function builtInApp(id: string) {
  const data = builtInData.get(id)?.data;
  try {
    return data ? parseAppItem(data) : null;
  } catch {
    return null;
  }
}

function TemplatePreview({ template }: { template: SpaceTemplate }) {
  const gt = useGT();

  const source = builtInData.get(template.id);
  const Icon = KIND_ICONS[template.kind];
  const preview = useMemo(() => {
    try {
      if (!source) return null;
      if (source.kind === "slides" && source.data) {
        const deck = parseSlidesDeck(source.data);
        const cover = coverSlide(deck);
        return cover ? <SlideView slide={cover} theme={deck.theme} width={232} /> : null;
      }
      if (source.kind === "sheet" && source.data) {
        const read = readSheetRange(parseSheetWorkbook(source.data), undefined, "A1:D6");
        return (
          <table
            className="w-full table-fixed border-collapse leading-tight"
            style={THUMBNAIL_TEXT_SMALL}
          >
            <tbody>
              {read.values.map((row, r) => (
                <tr key={r}>
                  {row.map((value, c) => (
                    <td
                      key={c}
                      className={cn(
                        "truncate border border-border/70 px-1 py-0.5",
                        r === 0 && "bg-[var(--color-background-elevated-secondary)] font-medium",
                      )}
                    >
                      {value === null ? (read.formulas[r]?.[c] ? gt("ƒx") : "") : String(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        );
      }
      if (source.kind === "app" && source.data && isDashboardPayload(source.data)) {
        return <DashboardThumbnail />;
      }
      if (source.kind === "app" && source.data) {
        const app = parseAppItem(source.data);
        return (
          <div className="pointer-events-none h-[130px] w-full overflow-hidden">
            <ReadonlyAppItemFrame
              context={{
                audience: "template",
                document: {
                  source: { sourceKind: "template-preview", templateId: template.id },
                  html: app.html,
                  publicMetadata: { title: template.title, revision: null },
                },
              }}
              className="h-[520px] w-[928px] origin-top-left scale-25 border-0"
            />
          </div>
        );
      }
      if (source.kind === "design" && source.data) {
        return (
          <DesignThumbnail
            canvas={parseDesignCanvas(source.data)}
            className="flex h-[130px] w-full items-center justify-center overflow-hidden"
          />
        );
      }
      if (source.kind === "page" && source.content) {
        return (
          <div
            className="w-full space-y-1 self-stretch p-3 text-left leading-snug text-muted-foreground"
            style={THUMBNAIL_TEXT}
          >
            {source.content
              .split("\n")
              .filter((line) => line.trim())
              .slice(0, 7)
              .map((line, index) => (
                <p
                  key={index}
                  className={cn("truncate", line.startsWith("#") && "font-medium text-foreground")}
                >
                  {line.replace(/^#+\s*/u, "").replaceAll("**", "")}
                </p>
              ))}
          </div>
        );
      }
    } catch {
      return null;
    }
    return null;
  }, [source, template.title]);
  return (
    <div className="flex h-[130px] items-center justify-center overflow-hidden rounded-control bg-[var(--color-background-elevated-secondary)]">
      {preview ?? <Icon className="size-6 text-muted-foreground" aria-hidden />}
    </div>
  );
}

export function TemplatePickerDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: string;
  scopeSpaceId: SpaceId | null;
  spaceId?: PageSpaceId | null;
  /** Preselects a kind (the 创建 menu's 幻灯片 → 从模板开始, for example). */
  initialKind?: SpaceTemplateKind;
  onCreated: (item: PageTypedItem, launch?: SpaceTemplateLaunchMetadata) => void;
  onLaunchTemplate?: (payload: {
    item: PageTypedItem;
    launch: SpaceTemplateLaunchMetadata;
  }) => void;
  /**
   * Saves a dashboard template as a real 应用页 (apps-runtime) and opens it. Without it, a
   * dashboard becomes a typed `app` item previewed in a sandbox.
   */
  createAppPage?: (input: {
    title: string;
    html: string;
    capabilities: readonly string[];
  }) => Promise<void>;
}) {
  const gt = useGT();
  const messages = useMessages();

  const client = useQueryClient();
  const [filter, setFilter] = useState<SpaceTemplateKind | "all">(props.initialKind ?? "all");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Each opening starts from the kind it was opened for, not the last filter used.
  useEffect(() => {
    if (props.open) setFilter(props.initialKind ?? "all");
  }, [props.open, props.initialKind]);
  const templatesKey = pageTypesQueryKeys.templates(props.account, props.scopeSpaceId);
  const query = useQuery({
    queryKey: templatesKey,
    queryFn: () => ensureNativeApi().pageTypes.templates.list({ scopeSpaceId: props.scopeSpaceId }),
    enabled: props.open,
  });
  const templates = (query.data?.templates ?? []).filter(
    (template) => filter === "all" || template.kind === filter,
  );
  const personal = templates.filter((template) => !template.builtIn);
  const builtIn = templates.filter((template) => template.builtIn);

  const pick = async (template: SpaceTemplate) => {
    setBusy(template.id);
    setError(null);
    try {
      const launch = getTemplateLaunchMetadata(template);
      const app = template.kind === "app" ? builtInApp(template.id) : null;
      if (app && props.createAppPage) {
        await props.createAppPage({
          title: template.title,
          html: app.html,
          capabilities: app.capabilities,
        });
        props.onOpenChange(false);
        return;
      }
      const item = await createSpaceItem(ensureNativeApi(), {
        scopeSpaceId: props.scopeSpaceId,
        kind: template.kind,
        title: template.title,
        templateId: template.id,
        spaceId: props.spaceId ?? null,
      });
      dispatchSpaceTemplateLaunch({ item, launch });
      props.onOpenChange(false);
      props.onCreated(item, launch);
      props.onLaunchTemplate?.({ item, launch });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Can’t create from this template."));
    } finally {
      setBusy(null);
    }
  };
  const remove = async (template: SpaceTemplate) => {
    try {
      await ensureNativeApi().pageTypes.templates.delete({
        scopeSpaceId: props.scopeSpaceId,
        templateId: template.id,
      });
      await client.invalidateQueries({ queryKey: templatesKey });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Can’t delete this template."));
    }
  };

  const grid = (items: readonly SpaceTemplate[]) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-3">
      {items.map((template) => {
        const Icon = KIND_ICONS[template.kind];
        const cardButton = (
          <button
            type="button"
            data-template-id={template.id}
            disabled={busy !== null}
            onClick={() => void pick(template)}
            className="flex w-full flex-col gap-2 rounded-card border border-border p-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            <TemplatePreview template={template} />
            <span className="flex items-center gap-1.5 px-1">
              <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate text-ui font-medium">{template.title}</span>
              {busy === template.id ? (
                <span className="ml-auto text-ui-xs text-muted-foreground">
                  <T>Creating…</T>
                </span>
              ) : null}
            </span>
          </button>
        );
        return (
          <div key={template.id} className="group relative">
            {template.description ? (
              <Tooltip>
                <TooltipTrigger render={cardButton} />
                <TooltipPopup>{template.description}</TooltipPopup>
              </Tooltip>
            ) : (
              cardButton
            )}
            {template.builtIn ? null : (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Delete template {title}", { title: template.title })}
                className="absolute top-3 right-3 bg-background opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => void remove(template)}
              >
                <TrashCanIcon />
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-[880px]" data-template-picker>
        <div className="flex max-h-[80vh] flex-col gap-4 p-5">
          <DialogTitle>
            <T>Start from template</T>
          </DialogTitle>
          <div className="flex gap-1" role="tablist" aria-label={gt("Template type")}>
            {FILTERS.map((entry) => (
              <Button
                key={entry.id}
                role="tab"
                aria-selected={filter === entry.id}
                // One tab stop: the dialog's first focus lands on the selected tab, not on 「全部」.
                tabIndex={filter === entry.id ? 0 : -1}
                size="xs"
                variant={filter === entry.id ? "secondary" : "ghost"}
                onClick={() => setFilter(entry.id)}
              >
                {messages(entry.label)}
              </Button>
            ))}
          </div>
          {error ? (
            <p role="alert" className="text-ui-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
            {query.isLoading ? (
              <p role="status" className="text-muted-foreground">
                <T>Loading templates…</T>
              </p>
            ) : null}
            {personal.length ? (
              <section className="space-y-2">
                <h3 className="text-ui-sm font-medium text-muted-foreground">
                  <T>My templates</T>
                </h3>
                {grid(personal)}
              </section>
            ) : null}
            {builtIn.length ? (
              <section className="space-y-2">
                {/* Only worth naming when the person has templates of their own above. */}
                {personal.length ? (
                  <h3 className="text-ui-sm font-medium text-muted-foreground">
                    <T>Moss templates</T>
                  </h3>
                ) : null}
                {grid(builtIn)}
              </section>
            ) : null}
            {!query.isLoading && templates.length === 0 ? (
              <p className="text-ui-sm text-muted-foreground">
                <T>No templates in this category yet</T>
              </p>
            ) : null}
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
