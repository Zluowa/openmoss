// @vitest-environment happy-dom
import React, { type ComponentProps } from "react";
import { resetEmbeddedBundleChecks } from "~/lib/embeddedBundleCheck";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { importMossCanvasLocalImages, MossCanvasBinding } from "~/lib/mossCanvasClient";
import { MossCanvasWebSurface, type MossCanvasComposeContextReader } from "./MossCanvasWebSurface";

const mocks = vi.hoisted(() => ({
  key: "account-a",
  identityKey: undefined as string | undefined,
  hasAuthenticatedAccount: false,
  transitioning: false,
  current: true,
  isCurrent: vi.fn(() => true),
  binding: vi.fn<() => Promise<MossCanvasBinding>>(),
  import: vi.fn<typeof importMossCanvasLocalImages>(),
  signedOut: vi.fn<() => Promise<boolean>>(),
  navigate: vi.fn(),
  selectRoute: vi.fn(),
  blocker: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useBlocker: (value: unknown) => mocks.blocker(value),
}));
vi.mock("../railShellStore", () => ({
  useRailShellStore: { getState: () => ({ selectRouteItem: mocks.selectRoute }) },
}));
vi.mock("~/hooks/useDesktopTopBarGutter", () => ({
  useDesktopTopBarWindowControlsGutterClassName: () => "",
}));
vi.mock("../lib/wsHttpUrl", () => ({
  resolveWsHttpUrl: (path: string) => `http://moss.test${path}`,
}));
vi.mock("../lib/mossImagesAccountBoundary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/mossImagesAccountBoundary")>()),
  useMossImagesAccountBoundary: () => ({
    key: mocks.key,
    identityKey: mocks.identityKey,
    hasAuthenticatedAccount: mocks.hasAuthenticatedAccount,
    isCurrent: mocks.isCurrent,
    transitioning: mocks.transitioning,
  }),
}));
vi.mock("../lib/mossCanvasClient", () => ({
  loadMossCanvasBinding: mocks.binding,
  importMossCanvasLocalImages: mocks.import,
  isMossCanvasSignedOut: mocks.signedOut,
  MOSS_CANVAS_SIGN_IN_MESSAGE: "登录 Moss 账号后即可使用画布。",
  MossCanvasSignInRequiredError: class extends Error {},
}));

type Props = ComponentProps<typeof MossCanvasWebSurface>;
type Request = {
  type: string;
  threadId?: string;
  requestId?: string;
  items?: Array<{ id: string; assetId: string; title: string }>;
  focus?: boolean;
  activeImageId?: string;
  expectedDocumentEpoch?: number;
  expectedSelectionSequence?: number;
};
const binding: MossCanvasBinding = {
  expectedAccount: { id: "account-a", realm: "memfire-phone" },
  expectedWorkspace: { threadId: "thread-a", fingerprint: "a".repeat(64) },
};
const images = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `image-${index}`,
    path: `/workspace/${index}.png`,
    name: `${index}.png`,
  }));
const local = (count: number, active = 0): NonNullable<Props["localImages"]> => ({
  images: images(count),
  activeImageId: `image-${active}`,
  action: "canvas",
});
const resultFor = (input: Parameters<typeof importMossCanvasLocalImages>[0]) => ({
  items: input.images.map((image) => ({
    sourceId: image.id,
    id: `imported:${image.id}`,
    title: image.name,
    assetId: `moss-canvas-asset:${"a".repeat(64)}.png`,
  })),
  unavailable: [] as string[],
});
const selectedImage = {
  shapeId: "shape:selected",
  assetId: `moss-canvas-asset:${"a".repeat(64)}.png`,
  title: "selected.png",
};
const selection = (sequence = 1, documentEpoch = 1) => ({
  type: "moss-canvas-selection",
  version: 1,
  threadId: "thread-a",
  sequence,
  documentEpoch,
  items: [selectedImage],
});
const tick = () =>
  act(async () => {
    await Promise.resolve();
  });

beforeEach(() => {
  resetEmbeddedBundleChecks();
  vi.useFakeTimers();
  mocks.key = "account-a";
  mocks.identityKey = undefined;
  mocks.hasAuthenticatedAccount = false;
  mocks.transitioning = false;
  mocks.current = true;
  mocks.isCurrent.mockReset().mockImplementation(() => mocks.current);
  mocks.binding.mockReset().mockResolvedValue(binding);
  mocks.import.mockReset().mockImplementation(async (input) => resultFor(input));
  mocks.signedOut.mockReset().mockResolvedValue(false);
  mocks.navigate.mockReset();
  mocks.selectRoute.mockReset();
  mocks.blocker.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("canvas", { status: 200 })),
  );
  const happyWindow = window as unknown as {
    happyDOM: { settings: { disableIframePageLoading: boolean } };
  };
  happyWindow.happyDOM.settings.disableIframePageLoading = true;
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount(overrides: Partial<Props> = {}, standalone = false) {
  const props = {
    threadId: standalone ? null : "thread-a",
    onClose: vi.fn(),
    onImportStateChange: vi.fn(),
    onSelectionChange: vi.fn(),
    onLeaveGuardChange: vi.fn(),
    onComposeContextChange: vi.fn(),
    ...(standalone ? {} : { localImages: local(1) }),
    ...overrides,
  };
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<MossCanvasWebSurface {...props} />);
  });
  const iframe = screen.getByTitle("Moss Canvas") as HTMLIFrameElement;
  const post = vi.fn<(message: Request, origin: string) => void>();
  const frameWindow = { postMessage: post } as unknown as Window;
  Object.defineProperty(iframe, "contentWindow", { configurable: true, value: frameWindow });
  const emit = (
    data: unknown,
    origin = "http://moss.test",
    source: MessageEventSource = frameWindow,
  ) =>
    act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
    });
  const ready = () =>
    emit({ type: "moss-canvas-ready", version: 1, threadId: "thread-a", documentEpoch: 1 });
  const requests = (type = "moss-canvas-open-assets") =>
    post.mock.calls.map(([message]) => message).filter((message) => message.type === type);
  const acknowledge = (request: Request, ok = true, extra: object = {}) =>
    emit({
      type: "moss-canvas-open-assets-result",
      version: 1,
      threadId: "thread-a",
      documentEpoch: 1,
      requestId: request.requestId,
      ok,
      ...extra,
    });
  return { props, view, iframe, frameWindow, post, emit, ready, requests, acknowledge };
}

describe("Canvas conversation preparation", () => {
  it("keeps loading feedback until this Canvas completes its ready handshake", async () => {
    const host = await mount();
    expect(screen.getByRole("status").textContent).toBe("Loading canvas…");
    await host.emit({
      type: "moss-canvas-ready",
      version: 1,
      threadId: "another-thread",
      documentEpoch: 1,
    });
    expect(screen.getByRole("status").textContent).toBe("Loading canvas…");
    await host.ready();
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("ends the bootstrap spinner when the hosted Canvas reports authentication is required", async () => {
    const host = await mount();
    expect(screen.getByRole("status").textContent).toBe("Loading canvas…");
    await host.emit({
      type: "moss-canvas-bootstrap-error",
      version: 1,
      code: "authentication_required",
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Sign in to Moss")).toBeTruthy();
  });
  it("ends the bootstrap spinner when a standalone board iframe finishes loading", async () => {
    const host = await mount({}, true);
    expect(screen.getByRole("status").textContent).toBe("Loading canvas…");
    fireEvent.load(host.iframe);
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("binds a standalone board iframe to its Canvas project", async () => {
    const host = await mount({ canvasProjectKey: "space-board-demo" }, true);
    const url = new URL(host.iframe.src);
    expect(url.searchParams.get("projectId")).toBe("space-board-demo");
    expect(url.searchParams.get("projectKey")).toBe("space-board-demo");
  });
  it("starts a reopened Canvas's frame on the first commit, probing alongside it", async () => {
    const { view } = await mount();
    expect(fetch).toHaveBeenCalledOnce();
    view.unmount();
    // Reopening (another conversation shares the bundle) does not wait for the probe.
    let reopened!: ReturnType<typeof render>;
    act(() => {
      reopened = render(
        <MossCanvasWebSurface threadId="thread-b" onClose={vi.fn()} localImages={local(1)} />,
      );
    });
    expect(reopened.getByTitle("Moss Canvas")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("shows the failure when a bundle it had seen is gone", async () => {
    const { view } = await mount();
    view.unmount();
    vi.mocked(fetch).mockResolvedValue(new Response("missing", { status: 503 }));
    await act(async () => {
      render(<MossCanvasWebSurface threadId="thread-b" onClose={vi.fn()} />);
    });
    expect(screen.getByText("Canvas workspace is unavailable")).toBeTruthy();
    expect(screen.queryByTitle("Moss Canvas")).toBeNull();
  });

  it("still refuses to show a frame for a missing bundle", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("missing", { status: 503 }));
    await act(async () => {
      render(<MossCanvasWebSurface threadId="thread-a" onClose={vi.fn()} />);
    });
    expect(screen.getByText("Canvas workspace is unavailable")).toBeTruthy();
    expect(screen.queryByTitle("Moss Canvas")).toBeNull();
  });

  it("does not open an unbound Canvas when no conversation folder can be prepared", async () => {
    const prepareThread = vi.fn(async () => null);
    await act(async () => {
      render(
        <MossCanvasWebSurface threadId={null} prepareThread={prepareThread} onClose={vi.fn()} />,
      );
    });
    expect(prepareThread).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert").textContent).toContain(
      "Choose a working folder for this chat first",
    );
    expect(screen.queryByTitle("Moss Canvas")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("waits for preparation and opens only the returned conversation Canvas", async () => {
    let resolve!: (id: string | null) => void;
    const prepareThread = vi.fn(() => new Promise<string | null>((done) => (resolve = done)));
    await act(async () => {
      render(
        <MossCanvasWebSurface threadId={null} prepareThread={prepareThread} onClose={vi.fn()} />,
      );
    });
    expect(screen.queryByTitle("Moss Canvas")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => {
      resolve("thread-prepared");
    });
    const iframe = screen.getByTitle("Moss Canvas") as HTMLIFrameElement;
    const url = new URL(iframe.src);
    expect(prepareThread).toHaveBeenCalledOnce();
    expect(url.searchParams.get("moss_thread")).toBe("thread-prepared");
    expect(url.searchParams.get("projectId")).toBe("thread:thread-prepared");
    expect(url.searchParams.get("projectKey")).toBe("thread-prepared");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps Canvas closed and explains a failed conversation preparation", async () => {
    const prepareThread = vi.fn(async () => {
      throw new Error("workspace unavailable");
    });
    await act(async () => {
      render(
        <MossCanvasWebSurface threadId={null} prepareThread={prepareThread} onClose={vi.fn()} />,
      );
    });
    expect(prepareThread).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert").textContent).toContain("working folder isn't ready yet");
    expect(screen.queryByTitle("Moss Canvas")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows how to sign in instead of an empty editor when signed out", async () => {
    mocks.signedOut.mockResolvedValue(true);
    await act(async () => {
      render(
        <MossCanvasWebSurface
          threadId="thread-a"
          onClose={vi.fn()}
          onLeaveGuardChange={vi.fn()}
          localImages={local(1)}
        />,
      );
    });
    await tick();
    expect(screen.queryByTitle("Moss Canvas")).toBeNull();
    expect(screen.getByText("登录 Moss 账号后即可使用画布。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in to Moss" }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/account" });
  });
  it("opens an existing conversation without requiring preparation", async () => {
    const prepareThread = vi.fn(async () => null);
    const host = await mount({ threadId: "thread-existing", prepareThread });
    expect(prepareThread).not.toHaveBeenCalled();
    expect(new URL(host.iframe.src).searchParams.get("moss_thread")).toBe("thread-existing");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("complete Canvas host boundaries", () => {
  it("opens 65 outputs in acknowledged batches of at most 32, focusing only the first explicit batch", async () => {
    const host = await mount({ localImages: local(65, 64) });
    await host.ready();
    expect(host.requests()).toHaveLength(1);
    expect(host.requests()[0]).toMatchObject({
      focus: true,
      activeImageId: "imported:image-64",
      expectedDocumentEpoch: 1,
    });
    expect(host.requests()[0]!.items).toHaveLength(32);
    expect(host.props.onImportStateChange).not.toHaveBeenCalledWith("ready");
    await host.acknowledge(host.requests()[0]!);
    expect(host.requests()).toHaveLength(2);
    expect(host.requests()[1]).toMatchObject({ focus: false });
    expect(host.requests()[1]!.items).toHaveLength(32);
    await host.acknowledge(host.requests()[1]!);
    expect(host.requests()).toHaveLength(3);
    expect(host.requests()[2]!.items).toHaveLength(1);
    expect(host.requests()[2]!.focus).toBe(false);
    await host.acknowledge(host.requests()[2]!);
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("ready");
    expect(host.post.mock.calls.every(([, origin]) => origin === "http://moss.test")).toBe(true);
    expect(host.requests()[0]!.items![0]).not.toHaveProperty("sourceId");
  });

  it("appends only new assets without changing selection and reuses the import cache", async () => {
    const host = await mount({ localImages: local(2) });
    await host.ready();
    await host.acknowledge(host.requests()[0]!);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} localImages={local(3)} />);
    });
    expect(host.requests()).toHaveLength(2);
    expect(host.requests()[1]).toMatchObject({ focus: false, items: [{ id: "imported:image-2" }] });
    expect(mocks.import.mock.calls[1]![0].cache).toBe(mocks.import.mock.calls[0]![0].cache);
    await host.acknowledge(host.requests()[1]!);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} localImages={local(3, 1)} />);
    });
    expect(host.requests()[2]).toMatchObject({
      focus: true,
      activeImageId: "imported:image-1",
      items: [{ id: "imported:image-1" }],
    });
    await host.acknowledge(host.requests()[2]!);
  });

  it("queues streamed history behind every outstanding acknowledgement without replaying the first batch", async () => {
    const host = await mount({ localImages: local(33) });
    await host.ready();
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} localImages={local(34)} />);
    });
    expect(host.requests()).toHaveLength(1);
    expect(mocks.import).toHaveBeenCalledTimes(1);
    await host.acknowledge(host.requests()[0]!);
    expect(host.requests()).toHaveLength(2);
    expect(host.requests()[1]!.items).toHaveLength(1);
    await host.acknowledge(host.requests()[1]!);
    expect(host.requests()).toHaveLength(3);
    expect(host.requests()[2]).toMatchObject({
      focus: false,
      items: [{ id: "imported:image-33" }],
    });
    await host.acknowledge(host.requests()[2]!);
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("ready");
  });

  it("keeps the latest initial selection until the account/workspace binding arrives", async () => {
    let resolveBinding!: (value: MossCanvasBinding) => void;
    mocks.binding.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBinding = resolve;
        }),
    );
    const host = await mount();
    await host.emit(selection(4));
    await host.ready();
    await host.emit(selection(5));
    expect(host.props.onSelectionChange).not.toHaveBeenCalled();
    await act(async () => {
      resolveBinding(binding);
    });
    // Selections without text or shapes carry an empty `content` list.
    expect(host.props.onSelectionChange).toHaveBeenCalledExactlyOnceWith(
      { ...selection(5), content: [] },
      binding,
    );
    await host.acknowledge(host.requests()[0]!);
    await host.ready();
    await host.emit(selection(4));
    expect(host.props.onSelectionChange).toHaveBeenCalledTimes(1);
  });

  it("tells the Canvas it opens images, then forwards an opened image with its binding", async () => {
    const onImageOpen = vi.fn();
    const host = await mount({ onImageOpen });
    await host.emit({ type: "moss-canvas-bootstrap-ready" });
    const bootstrap = host.post.mock.calls
      .map(([message]) => message)
      .find((message) => message.type === "moss-canvas-bootstrap") as
      | Record<string, unknown>
      | undefined;
    expect(bootstrap?.capabilities).toEqual(["image-open"]);
    await host.ready();
    const item = {
      shapeId: "shape:moss-image",
      assetId: `moss-canvas-asset:${"a".repeat(64)}.png`,
      title: "Cat",
    };
    await host.emit({
      type: "moss-canvas-image-open",
      version: 1,
      threadId: "thread-b",
      documentEpoch: 1,
      item,
    });
    expect(onImageOpen).not.toHaveBeenCalled();
    await host.emit({
      type: "moss-canvas-image-open",
      version: 1,
      threadId: "thread-a",
      documentEpoch: 1,
      item,
    });
    expect(onImageOpen).toHaveBeenCalledExactlyOnceWith(
      { threadId: "thread-a", documentEpoch: 1, item },
      binding,
    );
  });

  it("tells the ready Canvas where the floating composer covers it, in frame coordinates", async () => {
    const composer = document.createElement("div");
    document.body.append(composer);
    const box = (left: number, top: number, width: number, height: number) =>
      ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    composer.getBoundingClientRect = () => box(800, 690, 560, 190);
    const host = await mount({ occludedBy: composer });
    host.iframe.getBoundingClientRect = () => box(330, 44, 1060, 850);
    await host.ready();
    const sent = host.post.mock.calls
      .map(([message]) => message as Record<string, unknown>)
      .filter((message) => message.type === "moss-canvas-host-occlusion");
    expect(sent.at(-1)).toEqual({
      type: "moss-canvas-host-occlusion",
      version: 1,
      rect: { left: 470, top: 646, right: 1030, bottom: 836 },
    });
    composer.remove();
  });

  it("tells the ready Canvas the surface colour of its pane and the theme", async () => {
    const host = await mount();
    // A see-through wrapper is skipped for the pane behind it.
    const wrapper = host.iframe.parentElement as HTMLElement;
    wrapper.style.backgroundColor = "rgba(0, 0, 0, 0)";
    (wrapper.parentElement as HTMLElement).style.backgroundColor = "rgb(252, 252, 251)";
    await host.ready();
    const surfaces = () =>
      host.post.mock.calls
        .map(([message]) => message as Record<string, unknown>)
        .filter((message) => message.type === "moss-canvas-host-surface");
    expect(surfaces().at(-1)).toEqual({
      type: "moss-canvas-host-surface",
      version: 1,
      colorScheme: "light",
      surface: "rgb(252, 252, 251)",
    });
    await act(async () => {
      document.documentElement.classList.add("dark");
      await Promise.resolve();
    });
    expect(surfaces().at(-1)).toMatchObject({ colorScheme: "dark" });
    document.documentElement.classList.remove("dark");
  });

  it("advertises nothing when the host does not open images itself", async () => {
    const host = await mount();
    await host.emit({ type: "moss-canvas-bootstrap-ready" });
    const bootstrap = host.post.mock.calls
      .map(([message]) => message)
      .find((message) => message.type === "moss-canvas-bootstrap") as
      | Record<string, unknown>
      | undefined;
    expect(bootstrap?.capabilities).toEqual([]);
  });

  it("does not accept readiness or acknowledgements without their thread and document lease", async () => {
    const host = await mount();
    await host.emit({ type: "moss-canvas-ready", version: 1, threadId: "thread-a" });
    expect(mocks.import).not.toHaveBeenCalled();
    await host.ready();
    const request = host.requests()[0]!;
    await host.emit({
      type: "moss-canvas-open-assets-result",
      version: 1,
      requestId: request.requestId,
      documentEpoch: 1,
      ok: true,
    });
    await host.emit({
      type: "moss-canvas-open-assets-result",
      version: 1,
      threadId: "thread-a",
      requestId: request.requestId,
      ok: true,
    });
    expect(host.props.onImportStateChange).not.toHaveBeenCalledWith("ready");
    await host.acknowledge(request);
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("ready");
  });

  it("rejects a document change while its initial owner binding is still loading", async () => {
    let resolveBinding!: (value: MossCanvasBinding) => void;
    mocks.binding.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBinding = resolve;
        }),
    );
    const host = await mount();
    await host.ready();
    await host.emit(selection(1, 2));
    await host.ready();
    await act(async () => {
      resolveBinding(binding);
    });
    expect(host.requests()).toHaveLength(0);
    expect(mocks.import).not.toHaveBeenCalled();
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("failed");
    expect(screen.getByRole("alert").textContent).toContain("canvas document changed");
  });

  it("ignores foreign frames, origins, threads and mismatched request acknowledgements", async () => {
    const host = await mount({ localImages: local(33) });
    const ready = { type: "moss-canvas-ready", version: 1, threadId: "thread-a", documentEpoch: 1 };
    await host.emit(ready, "http://other.test");
    await host.emit(ready, "http://moss.test", window);
    await host.emit({ ...ready, threadId: "other" });
    expect(mocks.import).not.toHaveBeenCalled();
    await host.ready();
    const ack = {
      type: "moss-canvas-open-assets-result",
      version: 1,
      threadId: "thread-a",
      documentEpoch: 1,
      requestId: host.requests()[0]!.requestId,
      ok: true,
    };
    await host.emit(ack, "http://other.test");
    await host.emit(ack, "http://moss.test", window);
    await host.emit({ ...ack, threadId: "other" });
    await host.emit({ ...ack, requestId: "wrong" });
    expect(host.requests()).toHaveLength(1);
    await host.emit(ack);
    expect(host.requests()).toHaveLength(2);
    await host.acknowledge(host.requests()[1]!);
  });

  it("warns about unavailable history after confirming the available selected image", async () => {
    mocks.import.mockImplementation(async (input) => ({
      ...resultFor({ ...input, images: [input.images[0]!] }),
      unavailable: ["image-1"],
    }));
    const host = await mount({ localImages: local(2) });
    await host.ready();
    expect(screen.queryByText(/available right now/)).toBeNull();
    await host.acknowledge(host.requests()[0]!);
    expect(screen.getByText(/1 earlier image isn't available right now/)).not.toBeNull();
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("ready");
  });

  it("fails an unreadable selection and does not retry it when unrelated outputs arrive", async () => {
    mocks.import.mockRejectedValue(new Error("当前选中的图片无法读取"));
    const host = await mount();
    await host.ready();
    expect(host.requests()).toHaveLength(0);
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("failed");
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} localImages={local(2)} />);
    });
    expect(mocks.import).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toContain("无法读取");
  });

  it("stops after an acknowledgement timeout and ignores a late success without retrying", async () => {
    const host = await mount({ localImages: local(33) });
    await host.ready();
    const first = host.requests()[0]!;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_001);
    });
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("failed");
    expect(screen.getByRole("alert").textContent).toContain("hasn't confirmed");
    await host.acknowledge(first);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} localImages={local(34)} />);
    });
    expect(host.requests()).toHaveLength(1);
    expect(mocks.import).toHaveBeenCalledTimes(1);
    expect(host.props.onImportStateChange).not.toHaveBeenCalledWith("ready");
  });

  it("cancels an in-flight import when the document epoch changes and rejects old selection messages", async () => {
    const host = await mount({ localImages: local(33) });
    await host.ready();
    const first = host.requests()[0]!;
    const selected = {
      type: "moss-canvas-selection",
      version: 1,
      threadId: "thread-a",
      sequence: 4,
      documentEpoch: 2,
      items: [],
    };
    await host.emit(selected);
    expect(host.props.onSelectionChange).toHaveBeenCalledTimes(1);
    await host.emit({ ...selected, sequence: 99, documentEpoch: 1 });
    expect(host.props.onSelectionChange).toHaveBeenCalledTimes(1);
    await host.acknowledge(first);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} localImages={local(34)} />);
    });
    expect(host.requests()).toHaveLength(1);
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("failed");
    expect(screen.getByRole("alert").textContent).toContain("canvas document changed");
  });

  it("treats a changed document in the import acknowledgement as a terminal lease change", async () => {
    const host = await mount({ localImages: local(33) });
    await host.ready();
    await host.acknowledge(host.requests()[0]!, false, {
      documentEpoch: 2,
      errorCode: "canvas_document_changed",
    });
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} localImages={local(34, 1)} />);
    });
    expect(host.requests()).toHaveLength(1);
    expect(host.props.onImportStateChange).toHaveBeenLastCalledWith("failed");
    expect(screen.getByRole("alert").textContent).toContain("canvas document changed");
  });

  it("awaits imports before saving and prevents close when the flush fails", async () => {
    const host = await mount();
    await host.ready();
    const guard = vi
      .mocked(host.props.onLeaveGuardChange)
      .mock.calls.at(-1)![0] as () => Promise<boolean>;
    let saved!: Promise<boolean>;
    await act(async () => {
      saved = guard();
    });
    expect(host.requests("moss-canvas-flush")).toHaveLength(0);
    await host.acknowledge(host.requests()[0]!);
    const flush = host.requests("moss-canvas-flush")[0]!;
    await host.emit({ type: "moss-canvas-flushed", requestId: flush.requestId, ok: false });
    expect(await saved).toBe(false);
    expect(host.props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("hasn't finished saving");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close canvas" }));
    });
    const retry = host.requests("moss-canvas-flush")[1]!;
    await host.emit({ type: "moss-canvas-flushed", requestId: retry.requestId, ok: true });
    expect(host.props.onClose).toHaveBeenCalledTimes(1);
  });

  it("waits for a slow pinned Canvas save acknowledgement before allowing close", async () => {
    const host = await mount();
    await host.ready();
    await host.acknowledge(host.requests()[0]!);
    vi.useFakeTimers();
    const guard = vi.mocked(host.props.onLeaveGuardChange).mock.calls.at(-1)![0]!;
    let saving!: Promise<boolean>;
    let settled = false;
    await act(async () => {
      saving = guard();
      void saving.then(() => {
        settled = true;
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(settled).toBe(false);
    expect(host.props.onClose).not.toHaveBeenCalled();
    const flush = host.requests("moss-canvas-flush")[0]!;
    await host.emit({ type: "moss-canvas-flushed", requestId: flush.requestId, ok: true });
    expect(await saving).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("allows only the latest navigation after one successful flush", async () => {
    const host = await mount();
    await host.ready();
    await host.acknowledge(host.requests()[0]!);
    await host.emit({ type: "moss-canvas-navigation", destination: "account" });
    await host.emit({ type: "moss-canvas-navigation", destination: "plugins" });
    expect(host.requests("moss-canvas-flush")).toHaveLength(1);
    expect(host.props.onClose).not.toHaveBeenCalled();
    await host.emit({
      type: "moss-canvas-flushed",
      requestId: host.requests("moss-canvas-flush")[0]!.requestId,
      ok: true,
    });
    expect(host.props.onClose).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({ to: "/plugins" });
  });

  it("keeps the canvas open if the destination route rejects after a successful save", async () => {
    const host = await mount();
    await host.ready();
    await host.acknowledge(host.requests()[0]!);
    mocks.navigate.mockRejectedValueOnce(new Error("route unavailable"));
    await host.emit({ type: "moss-canvas-navigation", destination: "plugins" });
    await host.emit({
      type: "moss-canvas-flushed",
      requestId: host.requests("moss-canvas-flush")[0]!.requestId,
      ok: true,
    });
    expect(host.props.onClose).not.toHaveBeenCalled();
    expect(mocks.selectRoute).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Your canvas and draft are kept");
  });

  it("discards a pending file import after switching account without messaging the old frame", async () => {
    let resolveImport!: (value: Awaited<ReturnType<typeof importMossCanvasLocalImages>>) => void;
    mocks.import.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveImport = resolve;
        }),
    );
    const host = await mount();
    await host.ready();
    const input = mocks.import.mock.calls[0]![0];
    mocks.key = "account-b";
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    expect(input.isCurrent()).toBe(false);
    await act(async () => {
      resolveImport(resultFor(input));
    });
    expect(host.requests()).toHaveLength(0);
    expect(host.props.onImportStateChange).not.toHaveBeenCalledWith("ready");
    await host.view.unmount();
    await tick();
  });

  it("authenticates bootstrap requests and does not send the old account's bootstrap after replacement", async () => {
    const host = await mount();
    await host.emit({ type: "moss-canvas-bootstrap-ready" }, "http://other.test");
    await host.emit({ type: "moss-canvas-bootstrap-ready" }, "http://moss.test", window);
    expect(host.requests("moss-canvas-bootstrap")).toHaveLength(0);
    await host.emit({ type: "moss-canvas-bootstrap-ready" });
    expect(host.requests("moss-canvas-bootstrap")).toHaveLength(1);
    mocks.key = "account-b";
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    expect(screen.getByTitle("Moss Canvas")).not.toBe(host.iframe);
    await host.emit({ type: "moss-canvas-bootstrap-ready" });
    expect(host.requests("moss-canvas-bootstrap")).toHaveLength(1);
  });
});

describe("Canvas compose context", () => {
  async function startRead() {
    const host = await mount();
    await host.ready();
    await host.acknowledge(host.requests()[0]!);
    await host.emit(selection(7));
    const reader = vi
      .mocked(host.props.onComposeContextChange)
      .mock.calls.at(-1)![0] as MossCanvasComposeContextReader;
    let work!: ReturnType<MossCanvasComposeContextReader>;
    await act(async () => {
      work = reader();
    });
    expect(host.requests("moss-canvas-compose-context")).toHaveLength(0);
    const flush = host.requests("moss-canvas-flush")[0]!;
    await host.emit({ type: "moss-canvas-flushed", requestId: flush.requestId, ok: true });
    const request = host.requests("moss-canvas-compose-context")[0]!;
    const response = {
      type: "moss-canvas-compose-context-result",
      version: 1,
      threadId: "thread-a",
      requestId: request.requestId,
      documentEpoch: 1,
      selectionSequence: 7,
      ok: true,
      items: [
        {
          ...selectedImage,
          context: {
            annotations: [{ kind: "draw", x: 0.1, y: 0.2, width: 0.3, height: 0.4 }],
            comments: [
              { text: "把选中位置改为红色", region: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 } },
            ],
            annotationAssetId: `moss-canvas-asset:${"b".repeat(64)}.png`,
            truncated: false,
          },
        },
      ],
    };
    return { ...host, reader, work, request, response };
  }

  it("flushes then reads bounded annotations and comments under the same document and selection lease", async () => {
    const host = await startRead();
    expect(host.request).toMatchObject({
      version: 1,
      threadId: "thread-a",
      expectedDocumentEpoch: 1,
      expectedSelectionSequence: 7,
    });
    expect(host.reader()).toBe(host.work);
    await host.emit(host.response);
    expect(await host.work).toEqual({ context: host.response, binding });
    expect(host.requests("moss-canvas-compose-context")).toHaveLength(1);
  });

  it("ignores other frames, origins, threads and requests without attaching their context", async () => {
    const host = await startRead();
    await host.emit(host.response, "http://other.test");
    await host.emit(host.response, "http://moss.test", window);
    await host.emit({ ...host.response, threadId: "other" });
    await host.emit({ ...host.response, requestId: "wrong" });
    await host.emit(host.response);
    expect(await host.work).toEqual({ context: host.response, binding });
  });

  it("rejects stale selections and retains the draft when the context request is delayed", async () => {
    const host = await startRead();
    await host.emit(selection(8));
    await host.emit(host.response);
    expect(await host.work).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("hasn't confirmed");
    expect(host.props.onClose).not.toHaveBeenCalled();
  });

  it("times out once without automatically retrying a potentially completed context export", async () => {
    const host = await startRead();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_001);
    });
    expect(await host.work).toBeNull();
    await host.emit(host.response);
    expect(host.requests("moss-canvas-compose-context")).toHaveLength(1);
  });

  it("explains truncated context and refuses to send a partial annotation export", async () => {
    const host = await startRead();
    await host.emit({
      ...host.response,
      ok: false,
      errorCode: "canvas_context_truncated",
      items: undefined,
    });
    expect(await host.work).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Narrow the selection");
  });

  it("discards a pending context request when its account frame is replaced", async () => {
    const host = await startRead();
    mocks.key = "account-b";
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    await host.emit(host.response);
    expect(await host.work).toBeNull();
    expect(host.props.onClose).not.toHaveBeenCalled();
  });

  it("rejects a complete response whose image identity differs from the acknowledged selection", async () => {
    const host = await startRead();
    await host.emit({
      ...host.response,
      items: [{ ...host.response.items[0]!, assetId: `moss-canvas-asset:${"c".repeat(64)}.png` }],
    });
    expect(await host.work).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("hasn't confirmed");
  });

  it("does not request context after a save failure", async () => {
    const host = await mount();
    await host.ready();
    await host.acknowledge(host.requests()[0]!);
    await host.emit(selection(1));
    const reader = vi
      .mocked(host.props.onComposeContextChange)
      .mock.calls.at(-1)![0] as MossCanvasComposeContextReader;
    let work!: ReturnType<MossCanvasComposeContextReader>;
    await act(async () => {
      work = reader();
    });
    await host.emit({
      type: "moss-canvas-flushed",
      requestId: host.requests("moss-canvas-flush")[0]!.requestId,
      ok: false,
    });
    expect(await work).toBeNull();
    expect(host.requests("moss-canvas-compose-context")).toHaveLength(0);
    expect(host.props.onClose).not.toHaveBeenCalled();
  });

  it("forwards hostChrome updates, advertises ask-dock, and handles boardScope ask-dock messages", async () => {
    const onAskDock = vi.fn();
    const host = await mount(
      {
        boardScope: {
          pageId: "board-page-1",
          canvasProjectKey: "board-proj-1",
          scopeSpaceId: "space-1",
        },
        canvasProjectKey: "board-proj-1",
        hostChrome: { hideTopBar: true, bottomInsetPx: 64, rightInsetPx: 320 },
        onAskDock,
      },
      true,
    );
    fireEvent.load(host.iframe);
    await tick();
    expect(host.post).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "moss-canvas-bootstrap",
        capabilities: ["ask-dock"],
      }),
      "http://moss.test",
    );
    expect(host.post).toHaveBeenCalledWith(
      {
        type: "moss-canvas-host-chrome",
        version: 1,
        hostChrome: { hideTopBar: true, bottomInsetPx: 64, rightInsetPx: 320 },
      },
      "http://moss.test",
    );
    await host.emit({
      type: "moss-canvas-ask-dock",
      version: 1,
      boardScope: { pageId: "board-page-1", canvasProjectKey: "board-proj-1" },
      prompt: "重排分区",
      selectedShapeIds: ["shape:a"],
      selectionText: "节点 A",
      origin: "selection",
    });
    expect(onAskDock).toHaveBeenCalledWith({
      prompt: "重排分区",
      selectedShapeIds: ["shape:a"],
      selectionText: "节点 A",
      origin: "selection",
    });
  });

  it("allows immediate leave on a standalone board before Canvas JS finishes bootstrapping", async () => {
    const host = await mount(
      {
        boardScope: {
          pageId: "board-page-1",
          canvasProjectKey: "board-proj-1",
          scopeSpaceId: "space-1",
        },
        canvasProjectKey: "board-proj-1",
      },
      true,
    );
    fireEvent.load(host.iframe);
    const guard = vi.mocked(host.props.onLeaveGuardChange).mock.calls.at(-1)![0]!;
    await expect(guard()).resolves.toBe(true);
    expect(host.requests("moss-canvas-flush")).toHaveLength(0);
  });

  it("times out standalone board flush after 5s once bootstrapped instead of blocking for 100s", async () => {
    const host = await mount(
      {
        boardScope: {
          pageId: "board-page-1",
          canvasProjectKey: "board-proj-1",
          scopeSpaceId: "space-1",
        },
        canvasProjectKey: "board-proj-1",
      },
      true,
    );
    await host.emit({ type: "moss-canvas-bootstrap-ready" });
    const guard = vi.mocked(host.props.onLeaveGuardChange).mock.calls.at(-1)![0]!;
    let settled = false;
    let saved!: Promise<boolean>;
    await act(async () => {
      saved = guard().then((ok: boolean) => {
        settled = true;
        return ok;
      });
    });
    expect(host.requests("moss-canvas-flush")).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_900);
    });
    expect(settled).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(settled).toBe(true);
    expect(await saved).toBe(false);
  });

  it("re-delivers hostChrome on standalone board moss-canvas-bootstrap-ready after iframe load", async () => {
    const host = await mount(
      {
        boardScope: {
          pageId: "board-page-1",
          canvasProjectKey: "board-proj-1",
          scopeSpaceId: "space-1",
        },
        canvasProjectKey: "board-proj-1",
        hostChrome: { hideTopBar: true, bottomInsetPx: 48, rightInsetPx: 300 },
      },
      true,
    );
    fireEvent.load(host.iframe);
    await tick();
    expect(host.requests("moss-canvas-host-chrome")).toHaveLength(1);
    await host.emit({ type: "moss-canvas-bootstrap-ready" });
    expect(host.requests("moss-canvas-host-chrome")).toHaveLength(2);
  });

  it("keeps message listener active when onClose or boardScope object identities change", async () => {
    const initialOnAskDock = vi.fn();
    const initialOnClose = vi.fn();
    const updatedOnClose = vi.fn();
    const host = await mount(
      {
        boardScope: {
          pageId: "board-page-1",
          canvasProjectKey: "board-proj-1",
          scopeSpaceId: "space-1",
        },
        canvasProjectKey: "board-proj-1",
        onAskDock: initialOnAskDock,
        onClose: initialOnClose,
      },
      true,
    );
    const addSpy = vi.spyOn(window, "addEventListener");
    const callsBefore = addSpy.mock.calls.filter(([name]) => name === "message").length;
    await act(async () => {
      host.view.rerender(
        <MossCanvasWebSurface
          {...host.props}
          threadId={null}
          canvasProjectKey="board-proj-1"
          boardScope={{
            pageId: "board-page-1",
            canvasProjectKey: "board-proj-1",
            scopeSpaceId: "space-1",
          }}
          onClose={updatedOnClose}
          onAskDock={initialOnAskDock}
          onSelectionChange={vi.fn()}
        />,
      );
    });
    const callsAfter = addSpy.mock.calls.filter(([name]) => name === "message").length;
    expect(callsAfter).toBe(callsBefore);
    await host.emit({
      type: "moss-canvas-ask-dock",
      version: 1,
      boardScope: { pageId: "board-page-1", canvasProjectKey: "board-proj-1" },
      prompt: "稳定触发",
      origin: "toolbar",
    });
    expect(initialOnAskDock).toHaveBeenCalledOnce();
    addSpy.mockRestore();
  });

  it("remounts the conversation Canvas iframe when MOSS_CANVAS_RELOAD_EVENT targets its thread", async () => {
    const host = await mount({}, false);
    await host.ready();
    expect(screen.queryByRole("status")).toBeNull();

    // Events for another thread are ignored.
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("moss-canvas-bridge:reload", {
          detail: { threadId: "thread-other", revision: "rev-other" },
        }),
      );
    });
    expect(screen.queryByRole("status")).toBeNull();

    // Events targeting this thread increment reloadNonce, remounting the iframe cleanly.
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("moss-canvas-bridge:reload", {
          detail: { threadId: "thread-a", revision: "rev-2" },
        }),
      );
    });
    expect(screen.getByRole("status").textContent).toBe("Loading canvas…");
  });

  it("does not remount the Canvas iframe when sibling account queries hydrate for the first time", async () => {
    mocks.identityKey = JSON.stringify([true, "phone-user", "cn", null, null, null, null, null]);
    mocks.hasAuthenticatedAccount = true;
    const host = await mount();
    await host.ready();
    expect(screen.queryByRole("status")).toBeNull();

    // Cloud and enterprise lanes finishing their initial query hydration (null -> value)
    // must not tear down the loaded Canvas iframe or bring back the loading status.
    mocks.key = "settled:hydrated";
    mocks.identityKey = JSON.stringify([true, "phone-user", "cn", false, null, "cn", null, false]);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    expect(screen.getByTitle("Moss Canvas")).toBe(host.iframe);
    expect(screen.queryByRole("status")).toBeNull();

    // An actual switch to Google Cloud advances the epoch and remounts cleanly.
    mocks.identityKey = JSON.stringify([
      true,
      "phone-user",
      "cn",
      true,
      "google-sx",
      "global",
      null,
      false,
    ]);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    expect(screen.getByTitle("Moss Canvas")).not.toBe(host.iframe);
  });

  it("clears signedOut and mounts Canvas when a Google account finishes signing in", async () => {
    mocks.identityKey = JSON.stringify([null, null, null, null, null, null, null, null]);
    mocks.hasAuthenticatedAccount = false;
    mocks.signedOut.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<MossCanvasWebSurface threadId="thread-a" onClose={vi.fn()} />);
    });
    expect(screen.getByText("登录 Moss 账号后即可使用画布。")).toBeTruthy();

    mocks.identityKey = JSON.stringify([null, null, null, true, "google-sx", "global", null, null]);
    mocks.hasAuthenticatedAccount = true;
    await act(async () => {
      view.rerender(<MossCanvasWebSurface threadId="thread-a" onClose={vi.fn()} />);
    });
    expect(screen.queryByText("登录 Moss 账号后即可使用画布。")).toBeNull();
    expect(screen.getByTitle("Moss Canvas")).toBeTruthy();
  });

  it("waits for an in-flight auth transition before mounting and retries account_transition_in_progress", async () => {
    mocks.transitioning = true;
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<MossCanvasWebSurface threadId="thread-a" onClose={vi.fn()} />);
    });
    expect(screen.queryByTitle("Moss Canvas")).toBeNull();
    expect(mocks.signedOut).not.toHaveBeenCalled();

    mocks.transitioning = false;
    await act(async () => {
      view.rerender(<MossCanvasWebSurface threadId="thread-a" onClose={vi.fn()} />);
    });
    const firstIframe = screen.getByTitle("Moss Canvas") as HTMLIFrameElement;
    const post = vi.fn();
    const frameWindow = { postMessage: post } as unknown as Window;
    Object.defineProperty(firstIframe, "contentWindow", { configurable: true, value: frameWindow });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "moss-canvas-bootstrap-error",
            version: 1,
            code: "account_transition_in_progress",
          },
          origin: "http://moss.test",
          source: frameWindow,
        }),
      );
    });
    expect(screen.queryByText("Canvas failed to start")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(screen.getByTitle("Moss Canvas")).not.toBe(firstIframe);
  });

  it("remounts Canvas when CN Phone with unhydrated cloud switches directly to Google", async () => {
    mocks.identityKey = JSON.stringify([true, "phone-user", "cn", null, null, null, null, null]);
    mocks.hasAuthenticatedAccount = true;
    const host = await mount();
    await host.ready();
    expect(screen.queryByRole("status")).toBeNull();

    // Google OAuth sets mossCloudAccountState without invalidating mossAccountSession.
    mocks.identityKey = JSON.stringify([
      true,
      "phone-user",
      "cn",
      true,
      "google-sx",
      "global",
      null,
      null,
    ]);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    expect(screen.getByTitle("Moss Canvas")).not.toBe(host.iframe);
    expect(screen.getByRole("status").textContent).toBe("Loading canvas…");
  });

  it("remounts Canvas on unhydrated Enterprise Key activation and recovery from account_recovery_required", async () => {
    mocks.identityKey = JSON.stringify([true, "phone-user", "cn", null, null, null, null, null]);
    mocks.hasAuthenticatedAccount = true;
    const host = await mount();
    await host.ready();

    // Enterprise key activates from previously unhydrated enterprise slots.
    mocks.identityKey = JSON.stringify([
      true,
      "phone-user",
      "cn",
      null,
      null,
      null,
      "moss_ent_1",
      true,
    ]);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    const enterpriseIframe = screen.getByTitle("Moss Canvas") as HTMLIFrameElement;
    expect(enterpriseIframe).not.toBe(host.iframe);

    // Bootstrap error account_recovery_required with unhydrated account cache,
    // followed by authenticated Google account hydrating, must clear the error and remount.
    const entWindow = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(enterpriseIframe, "contentWindow", {
      configurable: true,
      value: entWindow,
    });
    mocks.identityKey = JSON.stringify([null, null, null, null, null, null, null, null]);
    mocks.hasAuthenticatedAccount = false;
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    const recoveryIframe = screen.getByTitle("Moss Canvas") as HTMLIFrameElement;
    const recoveryWindow = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(recoveryIframe, "contentWindow", {
      configurable: true,
      value: recoveryWindow,
    });
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "moss-canvas-bootstrap-error",
            version: 1,
            code: "account_recovery_required",
          },
          origin: "http://moss.test",
          source: recoveryWindow,
        }),
      );
    });
    expect(screen.getByText("Moss sign-in wasn't restored")).toBeTruthy();

    mocks.identityKey = JSON.stringify([null, null, null, true, "google-sx", "global", null, null]);
    mocks.hasAuthenticatedAccount = true;
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    expect(screen.queryByText("Moss sign-in wasn't restored")).toBeNull();
    expect(screen.getByTitle("Moss Canvas")).toBeTruthy();
  });

  it("advances epoch when an unhydrated cache hydrates directly to all-unauthenticated", async () => {
    mocks.identityKey = JSON.stringify([null, null, null, null, null, null, null, null]);
    mocks.hasAuthenticatedAccount = false;
    mocks.signedOut.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const host = await mount();
    await host.ready();
    expect(screen.queryByText("登录 Moss 账号后即可使用画布。")).toBeNull();

    mocks.identityKey = JSON.stringify([false, null, null, false, null, null, null, false]);
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    expect(screen.getByText("登录 Moss 账号后即可使用画布。")).toBeTruthy();
  });

  it("resets ready state, selectionEpoch, and host chrome sync when boundary.transitioning cancels without identity change", async () => {
    mocks.identityKey = JSON.stringify([true, "phone-user", "cn", false, null, "cn", null, false]);
    mocks.hasAuthenticatedAccount = true;
    const host = await mount({
      hostChrome: { hideTopBar: true, bottomInsetPx: 48, rightInsetPx: 280 },
    });
    // Advance selectionEpoch to 2 on the first iframe.
    await host.emit({
      type: "moss-canvas-ready",
      version: 1,
      threadId: "thread-a",
      documentEpoch: 2,
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(host.requests("moss-canvas-host-chrome")).toHaveLength(1);

    // An auth mutation begins (unmounts iframe) and then cancels/fails without changing identity.
    mocks.transitioning = true;
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    expect(screen.queryByTitle("Moss Canvas")).toBeNull();

    mocks.transitioning = false;
    await act(async () => {
      host.view.rerender(<MossCanvasWebSurface {...host.props} />);
    });
    const remounted = screen.getByTitle("Moss Canvas") as HTMLIFrameElement;
    expect(remounted).not.toBe(host.iframe);
    // Loading overlay must be visible until the new iframe becomes ready.
    expect(screen.getByRole("status").textContent).toBe("Loading canvas…");

    const post2 = vi.fn();
    const frameWindow2 = { postMessage: post2 } as unknown as Window;
    Object.defineProperty(remounted, "contentWindow", { configurable: true, value: frameWindow2 });

    // onLoad delivers bootstrap to the fresh iframe.
    fireEvent.load(remounted);
    await tick();
    expect(post2).toHaveBeenCalledWith(
      expect.objectContaining({ type: "moss-canvas-bootstrap" }),
      "http://moss.test",
    );

    // Fresh iframe reports documentEpoch: 1 (which would have been rejected if selectionEpoch stayed 2).
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "moss-canvas-ready",
            version: 1,
            threadId: "thread-a",
            documentEpoch: 1,
          },
          origin: "http://moss.test",
          source: frameWindow2,
        }),
      );
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(post2).toHaveBeenCalledWith(
      {
        type: "moss-canvas-host-chrome",
        version: 1,
        hostChrome: { hideTopBar: true, bottomInsetPx: 48, rightInsetPx: 280 },
      },
      "http://moss.test",
    );
  });

  it("latches definite signed-out responses immediately without a blind retry timer", async () => {
    mocks.identityKey = JSON.stringify([true, "phone-user", "cn", false, null, "cn", null, false]);
    mocks.hasAuthenticatedAccount = true;
    mocks.signedOut.mockResolvedValue(true);

    await act(async () => {
      render(<MossCanvasWebSurface threadId="thread-a" onClose={vi.fn()} />);
    });
    expect(screen.getByText("登录 Moss 账号后即可使用画布。")).toBeTruthy();
    expect(mocks.signedOut).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(mocks.signedOut).toHaveBeenCalledTimes(1);
  });
});
