import { DownloadIcon, FileIcon } from "~/lib/icons";
import { buildLocalImageUrl } from "~/lib/localImageUrls";
import { basenameOfPath } from "~/file-icons";
import { T } from "gt-react";

/** Artifact-tab scaffold matching Codex's office entry point.
 * The conversion reader is intentionally isolated so docx-preview/XlsxReader/
 * PptxReader can be added without changing workspace dispatch or chrome.
 */
export function OfficeArtifactPreview(props: {
  filePath: string;
  cwd: string | null;
  previewGrant?: string | null;
  cacheKey?: number;
}) {
  const name = basenameOfPath(props.filePath);
  const downloadUrl = buildLocalImageUrl({
    src: props.filePath,
    cwd: props.cwd ?? undefined,
    grant: props.previewGrant,
    cacheKey: props.cacheKey,
    download: true,
  });
  return (
    <div
      className="flex h-full min-h-0 flex-1 items-center justify-center p-6"
      data-artifact-tab="office"
    >
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <FileIcon className="size-12 text-muted-foreground" aria-hidden="true" />
        <p className="text-ui-lg font-medium">
          <T>Unable to render preview</T>
        </p>
        <p className="text-ui-sm text-muted-foreground">
          <T>Office artifact conversion is not available in this build.</T>
        </p>
        <a
          href={downloadUrl}
          download={name}
          className="inline-flex items-center gap-1.5 rounded-control border border-border px-3 py-1.5 text-ui-sm font-medium"
        >
          <DownloadIcon className="size-4" aria-hidden="true" /> <T>Download file</T>
        </a>
      </div>
    </div>
  );
}
