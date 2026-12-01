import { Button } from "~/components/ui/button";
import { T } from "gt-react";

export function ExpiredSidechatNotice({ onStartNew }: { readonly onStartNew: () => void }) {
  return (
    <div
      className="mb-2 flex items-center justify-between gap-3 rounded-card border border-[color:var(--color-border-light)] bg-[var(--color-background-elevated-primary-opaque)] px-3 py-2 text-ui"
      role="status"
    >
      <span className="min-w-0 text-[var(--color-text-foreground-secondary)]">
        <T>This side chat expired after a period of inactivity. Start a new side chat.</T>
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onStartNew}>
        <T>Start new</T>
      </Button>
    </div>
  );
}
