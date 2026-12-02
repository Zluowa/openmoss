import { HitArea } from "~/components/ui/hit-area";
import { useState } from "react";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Tabs } from "../ui/tabs";
import {
  MOSS_IMAGE_STYLES,
  MOSS_IMAGE_TEMPLATES,
  type MossImageStyle,
  type MossImageTemplate,
} from "./mossImagesDiscoveryCatalog";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface MossImagesDiscoveryProps {
  readonly resetKey: string;
  readonly disabled?: boolean;
  readonly selectedStyle: MossImageStyle | null;
  readonly onSelectStyle: (style: MossImageStyle | null) => void;
  readonly referenceCount: number;
  readonly supportsReferences: boolean;
  readonly onRequestReference: (source: "upload" | "recent") => void;
  readonly onUseTemplate: (template: MossImageTemplate) => void;
  readonly onGenerateTemplate?: (template: MossImageTemplate, aspectRatio: string) => void;
  readonly aspectRatio?: string;
  readonly canGenerate?: boolean;
  readonly templates?: readonly MossImageTemplate[];
  readonly styles?: readonly MossImageStyle[];
}

const DISCOVERY_TABS = [
  {
    id: "templates",
    get label() {
      return m(msg("Templates"));
    },
  },
  {
    id: "popular",
    get label() {
      return m(msg("Popular"));
    },
  },
] as const;
/** A picture tile: the picture at the card radius, its name under it on the paper (one
 *  paper, no gradient scrim or white text over the image). */
const DISCOVERY_TILE_CLASS_NAME = "group flex min-w-0 flex-col gap-1.5 rounded-card text-left";
const DISCOVERY_TILE_CAPTION_CLASS_NAME = "truncate px-0.5 text-ui-sm text-foreground";

function Preview({
  url,
  title,
  compact = false,
}: {
  url: string;
  title: string;
  compact?: boolean;
}) {
  const gt = useGT();

  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return (
    <div
      className={`relative w-full overflow-hidden bg-muted ${compact ? "aspect-[4/5] rounded-card" : "aspect-square rounded-card"}`}
    >
      {failed ? (
        <div
          role="img"
          aria-label={gt("{title} preview unavailable", { title })}
          className="flex h-full items-center justify-center p-4 text-center text-ui-sm text-muted-foreground"
        >
          <T>Preview unavailable. See the description.</T>
        </div>
      ) : (
        <img
          key={attempt}
          src={url}
          alt={gt("{title} template preview", { title })}
          className={`h-full w-full ${compact ? "object-cover" : "object-contain"}`}
          loading={compact ? "lazy" : "eager"}
          onError={() => setFailed(true)}
        />
      )}
      {failed && !compact && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="absolute bottom-3 left-1/2 -translate-x-1/2"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          <T>Reload preview</T>
        </Button>
      )}
    </div>
  );
}

function DiscoveryPanel({
  disabled = false,
  selectedStyle,
  onSelectStyle,
  referenceCount,
  supportsReferences,
  onRequestReference,
  onUseTemplate,
  onGenerateTemplate,
  aspectRatio = "1:1",
  canGenerate = true,
  templates = MOSS_IMAGE_TEMPLATES,
  styles = MOSS_IMAGE_STYLES,
}: MossImagesDiscoveryProps) {
  const gt = useGT();

  const [section, setSection] = useState<"templates" | "popular">("templates");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [ratio, setRatio] = useState(aspectRatio);
  const preview = templates.find((template) => template.id === previewId);
  const canUse =
    !disabled &&
    canGenerate &&
    preview &&
    (!preview.requiresReference || (supportsReferences && referenceCount > 0));
  return (
    <section aria-label={gt("Image inspiration and styles")} className="space-y-4 text-ui">
      <Tabs
        ariaLabel={gt("Image inspiration")}
        tabs={DISCOVERY_TABS}
        selected={section}
        onSelect={setSection}
        testId="image-discovery-tabs"
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {section === "templates"
          ? templates.map((template) => (
              <HitArea
                key={template.id}
                type="button"
                aria-label={gt("Preview {title}", { title: template.title })}
                disabled={disabled}
                className={DISCOVERY_TILE_CLASS_NAME}
                onClick={() => {
                  setRatio(aspectRatio);
                  setPreviewId(template.id);
                }}
              >
                <Preview url={template.previewUrl} title={template.title} compact />
                <span className={DISCOVERY_TILE_CAPTION_CLASS_NAME}>{template.title}</span>
              </HitArea>
            ))
          : styles.map((style) => (
              <HitArea
                key={style.id}
                type="button"
                aria-label={gt("Choose {title} style", { title: style.title })}
                aria-pressed={selectedStyle?.id === style.id}
                disabled={disabled || (style.requiresReference && !supportsReferences)}
                className={DISCOVERY_TILE_CLASS_NAME}
                onClick={() => {
                  onSelectStyle(style);
                }}
              >
                <Preview url={style.previewUrl} title={style.title} compact />
                <span className={DISCOVERY_TILE_CAPTION_CLASS_NAME}>{style.title}</span>
              </HitArea>
            ))}
      </div>
      {section === "popular" && selectedStyle && (
        <div className="flex items-center gap-2 text-ui-sm text-muted-foreground">
          <span>{selectedStyle.description}</span>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onSelectStyle(null)}>
            <T>Clear style</T>
          </Button>
        </div>
      )}
      <Dialog
        open={Boolean(preview)}
        onOpenChange={(open) => {
          if (!open) setPreviewId(null);
        }}
      >
        {preview && (
          <DialogPopup className="w-[min(800px,calc(100vw-32px))] max-w-[800px] p-4">
            <div className="grid gap-6 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
              <Preview
                key={`${preview.id}:${preview.previewUrl}`}
                url={preview.previewUrl}
                title={preview.title}
              />
              <div className="flex min-w-0 flex-col gap-5 py-2">
                <DialogTitle>{preview.title}</DialogTitle>
                <DialogDescription>{preview.description}</DialogDescription>
                <Collapsible className="text-ui-sm text-muted-foreground">
                  <CollapsibleTrigger>
                    <T>View description</T>
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <p className="mt-3 whitespace-pre-wrap">{preview.prompt}</p>
                  </CollapsiblePanel>
                </Collapsible>
                <div className="flex items-center justify-between gap-3 text-ui-sm">
                  <span>
                    <T>Aspect ratio</T>
                  </span>
                  <Select
                    value={ratio}
                    onValueChange={(value) => {
                      if (typeof value === "string") setRatio(value);
                    }}
                    disabled={disabled}
                  >
                    <SelectTrigger aria-label={gt("Template image ratio")} className="w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup surface="composer">
                      {["auto", "1:1", "2:3", "3:2", "16:9", "9:16"].map((value) => (
                        <SelectItem key={value} value={value}>
                          {value === "auto" ? gt("Auto") : value}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="space-y-2 text-ui-sm">
                  <span>
                    <T>Reference photo</T> {referenceCount > 0 ? `· ${referenceCount}` : ""}
                  </span>
                  {preview.requiresReference && (
                    <p role="status" className="text-muted-foreground">
                      {!supportsReferences
                        ? gt(
                            "The current model doesn't support reference images. Switch models first.",
                          )
                        : referenceCount > 0
                          ? gt("Reference image added.")
                          : gt("At least one reference image is required.")}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={disabled || !supportsReferences}
                      onClick={() => onRequestReference("upload")}
                    >
                      <T>Upload reference image</T>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={disabled || !supportsReferences}
                      onClick={() => onRequestReference("recent")}
                    >
                      <T>Choose from recent images</T>
                    </Button>
                  </div>
                </div>
                <div className="mt-auto flex items-center justify-end gap-2 pt-6">
                  <Button variant="ghost" onClick={() => setPreviewId(null)}>
                    <T>Cancel</T>
                  </Button>
                  <Button
                    disabled={!canUse}
                    onClick={() => {
                      if (!canUse) return;
                      setPreviewId(null);
                      if (onGenerateTemplate) onGenerateTemplate(preview, ratio);
                      else onUseTemplate(preview);
                    }}
                  >
                    {onGenerateTemplate ? gt("Try it") : gt("Use template")}
                  </Button>
                </div>
              </div>
            </div>
          </DialogPopup>
        )}
      </Dialog>
    </section>
  );
}

export function MossImagesDiscovery(props: MossImagesDiscoveryProps) {
  return <DiscoveryPanel key={props.resetKey} {...props} />;
}
