import { T } from "gt-react";
import { Button } from "~/components/ui/button";
import { EditProvider, Virtualizer, type CreateEditor } from "@pierre/diffs/react";
import { useEffect, useState, type ReactNode } from "react";

import { PanelStateMessage } from "../chat/PanelStateMessage";
import { loadPierreEdit, resetPierreEditLoad } from "./pierreEdit";

export function CodeEditBoundary(props: { children: ReactNode }) {
  const [createEditor, setCreateEditor] = useState<CreateEditor<undefined> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    void loadPierreEdit().then(
      (module) => {
        if (active) {
          setCreateEditor(() => (options: Parameters<CreateEditor<undefined>>[0]) => {
            return new module.Editor(options);
          });
        }
      },
      () => {
        if (active) {
          resetPierreEditLoad();
          setLoadFailed(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  if (loadFailed) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
        <p className="text-ui text-muted-foreground">
          <T>Could not load the editor.</T>
        </p>
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => setAttempt((previous) => previous + 1)}
        >
          <T>Retry</T>
        </Button>
      </div>
    );
  }

  if (!createEditor) {
    return (
      <PanelStateMessage density="compact" fill="flex">
        <p>
          <T>Loading editor...</T>
        </p>
      </PanelStateMessage>
    );
  }
  // Limit the DOM rebuilt by line insertions to rows near the viewport.
  return (
    <Virtualizer className="min-h-0 flex-1 overflow-auto">
      <EditProvider createEditor={createEditor}>{props.children}</EditProvider>
    </Virtualizer>
  );
}
