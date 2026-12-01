// FILE: dashboardCopy.ts
// Purpose: Every word the 数据看板 editor shows, in the language on screen.
// Layer: Web copy (same pattern as readonlyAppItemCopy)

import type { MossLocaleCode } from "~/uiLocale";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

function buildDashboardCopy(locale: MossLocaleCode) {
  return {
    kind: m(msg("Data dashboard", { $locale: locale })),
    refresh: m(msg("Refresh", { $locale: locale })),
    refreshTip: m(msg("Load every live source again", { $locale: locale })),
    loading: m(msg("Loading data…", { $locale: locale })),
    refreshing: m(msg("Refreshing…", { $locale: locale })),
    usePage: m(msg("Use the page", { $locale: locale })),
    editPage: m(msg("Edit words", { $locale: locale })),
    editLocked: {
      readOnly: m(msg("Read-only", { $locale: locale })),
      working: m(msg("Moss is changing it; edit when it''s done", { $locale: locale })),
      comments: m(msg("Turn off comments to edit", { $locale: locale })),
      draft: m(msg("Save or cancel the draft first", { $locale: locale })),
      history: m(msg("Go back to the latest version to edit", { $locale: locale })),
      empty: m(msg("No page yet", { $locale: locale })),
    },
    save: m(msg("Save", { $locale: locale })),
    saveCount: (count: number) =>
      m(
        msg("Save {count, plural, one {# change} other {# changes}}", {
          $locale: locale,
          count,
        }),
      ),
    cancel: m(msg("Cancel", { $locale: locale })),
    undo: m(msg("Undo", { $locale: locale })),
    redo: m(msg("Redo", { $locale: locale })),
    saved: m(msg("Saved", { $locale: locale })),
    design: m(msg("Look", { $locale: locale })),
    history: m(msg("History", { $locale: locale })),
    comments: m(msg("Comments", { $locale: locale })),
    commentsTip: m(msg("Comment on the page or send it to Moss", { $locale: locale })),
    sources: m(msg("Sources", { $locale: locale })),
    sourcesTip: m(msg("Sources: where each number comes from", { $locale: locale })),
    sourcesHide: m(msg("Hide sources", { $locale: locale })),
    sourcesTipAttention: (count: number) =>
      m(
        msg(
          "Sources: where each number comes from ({count, plural, one {# source needs attention} other {# sources need attention}})",
          { $locale: locale, count },
        ),
      ),
    sourcesHideAttention: (count: number) =>
      m(
        msg(
          "Hide sources ({count, plural, one {# source needs attention} other {# sources need attention}})",
          { $locale: locale, count },
        ),
      ),
    close: m(msg("Close", { $locale: locale })),
    pickHint: m(
      msg("Click a number or chart on the page to see where it comes from.", { $locale: locale }),
    ),
    noSources: m(msg("No sources yet.", { $locale: locale })),
    groupFiles: m(msg("Files", { $locale: locale })),
    groupCalcs: m(msg("Calculations", { $locale: locale })),
    rows: (count: number) =>
      m(msg("{count, plural, one {# row} other {# rows}}", { $locale: locale, count })),
    value: m(msg("A value", { $locale: locale })),
    notLoaded: m(msg("Not loaded", { $locale: locale })),
    notUsed: m(msg("Not used by the page", { $locale: locale })),
    failed: m(msg("Didn''t load", { $locale: locale })),
    stale: m(msg("May be stale", { $locale: locale })),
    back: m(msg("Back to sources", { $locale: locale })),
    query: m(msg("Query", { $locale: locale })),
    transform: m(msg("Transform", { $locale: locale })),
    result: m(msg("Result", { $locale: locale })),
    file: m(msg("File", { $locale: locale })),
    formula: m(msg("Formula", { $locale: locale })),
    inputs: m(msg("Inputs", { $locale: locale })),
    inputsList: (inputs: string) => m(msg("Inputs: {inputs}", { $locale: locale, inputs })),
    downloadCsv: m(msg("Download CSV", { $locale: locale })),
    editFile: m(msg("Edit file", { $locale: locale })),
    replaceFile: m(msg("Replace with a file…", { $locale: locale })),
    editQuery: m(msg("Edit query", { $locale: locale })),
    argsInvalid: m(msg("Arguments must be a JSON object.", { $locale: locale })),
    test: m(msg("Test without saving", { $locale: locale })),
    testResult: m(msg("Test result", { $locale: locale })),
    fileHint: m(
      msg(
        ".csv, .tsv or .json, saved as UTF-8, up to 15 MB. Files over 1.5 MB are kept in the Library.",
        { $locale: locale },
      ),
    ),
    fileInLibrary: m(
      msg("Kept in the Library: too large to edit as text here; replace it with another file.", {
        $locale: locale,
      }),
    ),
    fileTooLarge: m(msg("That file is too large. Choose one under 15 MB.", { $locale: locale })),
    fileNotUtf8: m(
      msg("That file isn''t UTF-8. Save it as CSV UTF-8 and choose it again.", {
        $locale: locale,
      }),
    ),
    updatedAt: (when: string) => m(msg("Updated {when}", { $locale: locale, when })),
    updatedUnknown: m(msg("Update time not recorded", { $locale: locale })),
    noRows: m(msg("No data", { $locale: locale })),
    moreRows: (shown: number, total: number) =>
      m(msg("Showing the first {shown} of {total} rows", { $locale: locale, shown, total })),
    whatError: m(msg("What the error said", { $locale: locale })),
    copyError: m(msg("Copy", { $locale: locale })),
    askFix: m(msg("Ask Moss to fix", { $locale: locale })),
    askFixRequest: (details: string) =>
      m(msg("Ask Moss to fix: {details}", { $locale: locale, details })),
    refreshData: m(msg("Refresh data", { $locale: locale })),
    refreshDataWhen: (when: string) => m(msg("Refresh data: {when}", { $locale: locale, when })),
    whenOpened: m(msg("When someone opens it", { $locale: locale })),
    updates: {
      viewed: m(msg("On each visit", { $locale: locale })),
      "5min": m(msg("After 5 minutes", { $locale: locale })),
      hour: m(msg("After an hour", { $locale: locale })),
      day: m(msg("After a day", { $locale: locale })),
      week: m(msg("After a week", { $locale: locale })),
    } as Record<string, string>,
    minutesAfter: (minutes: number) =>
      minutes % 1440 === 0
        ? m(
            msg("After {count, plural, one {# day} other {# days}}", {
              $locale: locale,
              count: minutes / 1440,
            }),
          )
        : minutes % 60 === 0
          ? m(
              msg("After {count, plural, one {# hour} other {# hours}}", {
                $locale: locale,
                count: minutes / 60,
              }),
            )
          : m(
              msg("After {count, plural, one {# minute} other {# minutes}}", {
                $locale: locale,
                count: minutes,
              }),
            ),
    noticeFailed: (count: number) =>
      m(
        msg("{count, plural, one {A source didn''t load.} other {# sources didn''t load.}}", {
          $locale: locale,
          count,
        }),
      ),
    noticeFaults: m(msg("Something on the page stopped working.", { $locale: locale })),
    open: m(msg("Open", { $locale: locale })),
    dismiss: m(msg("Dismiss", { $locale: locale })),
    emptyTitle: m(msg("Nothing here yet", { $locale: locale })),
    emptyBody: m(
      msg("Say what data you want to see and Moss will build the dashboard.", {
        $locale: locale,
      }),
    ),
    emptyWorking: m(msg("Moss is making your dashboard…", { $locale: locale })),
    forms: {
      dashboard: m(msg("Dashboard", { $locale: locale })),
      "visual-analysis": m(msg("Visual analysis", { $locale: locale })),
      "scroll-story": m(msg("Scroll story", { $locale: locale })),
      "visual-short": m(msg("Short visual", { $locale: locale })),
    } as Record<string, string>,
    formsHint: m(msg("Pick a shape", { $locale: locale })),
    askPlaceholder: m(msg("Ask Moss to change this dashboard…", { $locale: locale })),
    askSelected: (text: string) => m(msg("About “{text}”", { $locale: locale, text })),
    send: m(msg("Send", { $locale: locale })),
    noAgent: m(msg("No agent is ready. Pick a model in a chat first.", { $locale: locale })),
    asked: m(msg("Sent to Moss", { $locale: locale })),
    lookTitle: m(msg("Dashboard look", { $locale: locale })),
    looks: m(msg("Looks", { $locale: locale })),
    lookDefault: m(msg("Default", { $locale: locale })),
    formsTitle: m(msg("Try another shape", { $locale: locale })),
    formsBody: m(
      msg(
        "Moss rebuilds the page in that shape from the same data. The old version stays in History.",
        { $locale: locale },
      ),
    ),
    remake: m(msg("Ask Moss to rebuild", { $locale: locale })),
    remakeRequest: (form: string) =>
      m(msg("Ask Moss to rebuild as: {form}", { $locale: locale, form })),
    historyEmpty: m(msg("No earlier versions yet.", { $locale: locale })),
    historyCurrent: m(msg("Current", { $locale: locale })),
    historyBy: { me: m(msg("Me", { $locale: locale })), moss: "Moss" },
    historyViewing: m(msg("Viewing an earlier version with today''s data.", { $locale: locale })),
    historyBack: m(msg("Back to latest", { $locale: locale })),
    restore: m(msg("Restore this version", { $locale: locale })),
    restored: m(msg("Restored", { $locale: locale })),
    restoreFailed: m(msg("Couldn''t restore. Try again.", { $locale: locale })),
    saveFailed: m(msg("Couldn''t save. Try again.", { $locale: locale })),
    liveBlocked: m(
      msg("This query changes data, so the dashboard won''t run it.", { $locale: locale }),
    ),
    liveUnavailable: m(msg("That connection can''t be used right now.", { $locale: locale })),
    liveMissing: m(
      msg("That connection isn''t set up. Connect it in Settings first.", { $locale: locale }),
    ),
    invalid: m(msg("This dashboard can''t be opened.", { $locale: locale })),
    frameTimeout: m(msg("The dashboard didn''t open. Open it again.", { $locale: locale })),
    sample: m(msg("Sample", { $locale: locale })),
    draftReady: m(
      msg("Draft: it replaces the dashboard only when you save; cancel drops it.", {
        $locale: locale,
      }),
    ),
    draftWaiting: m(
      msg("The draft hasn''t started. Cancel to go back to the dashboard.", { $locale: locale }),
    ),
    draftWorking: m(msg("Moss is making the draft…", { $locale: locale })),
    draftShowSaved: m(msg("Show the saved one", { $locale: locale })),
    draftShowDraft: m(msg("Show the draft", { $locale: locale })),
    draftShowingSaved: m(msg("Showing the saved dashboard.", { $locale: locale })),
    draftSave: m(msg("Save draft", { $locale: locale })),
    draftCancel: m(msg("Cancel draft", { $locale: locale })),
    draftSaved: m(msg("The draft replaced the dashboard", { $locale: locale })),
    draftDiscarded: m(msg("Draft discarded", { $locale: locale })),
    draftOpen: m(msg("Save or cancel the draft first", { $locale: locale })),
    style: m(msg("Style", { $locale: locale })),
    styleAdjusted: m(msg("Adjusted", { $locale: locale })),
    stylePage: m(msg("Page colour", { $locale: locale })),
    styleCard: m(msg("Cards", { $locale: locale })),
    styleText: m(msg("Text", { $locale: locale })),
    styleCharts: m(msg("Chart colours", { $locale: locale })),
    styleFont: m(msg("Font", { $locale: locale })),
    styleSize: m(msg("Text size", { $locale: locale })),
    fonts: {
      sans: m(msg("Sans", { $locale: locale })),
      serif: m(msg("Serif", { $locale: locale })),
      mono: m(msg("Mono", { $locale: locale })),
    } as Record<string, string>,
    styleHint: m(
      msg("Changes the current light or dark look only. Saved when you save.", {
        $locale: locale,
      }),
    ),
    styleSave: m(msg("Save style", { $locale: locale })),
    styleCancel: m(msg("Cancel", { $locale: locale })),
    styleUndo: m(msg("Undo", { $locale: locale })),
    readAloud: m(msg("Read aloud", { $locale: locale })),
    readStop: m(msg("Stop reading", { $locale: locale })),
    readUnavailable: m(msg("No voice to read with on this computer", { $locale: locale })),
    diffTitle: m(msg("Compared with now", { $locale: locale })),
    diffNone: m(msg("Same as now.", { $locale: locale })),
    diffTooBig: m(msg("Too much changed to show line by line.", { $locale: locale })),
    diffAdded: (n: number) => `+${n}`,
    diffRemoved: (n: number) => `−${n}`,
    savedQueries: m(msg("Saved earlier", { $locale: locale })),
    restoreQuery: m(msg("Put back in the fields", { $locale: locale })),
    lookQuestion: m(msg("Look", { $locale: locale })),
    systemTitle: m(msg("Design system", { $locale: locale })),
    systemStored: m(msg("A design system in this Space", { $locale: locale })),
    systemUpdate: m(msg("Update to latest", { $locale: locale })),
    systemNone: m(msg("Use no design system", { $locale: locale })),
    askMoss: m(msg("Ask Moss", { $locale: locale })),
    mossUpdating: m(msg("Moss · Updating charts…", { $locale: locale })),
    mossUpdated: m(msg("Moss updated the dashboard", { $locale: locale })),
    undoMossEdit: m(msg("Undo Moss changes", { $locale: locale })),
    undoneMossEdit: m(msg("Reverted Moss changes", { $locale: locale })),
  };
}
export type DashboardCopy = ReturnType<typeof buildDashboardCopy>;

const copies = new Map<MossLocaleCode, DashboardCopy>();

export function dashboardCopy(locale: MossLocaleCode): DashboardCopy {
  let copy = copies.get(locale);
  if (!copy) {
    copy = buildDashboardCopy(locale);
    copies.set(locale, copy);
  }
  return copy;
}
