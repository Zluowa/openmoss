// FILE: FileCommentsSummaryChip.tsx
// Purpose: Renders the compact file-comment count chip used in composer and user bubbles.
// Layer: Chat attachment presentation

import { pluralize } from "@moss/shared/text";

import { formatFileCommentLabel } from "~/lib/fileComments";
import { MessageCircleIcon } from "~/lib/icons";
import { AttachmentSummaryChip } from "./AttachmentSummaryChip";
import { useGT } from "gt-react";

// Minimal shape shared by composer drafts (FileCommentDraft) and parsed bubble
// entries (ParsedFileCommentEntry) so one chip renders both without an id.
interface FileCommentChipEntry {
  path: string;
  startLine: number;
  endLine: number;
  text: string;
}

interface FileCommentsSummaryChipProps {
  comments: ReadonlyArray<FileCommentChipEntry>;
  onRemove?: (() => void) | undefined;
}

function commentCountLabel(count: number): string {
  return `${count} ${pluralize(count, "comment")}`;
}

export function FileCommentsSummaryChip(props: FileCommentsSummaryChipProps) {
  const gt = useGT();

  if (props.comments.length === 0) {
    return null;
  }

  return (
    <AttachmentSummaryChip
      icon={MessageCircleIcon}
      label={commentCountLabel(props.comments.length)}
      removeLabel={gt("Remove comments")}
      onRemove={props.onRemove}
      tooltip={props.comments.map((comment, index) => (
        <div key={`${formatFileCommentLabel(comment)}:${index}`} className="space-y-0.5">
          <p className="text-ui-sm font-medium text-muted-foreground" data-translation-skip="true">
            {formatFileCommentLabel(comment)}
          </p>
          <p className="text-ui leading-relaxed" data-translation-skip="true">
            {comment.text}
          </p>
        </div>
      ))}
    />
  );
}
