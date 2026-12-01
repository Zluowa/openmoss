// FILE: MossReleaseHistory.tsx
// Purpose: Moss's own versions, newest first, each folding open to its short list of changes.
//          Shown in place under Settings › 通用 › 更新记录 (not as a second dialog) and inside the
//          stand-alone release history dialog. The release heading (version, then the date in
//          muted ink) and the notes are the one presentation the title bar's 新功能 dialog uses too.
// Layer: Settings UI
// Exports: MossReleaseHistory, MossReleaseHeading, MossReleaseNotes

import { useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { APP_VERSION } from "~/branding";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { DisclosureChevron } from "~/components/ui/DisclosureChevron";
import { cn } from "~/lib/utils";
import { SectionLabel } from "~/components/ui/section-label";
import { useTranslation } from "~/localization";
import {
  formatMossReleaseDate,
  mossReleasesUpTo,
  type MossRelease,
  type MossReleaseGroupKind,
} from "~/whatsNew/mossReleases";

const GROUP_ORDER: readonly MossReleaseGroupKind[] = ["feat", "improvement", "fix"];

const GROUP_LABEL_KEY: Record<
  MossReleaseGroupKind,
  "whatsNew.group.feat" | "whatsNew.group.improvement" | "whatsNew.group.fix"
> = {
  feat: "whatsNew.group.feat",
  improvement: "whatsNew.group.improvement",
  fix: "whatsNew.group.fix",
};

/** A release's heading: the version first, the date after it in muted ink. */
export function MossReleaseHeading({
  release,
  leading,
}: {
  readonly release: MossRelease;
  /** A disclosure chevron where the heading folds its notes. */
  readonly leading?: ReactNode;
}) {
  return (
    <>
      {leading}
      <span className="text-ui font-medium text-foreground tabular-nums">{release.version}</span>
      <span className="text-ui text-muted-foreground">{formatMossReleaseDate(release)}</span>
    </>
  );
}

/** A release's notes: grouped New / Improved / Fixed when the release has groups, else a list. */
export function MossReleaseNotes({
  release,
  className,
}: {
  readonly release: MossRelease;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const m = useMessages();
  const groups = release.groups;
  const listClassName = "m-0 flex list-disc flex-col gap-1.5 pl-5 text-ui text-muted-foreground";
  if (!groups || groups.length === 0) {
    return (
      <ul className={cn(listClassName, className)}>
        {release.notes.map((note) => (
          <li key={note}>{m(note)}</li>
        ))}
      </ul>
    );
  }
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {GROUP_ORDER.map((kind) => {
        const matching = groups.find((group) => group.kind === kind);
        const items = matching?.items ?? [];
        if (items.length === 0) return null;
        return (
          <div key={kind} className="flex flex-col gap-1.5">
            <SectionLabel as="h4" className="px-0">
              {t(GROUP_LABEL_KEY[kind])}
            </SectionLabel>
            <ul className={listClassName}>
              {items.map((item) => (
                <li key={item}>{m(item)}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function MossReleaseHistory({
  runningVersion = APP_VERSION,
  releases,
  className,
}: {
  readonly runningVersion?: string;
  readonly releases?: readonly MossRelease[];
  readonly className?: string;
}) {
  const shown = mossReleasesUpTo(runningVersion, releases);
  return (
    <ul className={cn("flex flex-col", className)} data-testid="moss-release-history">
      {shown.map((release, index) => (
        <MossReleaseRow
          key={release.version}
          release={release}
          defaultOpen={index === 0}
          isLast={index === shown.length - 1}
        />
      ))}
    </ul>
  );
}

function MossReleaseRow({
  release,
  defaultOpen,
  isLast,
}: {
  readonly release: MossRelease;
  readonly defaultOpen: boolean;
  readonly isLast: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <li
      className={cn(!isLast && "border-b border-[color:var(--color-border)]")}
      data-moss-release={release.version}
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex w-full cursor-interaction items-center gap-2 py-2 text-left">
          <MossReleaseHeading release={release} leading={<DisclosureChevron open={open} />} />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <MossReleaseNotes release={release} className="pb-2.5 pl-6" />
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}
