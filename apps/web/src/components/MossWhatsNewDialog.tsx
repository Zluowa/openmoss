// FILE: MossWhatsNewDialog.tsx
// Purpose: Calm post-update release-notes dialog opened only when the user clicks the
//          top-right "What's new" header button: releases newest first up to the running
//          version, each with the same heading and notes as Settings › 更新记录.
// Layer: Root overlay dialog

import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Empty } from "~/components/ui/empty";
import { useTranslation } from "~/localization";
import type { MossRelease } from "~/whatsNew/mossReleases";
import { useMossWhatsNew } from "~/whatsNew/useMossWhatsNew";
import { MossReleaseHeading, MossReleaseNotes } from "./settings/MossReleaseHistory";

export interface MossWhatsNewDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly releases: readonly MossRelease[];
}

export function MossWhatsNewDialog({ open, onOpenChange, releases }: MossWhatsNewDialogProps) {
  const { locale, t } = useTranslation();
  const zh = locale === "zh-CN";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        className="max-h-[min(720px,85vh)] max-w-lg gap-0 p-0"
        data-testid="moss-whats-new-dialog"
      >
        <DialogHeader className="border-b border-[color:var(--color-border)] !pb-3">
          <DialogTitle>{t("whatsNew.dialog.title")}</DialogTitle>
        </DialogHeader>
        <DialogPanel className="!pt-4">
          {releases.length === 0 ? (
            <Empty>{t("whatsNew.dialog.empty")}</Empty>
          ) : (
            <div className="flex flex-col gap-5">
              {releases.map((release) => (
                <MossWhatsNewReleaseSection key={release.version} release={release} zh={zh} />
              ))}
            </div>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function MossWhatsNewReleaseSection({
  release,
  zh,
}: {
  readonly release: MossRelease;
  readonly zh: boolean;
}) {
  return (
    <section
      className="flex flex-col gap-3 border-b border-[color:var(--color-border)] pb-5 last:border-0 last:pb-0"
      data-whats-new-release={release.version}
    >
      <h3 className="flex items-center gap-2">
        <MossReleaseHeading release={release} zh={zh} />
      </h3>
      <MossReleaseNotes release={release} zh={zh} />
    </section>
  );
}

export function MossWhatsNewDialogHost({
  currentVersion,
  releases: releasesOverride,
}: {
  readonly currentVersion?: string;
  readonly releases?: readonly MossRelease[];
}) {
  const { isDialogOpen, onDialogOpenChange, releases } = useMossWhatsNew({
    ...(currentVersion !== undefined ? { currentVersion } : {}),
    ...(releasesOverride !== undefined ? { releases: releasesOverride } : {}),
  });

  return (
    <MossWhatsNewDialog open={isDialogOpen} onOpenChange={onDialogOpenChange} releases={releases} />
  );
}
