// FILE: ComposerQuickChatReferenceCard.tsx
// Purpose: Render a durable Quick Chat conversation reference as a compact
//   composer attachment instead of exposing its serialized context payload.
// Layer: Chat composer presentation

import { ChatBubbleIcon } from "~/lib/icons";
import type { QuickChatReference } from "~/lib/quickChatReference";

import { AttachmentCard } from "./AttachmentCard";
import { useGT } from "gt-react";

export function ComposerQuickChatReferenceCard({
  reference,
  onRemove,
}: {
  readonly reference: QuickChatReference;
  readonly onRemove: () => void;
}) {
  const gt = useGT();

  return (
    <AttachmentCard
      size="sm"
      icon={<ChatBubbleIcon className="size-3" />}
      title={reference.title}
      subtitle={gt("Quick Chat reference")}
      onRemove={onRemove}
      removeLabel={gt("Remove Quick Chat reference ({title})", { title: reference.title })}
      data-quick-chat-reference-id={reference.conversationId}
      aria-label={gt("Quick Chat reference: {title}", { title: reference.title })}
    />
  );
}
