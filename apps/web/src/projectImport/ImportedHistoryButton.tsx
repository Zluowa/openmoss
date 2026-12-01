import { ThreadId, type LoadProjectImportHistoryResult } from "@moss/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { expensiveReadErrorRefetchInterval } from "~/lib/expensiveReadRetry";
import { ensureNativeApi } from "~/nativeApi";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

type HistoryState = LoadProjectImportHistoryResult & {
  threadId: string;
  loading: boolean;
  error: unknown;
  failureCount: number;
};
const EMPTY_MESSAGES: LoadProjectImportHistoryResult["messages"] = [];

export function useImportedHistory(threadId: string, enabled: boolean) {
  const gt = useGT();

  const [state, setState] = useState<HistoryState | null>(null);
  const generation = useRef(0);
  const requestPending = useRef(false);
  const loadPage = useCallback(
    async (cursor: string | null = null) => {
      if (requestPending.current || !enabled) return;
      requestPending.current = true;
      const requestGeneration = generation.current;
      setState((previous) => ({
        threadId,
        messages: previous?.threadId === threadId ? previous.messages : EMPTY_MESSAGES,
        nextCursor: cursor,
        loading: true,
        error: null,
        failureCount: previous?.threadId === threadId ? previous.failureCount : 0,
      }));
      try {
        const result = await ensureNativeApi().orchestration.loadProjectImportHistory({
          threadId: ThreadId.makeUnsafe(threadId),
          ...(cursor ? { cursor } : {}),
        });
        if (generation.current !== requestGeneration) return;
        setState((previous) => {
          const existing = previous?.threadId === threadId ? previous.messages : EMPTY_MESSAGES;
          const ids = new Set(existing.map((message) => message.messageId));
          return {
            threadId,
            nextCursor: result.nextCursor,
            messages: [
              ...result.messages.filter((message) => !ids.has(message.messageId)),
              ...existing,
            ],
            loading: false,
            error: null,
            failureCount: 0,
          };
        });
      } catch (error) {
        if (generation.current !== requestGeneration) return;
        setState((previous) => ({
          threadId,
          nextCursor: cursor,
          messages: previous?.threadId === threadId ? previous.messages : EMPTY_MESSAGES,
          loading: false,
          error,
          failureCount: (previous?.threadId === threadId ? previous.failureCount : 0) + 1,
        }));
      } finally {
        if (generation.current === requestGeneration) requestPending.current = false;
      }
    },
    [threadId, enabled],
  );

  useEffect(() => {
    generation.current += 1;
    requestPending.current = false;
    setState(null);
    void loadPage();
    return () => {
      generation.current += 1;
    };
  }, [loadPage]);

  const current = enabled && state?.threadId === threadId ? state : null;
  const load = useCallback(() => loadPage(current?.nextCursor), [loadPage, current?.nextCursor]);
  const retryDelay = expensiveReadErrorRefetchInterval({
    state: { error: current?.error, errorUpdateCount: current?.failureCount ?? 0 },
  });
  useEffect(() => {
    if (retryDelay === false) return;
    const timer = setTimeout(() => {
      void load();
    }, retryDelay);
    return () => clearTimeout(timer);
  }, [load, retryDelay, current?.failureCount]);

  return {
    messages: current?.messages ?? EMPTY_MESSAGES,
    nextCursor: current?.nextCursor ?? null,
    loading: (current?.loading ?? false) || retryDelay !== false,
    error:
      retryDelay !== false || !current?.error
        ? null
        : current.error instanceof Error
          ? current.error.message
          : gt("Could not load history."),
    load,
  };
}

/**
 * Loads a chat's earlier messages. Once every message is here it shows nothing: a 「对话开始」
 * marker and a 「跳到第一条消息」 button above a first message already in view say nothing a
 * person can act on (walk H-13).
 */
export function ImportedHistoryButton({
  history,
  onFirstMessage,
  loadLabel = m(msg("Load earlier messages")),
}: {
  history: { nextCursor: unknown; loading: boolean; error: string | null; load: () => unknown };
  onFirstMessage?: () => void;
  loadLabel?: string;
}) {
  const gt = useGT();

  const complete = !history.nextCursor && !history.error && !history.loading;
  if (complete) return null;
  return (
    <div
      className="flex flex-col items-center gap-1 px-3 pb-4 text-ui-sm text-muted-foreground"
      data-scroll-anchor-ignore
    >
      <Button
        size="sm"
        variant="ghost"
        disabled={history.loading}
        onClick={() => {
          void history.load();
        }}
      >
        {history.loading
          ? gt("Loading earlier messages…")
          : history.error
            ? gt("Retry loading earlier messages")
            : loadLabel}
      </Button>
      {onFirstMessage && history.nextCursor ? (
        <Button size="sm" variant="ghost" disabled={history.loading} onClick={onFirstMessage}>
          <T>Go to first message</T>
        </Button>
      ) : null}
      {history.error ? (
        <p role="alert" className="max-w-prose text-center text-ui-xs text-destructive">
          {history.error}
        </p>
      ) : null}
    </div>
  );
}
