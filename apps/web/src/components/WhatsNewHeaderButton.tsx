// FILE: WhatsNewHeaderButton.tsx
// Purpose: Quiet post-update "What's new" button mounted in the top-right header slot, drawn
//          like the title bar's other text controls (the shared ChatHeaderButton). Never
//          auto-opens a modal; clicking opens MossWhatsNewDialog and marks the current version
//          seen.
// Layer: Top-bar chrome control

import {
  CHAT_SURFACE_CONTROL_IDLE_TEXT_CLASS_NAME,
  ChatHeaderButton,
} from "~/components/chat/chatHeaderControls";
import { cn } from "~/lib/utils";
import { useTranslation } from "~/localization";
import { useMossWhatsNew } from "~/whatsNew/useMossWhatsNew";
import type { MossRelease } from "~/whatsNew/mossReleases";

export interface WhatsNewHeaderButtonProps {
  readonly currentVersion?: string;
  readonly releases?: readonly MossRelease[];
  readonly className?: string;
}

export function WhatsNewHeaderButton({
  currentVersion,
  releases,
  className,
}: WhatsNewHeaderButtonProps) {
  const { t } = useTranslation();
  const { showButton, openDialog } = useMossWhatsNew({
    ...(currentVersion !== undefined ? { currentVersion } : {}),
    ...(releases !== undefined ? { releases } : {}),
  });

  if (!showButton) {
    return null;
  }

  return (
    <ChatHeaderButton
      type="button"
      tone="plain"
      data-testid="whats-new-header-button"
      className={cn("px-2", CHAT_SURFACE_CONTROL_IDLE_TEXT_CLASS_NAME, className)}
      onClick={openDialog}
    >
      {t("whatsNew.header.button")}
    </ChatHeaderButton>
  );
}
