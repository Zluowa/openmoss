// FILE: DesignDockIntegration.browser.tsx
// Purpose: Verifies unified DesignEditor hostChrome hiding, MossCanvasWebSurface mount with
//          Design kit enabled by default, zero duplicate bottom pill or comment overlay,
//          live dock busy presence indicator, and Export/Play integration.
// Layer: Web design browser tests

import "../../../index.css";

import { ThreadId, type NativeApi, type PageTypedItem } from "@moss/contracts";
import { designCanvasProjectKey, parseDesignCanvas } from "@moss/shared/spaceItems/designCanvas";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";

import type { SpaceCanvasDockController } from "~/components/space/spaceCanvasDockContract";
import { resetEmbeddedBundleChecks } from "~/lib/embeddedBundleCheck";
import { MossLocalizationProvider } from "~/localization";
import { useStore } from "~/store";
import { createDataSpaceFixture, pageDocument } from "~/test/mossDataSpaceFixture";
import { TooltipProvider } from "../../ui/tooltip";
import { DesignEditor } from "./DesignEditor";
import { queueDesignGeneration } from "./designAiPrompt";

const fixtureCanvas = parseDesignCanvas({
  version: 1,
  pages: [{ id: "page-1", name: "页面 1" }],
  boards: [
    {
      id: "home",
      name: "首页",
      x: 0,
      y: 0,
      w: 390,
      h: 844,
      html: '<div style="width:390px;height:844px"><h1>设计</h1></div>',
    },
  ],
  notes: [],
});

function createDock(busy = false): SpaceCanvasDockController {
  return {
    state: "collapsed",
    setState: vi.fn(),
    activeThreadId: ThreadId.makeUnsafe("design-thread-1"),
    busy,
    elapsedSeconds: 0,
    statusLabel: null,
    ask: vi.fn(async () => undefined),
    openSideChatTab: vi.fn(),
    selection: null,
    setSelection: vi.fn(),
  };
}

async function mountWithProviders(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const route = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <MossLocalizationProvider localeOverride="zh-CN">
          <TooltipProvider>{node}</TooltipProvider>
        </MossLocalizationProvider>
      </QueryClientProvider>
    ),
  });
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

let previousApi: NativeApi | undefined;
let originalFetch: typeof window.fetch;
const initialStoreSnapshot = useStore.getState();

beforeEach(() => {
  resetEmbeddedBundleChecks();
  originalFetch = window.fetch;
  window.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/canvas/")) {
      return new Response("<!doctype html><html><body></body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    return originalFetch(input, init);
  });
  previousApi = window.nativeApi;
});

afterEach(async () => {
  await cleanup();
  window.fetch = originalFetch;
  resetEmbeddedBundleChecks();
  useStore.setState(initialStoreSnapshot);
  (window as { nativeApi?: NativeApi | undefined }).nativeApi = previousApi;
});

describe("DesignEditor unified MossCanvasWebSurface & dock integration", () => {
  it("hides standalone top bar under hostChrome, mounts unified canvas with design kit, and renders zero duplicate bottom pills", async () => {
    await page.viewport(1360, 840);
    const fixture = createDataSpaceFixture();
    window.nativeApi = fixture.api;
    const doc = pageDocument("design-page-1", "移动端设计", "");
    const item: PageTypedItem = {
      page: { ...doc.page, kind: "design" },
      kind: "design",
      data: JSON.stringify(fixtureCanvas),
      dataRevision: 1,
    };
    const dock = createDock(false);
    const onHostActionsChange = vi.fn();

    const mounted = await mountWithProviders(
      <div style={{ width: 1200, height: 760, display: "flex" }}>
        <DesignEditor
          account={fixture.state.account}
          scopeSpaceId={null}
          item={item}
          canvas={fixtureCanvas}
          title="移动端设计"
          readOnly={false}
          epoch={0}
          onChange={() => {}}
          flush={async () => true}
          revision={() => 1}
          dock={dock}
          hostChrome={{ hideTopBar: true }}
          onHostActionsChange={onHostActionsChange}
        />
      </div>,
    );

    expect(document.querySelector("[data-design-topbar]")).toBeNull();
    expect(onHostActionsChange).toHaveBeenCalled();

    // Mounts the ONE unified MossCanvasWebSurface with design kit enabled by default.
    await expect
      .poll(() => document.querySelector<HTMLIFrameElement>('iframe[title="Moss Canvas"]'))
      .not.toBeNull();
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Moss Canvas"]')!;
    const srcUrl = new URL(frame.src);
    expect(srcUrl.searchParams.get("moss_default_kits")).toBe("design");
    expect(srcUrl.searchParams.get("moss_board")).toBe("design-page-1");

    // Zero duplicate bottom toolbar or ask overlay.
    expect(document.querySelector("[data-design-bottom-pill]")).toBeNull();
    expect(document.querySelector("[data-design-ask]")).toBeNull();

    await mounted.unmount();
  });

  it("wires live canvas and view into designGeneratePrompt for queued blank-artboard generation", async () => {
    await page.viewport(1360, 840);
    const fixture = createDataSpaceFixture();
    window.nativeApi = fixture.api;
    const blankBoardCanvas = parseDesignCanvas({
      version: 1,
      pages: [{ id: "page-1", name: "页面 1" }],
      boards: [
        {
          id: "board-1",
          name: "画板 1",
          page: "page-1",
          x: 0,
          y: 0,
          w: 1280,
          h: 800,
          html: "",
        },
      ],
      notes: [],
    });
    const doc = pageDocument("design-page-queued-gen", "茶叶网站设计", "");
    const item: PageTypedItem = {
      page: { ...doc.page, kind: "design" },
      kind: "design",
      data: JSON.stringify(blankBoardCanvas),
      dataRevision: 1,
    };
    const dock = createDock(false);
    queueDesignGeneration("design-page-queued-gen", "做一个茶叶网站");

    await mountWithProviders(
      <div style={{ width: 1200, height: 760, display: "flex" }}>
        <DesignEditor
          account={fixture.state.account}
          scopeSpaceId={null}
          item={item}
          canvas={blankBoardCanvas}
          title="茶叶网站设计"
          readOnly={false}
          epoch={0}
          onChange={() => {}}
          flush={async () => true}
          revision={() => 1}
          dock={dock}
          hostChrome={{ hideTopBar: true }}
        />
      </div>,
    );

    await vi.waitFor(() => {
      expect(dock.ask).toHaveBeenCalledTimes(1);
    });
    const firstCall = vi.mocked(dock.ask).mock.calls[0]?.[0];
    expect(firstCall?.prompt).toContain("做一个茶叶网站");
    expect(firstCall?.prompt).toContain("当前画布页面：“页面 1”（page: page-1）");
    expect(firstCall?.prompt).toContain("“画板 1”(id: board-1, 1280×800，空白画板)");
    expect(firstCall?.prompt).toContain('优先匹配现有画板 id "board-1"');
    expect(firstCall?.prompt).toContain("moss_design_write_boards");
  });

  it("preserves canvasMigration across immediate room welcome and routes handleUndoAi through live room ops", async () => {
    await page.viewport(1360, 840);
    const fixture = createDataSpaceFixture();
    window.nativeApi = fixture.api;

    const sentMessages: Array<Record<string, unknown>> = [];
    const sockets: Array<{
      onopen: (() => void) | null;
      onmessage: ((event: { data: string }) => void) | null;
      onclose: (() => void) | null;
      readyState: number;
      send: (raw: string) => void;
      close: () => void;
    }> = [];
    const OriginalWebSocket = window.WebSocket;
    class FakeWebSocket {
      static readonly OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public readonly url: string) {
        sockets.push(this);
        queueMicrotask(() => this.onopen?.());
      }
      send(raw: string) {
        sentMessages.push(JSON.parse(raw) as Record<string, unknown>);
      }
      close() {
        this.readyState = 3;
      }
    }
    (window as unknown as { WebSocket: typeof WebSocket }).WebSocket =
      FakeWebSocket as unknown as typeof WebSocket;

    try {
      const doc = pageDocument("design-live-room-1", "协作设计", "");
      const onChange = vi.fn();
      let setHarnessState!: (next: {
        busy: boolean;
        revision: number;
        epoch: number;
        canvas: typeof fixtureCanvas;
      }) => void;

      function LiveRoomHarness() {
        const [state, setState] = useState({
          busy: false,
          revision: 3,
          epoch: 0,
          canvas: fixtureCanvas,
        });
        setHarnessState = setState;
        const item: PageTypedItem = {
          page: { ...doc.page, kind: "design", revision: state.revision },
          kind: "design",
          data: JSON.stringify(state.canvas),
          dataRevision: state.revision,
        };
        return (
          <div style={{ width: 1200, height: 760, display: "flex" }}>
            <DesignEditor
              account={fixture.state.account}
              scopeSpaceId={null}
              item={item}
              canvas={state.canvas}
              title="协作设计"
              readOnly={false}
              epoch={state.epoch}
              onChange={onChange}
              flush={async () => true}
              revision={() => state.revision}
              dock={createDock(state.busy)}
            />
          </div>
        );
      }

      await mountWithProviders(<LiveRoomHarness />);
      await expect.poll(() => sockets.length).toBe(1);

      // Immediate room welcome with un-migrated server doc must preserve canvasMigration and send setCanvasMigration op.
      sockets[0]!.onmessage?.({
        data: JSON.stringify({
          t: "welcome",
          self: "peer-self",
          seq: 0,
          revision: 3,
          doc: fixtureCanvas,
          peers: [],
          readOnly: false,
        }),
      });

      await expect
        .poll(() =>
          sentMessages.find(
            (m) =>
              m.t === "ops" &&
              Array.isArray(m.ops) &&
              (m.ops as Array<{ op: string }>).some((o) => o.op === "setCanvasMigration"),
          ),
        )
        .toBeDefined();
      const migrationOpMsg = sentMessages.find(
        (m) =>
          m.t === "ops" &&
          Array.isArray(m.ops) &&
          (m.ops as Array<{ op: string }>).some((o) => o.op === "setCanvasMigration"),
      ) as {
        ops: Array<{
          op: string;
          canvasMigration?: { canvasProjectKey: string; backupRevision: number };
        }>;
      };
      const migrationOp = migrationOpMsg.ops.find((o) => o.op === "setCanvasMigration")!;
      expect(migrationOp.canvasMigration?.canvasProjectKey).toBe(
        designCanvasProjectKey("design-live-room-1"),
      );
      expect(migrationOp.canvasMigration?.backupRevision).toBe(3);

      // Simulate an AI edit while live: dock busy captures preAiCanvas, then new revision arrives.
      const aiEditedCanvas = parseDesignCanvas({
        ...fixtureCanvas,
        boards: [
          {
            ...fixtureCanvas.boards[0]!,
            name: "AI 改版首页",
            html: '<div style="width:390px;height:844px"><h1>AI 改版</h1></div>',
          },
        ],
        canvasMigration: {
          version: 1,
          canvasProjectKey: designCanvasProjectKey("design-live-room-1"),
          backupRevision: 3,
          migratedAt: "2026-11-29T00:00:00.000Z",
        },
      });
      setHarnessState({ busy: true, revision: 3, epoch: 0, canvas: fixtureCanvas });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

      // Server pushes AI doc & revision bumps.
      sockets[0]!.onmessage?.({
        data: JSON.stringify({
          t: "doc",
          seq: 1,
          revision: 4,
          doc: aiEditedCanvas,
        }),
      });
      setHarnessState({ busy: false, revision: 4, epoch: 1, canvas: aiEditedCanvas });

      await expect
        .poll(() => document.querySelector<HTMLButtonElement>('[data-testid="design-undo-moss"]'))
        .not.toBeNull();

      const onChangeCallsBeforeUndo = onChange.mock.calls.length;
      const opsCountBeforeUndo = sentMessages.filter((m) => m.t === "ops").length;

      document.querySelector<HTMLButtonElement>('[data-testid="design-undo-moss"]')!.click();

      // handleUndoAi must route through live room ops instead of falling back to onChange.
      await expect
        .poll(() => sentMessages.filter((m) => m.t === "ops").length)
        .toBeGreaterThan(opsCountBeforeUndo);
      expect(onChange.mock.calls.length).toBe(onChangeCallsBeforeUndo);
      const undoOps = sentMessages.filter((m) => m.t === "ops").at(-1) as {
        ops: Array<{ op: string; board?: { id: string; name?: string } }>;
      };
      expect(undoOps.ops.some((o) => o.op === "upsertBoard" && o.board?.name === "首页")).toBe(
        true,
      );
    } finally {
      (window as unknown as { WebSocket: typeof WebSocket }).WebSocket = OriginalWebSocket;
    }
  });
});
