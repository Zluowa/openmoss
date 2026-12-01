import { useEffect, useState } from "react";
import type { DevsReportState, ThreadId } from "@moss/contracts";
import { useTranslation } from "../../localization";
import { readNativeApi } from "../../nativeApi";
import { DEVS_REPORT_CHANGED, getLocalDevsReportIds } from "./handleDevsReportSend";
import { T, Var } from "gt-react";

/**
 * The card says what is true now: still sending, received, Codex working, fix submitted, a
 * developer needed, a developer on it, or fixed. `delivered` is absent only from an older
 * server; `resolution` only once a developer has taken the report over.
 */
export function devsReportCardCopy(report: DevsReportState) {
  if (report.resolution === "fixed")
    return { title: "devs.fixed", detail: "devs.fixedDetail" } as const;
  if (report.resolution === "in-progress")
    return { title: "devs.inProgress", detail: "devs.inProgressDetail" } as const;
  switch (report.status) {
    case "failed":
      return report.delivered === false
        ? ({ title: "devs.notDelivered", detail: "devs.notDeliveredDetail" } as const)
        : ({ title: "devs.failed", detail: "devs.failedDetail" } as const);
    case "pull-request":
      return { title: "devs.pull-request", detail: "devs.pull-requestDetail" } as const;
    case "running":
      return { title: "devs.running", detail: "devs.runningDetail" } as const;
    default:
      if (report.delivered === false)
        return { title: "devs.sending", detail: "devs.sendingDetail" } as const;
      if (report.delivered === true)
        return { title: "devs.received", detail: "devs.receivedDetail" } as const;
      return { title: "devs.queued", detail: "devs.queuedDetail" } as const;
  }
}

/** The original chat keeps durable report receipts after navigation and restart. */
export function DevsReportStatus({ threadId }: { threadId: ThreadId }) {
  const { t, format } = useTranslation();
  const [reports, setReports] = useState<readonly DevsReportState[]>([]);
  useEffect(() => {
    let disposed = false;
    let pending = false;
    setReports([]);
    const refresh = async () => {
      if (pending || disposed) return;
      const list = readNativeApi()?.server.listDevsReports;
      if (!list) return;
      pending = true;
      try {
        const localIds = getLocalDevsReportIds(threadId);
        const [threadResult, localResult] = await Promise.all([
          list({ threadId }),
          localIds.length > 0 ? list({ reportIds: localIds }) : Promise.resolve(null),
        ]);
        if (!disposed) {
          if (!localResult || localResult.reports.length === 0) {
            setReports(threadResult.reports);
          } else {
            const merged = new Map<string, DevsReportState>();
            for (const item of threadResult.reports) merged.set(item.id, item);
            for (const item of localResult.reports) merged.set(item.id, item);
            setReports(
              [...merged.values()].sort(
                (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
              ),
            );
          }
        }
      } catch {
        /* Retain the last receipt while disconnected. */
      } finally {
        pending = false;
      }
    };
    void refresh();
    const interval = window.setInterval(() => {
      void refresh();
    }, 15_000);
    const changed = () => {
      void refresh();
    };
    window.addEventListener(DEVS_REPORT_CHANGED, changed);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener(DEVS_REPORT_CHANGED, changed);
    };
  }, [threadId]);
  if (!reports.length) return null;
  return (
    <aside
      className="mx-auto mb-2 flex max-w-3xl flex-col gap-2 px-3 text-ui-sm"
      aria-label={t("devs.aria")}
      aria-live="polite"
    >
      {reports.slice(-3).map((report) => {
        const engine = report.engine === "claude" ? "Claude" : "Codex";
        const copy = devsReportCardCopy(report);
        const attachments = report.attachments;
        return (
          <div
            key={report.id}
            className="rounded-card border border-border bg-muted/40 px-3 py-2"
            data-testid="devs-report-card"
            data-status={report.resolution ?? report.status}
          >
            <p className="font-medium">
              <T>
                @devs · <Var>{engine}</Var> ·
              </T>{" "}
              {t(copy.title)}
            </p>
            <p className="line-clamp-2 text-muted-foreground">{report.description}</p>
            <p className="text-muted-foreground">{format(copy.detail, { engine })}</p>
            {attachments && attachments.count > 0 ? (
              <p className="text-muted-foreground" data-testid="devs-report-attachments-status">
                {attachments.missed
                  ? format("devs.attachmentsMissed", {
                      count: attachments.count - attachments.delivered,
                    })
                  : attachments.delivered >= attachments.count
                    ? format("devs.attachmentsDelivered", { count: attachments.count })
                    : format("devs.attachmentsPending", {
                        delivered: attachments.delivered,
                        count: attachments.count,
                      })}
              </p>
            ) : null}
            {report.pullRequestUrl ? (
              <a
                className="underline"
                href={report.pullRequestUrl}
                target="_blank"
                rel="noreferrer"
              >
                {t("devs.viewPr")}
              </a>
            ) : null}
          </div>
        );
      })}
    </aside>
  );
}
