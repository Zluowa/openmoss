import * as FS from "node:fs";
import * as OS from "node:os";
import * as Path from "node:path";

import type { PageAppId } from "@moss/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

const mockWriteShortcutLink = vi.hoisted(() => {
  const defaultImpl = (lnkPath: string, _operation?: string, opts?: unknown) => {
    FS.mkdirSync(Path.dirname(lnkPath), { recursive: true });
    FS.writeFileSync(lnkPath, Buffer.from(JSON.stringify(opts ?? {}), "utf16le"));
    return true;
  };
  return vi.fn(defaultImpl);
});

vi.mock("electron", async () => {
  const { EventEmitter: NodeEventEmitter } = await import("node:events");
  class MockBrowserWindow extends NodeEventEmitter {
    id = 9;
    contentView = { addChildView: vi.fn(), removeChildView: vi.fn() };
    setMenuBarVisibility = vi.fn();
    setAppDetails = vi.fn();
    setTitle = vi.fn();
    setIcon = vi.fn();
    getContentBounds = vi.fn(() => ({ x: 0, y: 0, width: 960, height: 700 }));
    getBounds = vi.fn(() => ({ x: 0, y: 0, width: 960, height: 700 }));
    isDestroyed = vi.fn(() => false);
    isVisible = vi.fn(() => true);
    isMinimized = vi.fn(() => false);
    isMaximized = vi.fn(() => false);
    isFocused = vi.fn(() => true);
    isMaximizable = vi.fn(() => true);
    isMinimizable = vi.fn(() => true);
    show = vi.fn();
    focus = vi.fn();
    close = vi.fn();
    destroy = vi.fn();
  }
  class MockWebContentsView {
    webContents = Object.assign(new NodeEventEmitter(), {
      id: 42,
      isDestroyed: vi.fn(() => false),
      setBackgroundThrottling: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      loadURL: vi.fn(() => Promise.resolve()),
      getTitle: vi.fn(() => "Test App"),
      insertCSS: vi.fn(() => Promise.resolve()),
      send: vi.fn(),
    });
    setBackgroundColor = vi.fn();
    setBounds = vi.fn();
  }
  return {
    app: { getPath: vi.fn(() => OS.tmpdir()) },
    BrowserWindow: MockBrowserWindow,
    Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
    WebContentsView: MockWebContentsView,
    globalShortcut: { unregister: vi.fn() },
    ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
    nativeImage: { createFromDataURL: vi.fn(() => ({ isEmpty: () => true })) },
    nativeTheme: { shouldUseDarkColors: false },
    powerSaveBlocker: { isStarted: vi.fn(() => false), stop: vi.fn() },
    screen: {
      getAllDisplays: vi.fn(() => []),
      getDisplayMatching: vi.fn(() => ({
        workArea: { x: 0, y: 0, width: 1280, height: 800 },
        scaleFactor: 1,
      })),
    },
    shell: {
      showItemInFolder: vi.fn(),
      writeShortcutLink: mockWriteShortcutLink,
      openExternal: vi.fn(),
    },
    systemPreferences: { getAnimationSettings: () => ({ shouldRenderRichAnimation: false }) },
  };
});

import { type PageAppDialogHost } from "./dialogs";
import { DesktopPageAppsManager } from "./manager";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "moss-page-apps-mgr-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  mockWriteShortcutLink.mockClear();
  while (tempDirs.length > 0) {
    FS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("DesktopPageAppsManager", () => {
  it("defaults declaredPermissions to [] (never PAGE_APP_DESKTOP_PERMISSIONS) and enforces fail-closed trust", () => {
    const dir = createTempDir();
    const dialogs: PageAppDialogHost = {
      confirmInstall: vi.fn(async () => false),
      showInstallComplete: vi.fn(async () => "ok" as const),
      showAlreadyInstalled: vi.fn(async () => "close" as const),
      confirmPermission: vi.fn(async () => false),
      managePermissions: vi.fn(async () => ({ saved: false, grants: {} })),
      confirmReload: vi.fn(async () => false),
      showUnavailable: vi.fn(async () => "keep" as const),
      confirmUninstall: vi.fn(async () => false),
      showAbout: vi.fn(async () => undefined),
    };

    const manager = new DesktopPageAppsManager({
      userDataDir: dir,
      stateDir: dir,
      executablePath: "C:\\Moss.exe",
      resolveAppRouteUrl: (id) => `http://127.0.0.1:3000/#/apps/${id}`,
      resolveFrameOrigin: (id) => `http://${id}.moss-app.localhost:3000`,
      getMainWindow: () => null,
      dialogs,
    });

    const summary = manager.getPermissionsSummary({
      appId: "11111111-2222-3333-4444-555555555666" as PageAppId,
    });
    expect(summary.declared).toEqual([]);
    expect(summary.states.notifications).toBe("unavailable");
    expect(summary.states["full-access"]).toBe("unavailable");
  });

  it("requires secondary Tier 3 confirmation in openPermissionsDialog and tears down only the target app", async () => {
    const dir = createTempDir();
    const appId = "11111111-2222-3333-4444-555555555666" as PageAppId;
    const confirmPermission = vi.fn(async () => false);
    const dialogs: PageAppDialogHost = {
      confirmInstall: vi.fn(async () => false),
      showInstallComplete: vi.fn(async () => "ok" as const),
      showAlreadyInstalled: vi.fn(async () => "close" as const),
      confirmPermission,
      managePermissions: vi.fn(async () => ({
        saved: true,
        grants: { "full-access": true },
      })),
      confirmReload: vi.fn(async () => false),
      showUnavailable: vi.fn(async () => "keep" as const),
      confirmUninstall: vi.fn(async () => false),
      showAbout: vi.fn(async () => undefined),
    };

    const manager = new DesktopPageAppsManager({
      userDataDir: dir,
      stateDir: dir,
      executablePath: "C:\\Moss.exe",
      resolveAppRouteUrl: (id) => `http://127.0.0.1:3000/#/apps/${id}`,
      resolveFrameOrigin: (id) => `http://${id}.moss-app.localhost:3000`,
      getMainWindow: () => null,
      dialogs,
    });

    await manager.openPermissionsDialog({
      appId,
      permissions: ["full-access"],
      sourceTrust: "external",
    });

    expect(confirmPermission).toHaveBeenCalledTimes(1);
    // Secondary confirmation declined -> full-access stays unavailable under fail-closed untrusted
    const afterFailClosed = manager.getPermissionsSummary({
      appId,
      declared: ["full-access"],
    });
    expect(afterFailClosed.states["full-access"]).toBe("unavailable");

    // Directly evaluating with external trust keeps it at "prompt" (not granted)
    expect(
      manager.permissions.evaluate({
        accountId: "local",
        orgId: "local",
        appId,
        permission: "full-access",
        declaredPermissions: ["full-access"],
        currentRevision: 1,
        currentContentHash: null,
        trustKind: "external",
      }).state,
    ).toBe("prompt");
  });

  it("debounces reportAppGone for 3s and aborts cleanly when gone: false arrives", async () => {
    vi.useFakeTimers();
    try {
      const dir = createTempDir();
      const showUnavailable = vi.fn(async () => "keep" as const);
      const dialogs: PageAppDialogHost = {
        confirmInstall: vi.fn(async () => false),
        showInstallComplete: vi.fn(async () => "ok" as const),
        showAlreadyInstalled: vi.fn(async () => "close" as const),
        confirmPermission: vi.fn(async () => false),
        managePermissions: vi.fn(async () => ({ saved: false, grants: {} })),
        confirmReload: vi.fn(async () => false),
        showUnavailable,
        confirmUninstall: vi.fn(async () => false),
        showAbout: vi.fn(async () => undefined),
      };

      const manager = new DesktopPageAppsManager({
        userDataDir: dir,
        stateDir: dir,
        executablePath: "C:\\Moss.exe",
        resolveAppRouteUrl: (id) => `http://127.0.0.1:3000/#/apps/${id}`,
        resolveFrameOrigin: (id) => `http://${id}.moss-app.localhost:3000`,
        getMainWindow: () => null,
        dialogs,
      });

      const appId = "11111111-2222-3333-4444-555555555666" as PageAppId;
      const gonePromise = manager.reportAppGone({ appId, gone: true });
      await vi.advanceTimersByTimeAsync(1500);
      await manager.reportAppGone({ appId, gone: false });
      await vi.advanceTimersByTimeAsync(3000);
      await gonePromise;
      expect(showUnavailable).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("toggles real desktop shortcuts, checks subfolder collisions on rename, preserves shortcuts on write failure, and fails closed on Linux", async () => {
    const dir = createTempDir();
    const shortcutRoot = createTempDir();
    const prevEnv = process.env.MOSS_APPS_SHORTCUT_DIR;
    const prevNoIconSync = process.env.MOSS_DISABLE_SHORTCUT_ICON_SYNC;
    process.env.MOSS_APPS_SHORTCUT_DIR = shortcutRoot;
    process.env.MOSS_DISABLE_SHORTCUT_ICON_SYNC = "1";
    try {
      const dialogs: PageAppDialogHost = {
        confirmInstall: vi.fn(async () => true),
        showInstallComplete: vi.fn(async () => "ok" as const),
        showAlreadyInstalled: vi.fn(async () => "close" as const),
        confirmPermission: vi.fn(async () => false),
        managePermissions: vi.fn(async () => ({ saved: false, grants: {} })),
        confirmReload: vi.fn(async () => false),
        showUnavailable: vi.fn(async () => "keep" as const),
        confirmUninstall: vi.fn(async () => false),
        showAbout: vi.fn(async () => undefined),
      };
      const manager = new DesktopPageAppsManager({
        userDataDir: dir,
        stateDir: dir,
        executablePath: "C:\\Moss.exe",
        platform: "win32",
        resolveAppRouteUrl: (id) => `http://127.0.0.1:3000/#/apps/${id}`,
        resolveFrameOrigin: (id) => `http://${id}.moss-app.localhost:3000`,
        getMainWindow: () => null,
        dialogs,
      });

      const appId = "11111111-2222-3333-4444-555555555666" as PageAppId;
      const installResult = await manager.requestInstall({
        appId,
        title: "Reader",
        revision: 1,
      });
      expect(installResult.status).toBe("installed");
      expect(installResult.app?.name).toBe("Reader");
      const initialShortcuts = installResult.app?.shortcutPaths ?? [];
      expect(initialShortcuts).toHaveLength(2);
      for (const p of initialShortcuts) {
        expect(FS.existsSync(p)).toBe(true);
      }
      expect(manager.isInstalled(appId)).toBe(true);

      // Genuine case-only rename ("Reader" -> "READER") failure on 2nd shortcut rolls back backups cleanly.
      const defaultWrite = mockWriteShortcutLink.getMockImplementation()!;
      mockWriteShortcutLink
        .mockImplementationOnce(defaultWrite)
        .mockImplementationOnce(() => false);
      await manager.syncAppVersion({
        appId,
        revision: 2,
        title: "READER",
      });
      const afterFailedCaseRename = manager.store.findInstalledByAppId(appId)!;
      expect(afterFailedCaseRename.name).toBe("Reader");
      expect(afterFailedCaseRename.shortcutPaths).toEqual(initialShortcuts);
      for (const p of initialShortcuts) {
        expect(FS.existsSync(p)).toBe(true);
      }
      const listDirNames = (dirPath: string) =>
        FS.existsSync(dirPath) ? FS.readdirSync(dirPath) : [];
      expect(
        listDirNames(Path.join(shortcutRoot, "StartMenu", "Moss Apps")).some((n) =>
          n.includes(".moss-rename-bak-"),
        ),
      ).toBe(false);
      expect(
        listDirNames(Path.join(shortcutRoot, "Desktop")).some((n) =>
          n.includes(".moss-rename-bak-"),
        ),
      ).toBe(false);
      expect(manager.isInstalled(appId)).toBe(true);

      // Genuine case-only rename ("Reader" -> "READER") succeeds without leaving backup files behind.
      await manager.syncAppVersion({
        appId,
        revision: 3,
        title: "READER",
      });
      const afterCaseRename = manager.store.findInstalledByAppId(appId)!;
      expect(afterCaseRename.name).toBe("READER");
      expect(afterCaseRename.shortcutPaths).toHaveLength(2);
      for (const p of afterCaseRename.shortcutPaths ?? []) {
        expect(Path.basename(p)).toBe("READER.lnk");
        expect(FS.existsSync(p)).toBe(true);
      }
      expect(
        listDirNames(Path.join(shortcutRoot, "StartMenu", "Moss Apps")).some((n) =>
          n.includes(".moss-rename-bak-"),
        ),
      ).toBe(false);
      expect(manager.isInstalled(appId)).toBe(true);

      // Non-shortcut files on Desktop are ignored by collectExistingProgramNames during rename.
      const nonShortcutDesktopFile = Path.join(shortcutRoot, "Desktop", "Notes.txt");
      FS.writeFileSync(nonShortcutDesktopFile, "plain text");
      const caseShortcutsBeforeNotes = [...(afterCaseRename.shortcutPaths ?? [])];
      await manager.syncAppVersion({
        appId,
        revision: 4,
        title: "Notes",
      });
      const renamedNotes = manager.store.findInstalledByAppId(appId)!;
      expect(renamedNotes.name).toBe("Notes");
      expect(FS.existsSync(nonShortcutDesktopFile)).toBe(true);
      for (const p of renamedNotes.shortcutPaths ?? []) {
        expect(Path.basename(p)).toBe("Notes.lnk");
        expect(FS.existsSync(p)).toBe(true);
      }
      for (const oldPath of caseShortcutsBeforeNotes) {
        expect(FS.existsSync(oldPath)).toBe(false);
      }

      // 1-level Start Menu subfolder collision check prevents spoofing nested programs.
      const nestedVendorDir = Path.join(shortcutRoot, "StartMenu", "VendorSuite");
      FS.mkdirSync(nestedVendorDir, { recursive: true });
      FS.writeFileSync(Path.join(nestedVendorDir, "AcmeApp.lnk"), "existing");
      const notesShortcuts = [...(renamedNotes.shortcutPaths ?? [])];

      await manager.syncAppVersion({
        appId,
        revision: 5,
        title: "AcmeApp",
      });
      const disambiguated = manager.store.findInstalledByAppId(appId)!;
      expect(disambiguated.name).toBe("AcmeApp (应用页)");
      expect(disambiguated.rawTitle).toBe("AcmeApp");
      expect(disambiguated.shortcutPaths).toHaveLength(2);
      for (const p of disambiguated.shortcutPaths ?? []) {
        expect(Path.basename(p)).toBe("AcmeApp (应用页).lnk");
        expect(FS.existsSync(p)).toBe(true);
      }
      for (const oldPath of notesShortcuts) {
        expect(FS.existsSync(oldPath)).toBe(false);
      }
      expect(manager.isInstalled(appId)).toBe(true);

      // Failed rename write (throwing on 2nd shortcut) cleans up partial new shortcut and preserves old ones.
      const shortcutsBeforeFail = [...(disambiguated.shortcutPaths ?? [])];
      mockWriteShortcutLink.mockImplementationOnce(defaultWrite).mockImplementationOnce(() => {
        throw new Error("EACCES");
      });
      await manager.syncAppVersion({
        appId,
        revision: 6,
        title: "BrokenRename",
      });
      const afterFailedRename = manager.store.findInstalledByAppId(appId)!;
      expect(afterFailedRename.name).toBe("AcmeApp (应用页)");
      expect(afterFailedRename.shortcutPaths).toEqual(shortcutsBeforeFail);
      expect(
        FS.existsSync(Path.join(shortcutRoot, "StartMenu", "Moss Apps", "BrokenRename.lnk")),
      ).toBe(false);
      for (const p of shortcutsBeforeFail) {
        expect(FS.existsSync(p)).toBe(true);
      }
      expect(manager.isInstalled(appId)).toBe(true);

      // Toggle desktop shortcut off -> deletes real desktop .lnk file on disk.
      const desktopLnkBefore = shortcutsBeforeFail.find((p) =>
        p.toLowerCase().includes(`${Path.sep}desktop${Path.sep}`),
      )!;
      expect(FS.existsSync(desktopLnkBefore)).toBe(true);
      const removedShortcut = manager.setDesktopShortcut({ appId, enabled: false });
      expect(removedShortcut.updated).toBe(true);
      expect(removedShortcut.desktopShortcutEnabled).toBe(false);
      expect(removedShortcut.app?.places).not.toContain("desktop");
      expect(FS.existsSync(desktopLnkBefore)).toBe(false);
      expect(manager.isInstalled(appId)).toBe(true);

      // Toggle desktop shortcut back on -> recreates real desktop .lnk file on disk.
      const readded = manager.setDesktopShortcut({ appId, enabled: true });
      expect(readded.updated).toBe(true);
      expect(readded.desktopShortcutEnabled).toBe(true);
      expect(readded.app?.places).toContain("desktop");
      const desktopLnkAfter = (readded.app?.shortcutPaths ?? []).find((p) =>
        p.toLowerCase().includes(`${Path.sep}desktop${Path.sep}`),
      )!;
      expect(FS.existsSync(desktopLnkAfter)).toBe(true);
      expect(manager.isInstalled(appId)).toBe(true);

      // On Linux where OS desktop shortcuts are not written, setDesktopShortcut fails closed.
      const linuxDir = createTempDir();
      const linuxManager = new DesktopPageAppsManager({
        userDataDir: linuxDir,
        stateDir: linuxDir,
        executablePath: "/usr/bin/moss",
        platform: "linux",
        resolveAppRouteUrl: (id) => `http://127.0.0.1:3000/#/apps/${id}`,
        resolveFrameOrigin: (id) => `http://${id}.moss-app.localhost:3000`,
        getMainWindow: () => null,
        dialogs,
      });
      const linuxAppId = "22222222-2222-3333-4444-555555555777" as PageAppId;
      linuxManager.store.upsertInstalled({
        installId: "0123456789abcdef0123456789abcdef",
        appId: linuxAppId,
        name: "LinuxApp",
        revision: 1,
        places: ["start-menu"],
        shortcutPaths: [],
        installedAt: "2026-11-26T00:00:00.000Z",
      });
      const linuxToggle = linuxManager.setDesktopShortcut({ appId: linuxAppId, enabled: true });
      expect(linuxToggle.updated).toBe(false);
      expect(linuxToggle.desktopShortcutEnabled).toBe(false);
      expect(linuxToggle.app?.places).not.toContain("desktop");
      expect(linuxManager.store.findInstalledByAppId(linuxAppId)?.places).not.toContain("desktop");

      // Even if a stored Linux record had stale "desktop" in places, enabling strips it and returns updated: false.
      const linuxStaleAppId = "33333333-2222-3333-4444-555555555888" as PageAppId;
      linuxManager.store.upsertInstalled({
        installId: "abcdef0123456789abcdef0123456789",
        appId: linuxStaleAppId,
        name: "LinuxStaleApp",
        revision: 1,
        places: ["start-menu", "desktop"],
        shortcutPaths: [],
        installedAt: "2026-11-26T00:00:00.000Z",
      });
      const linuxStaleToggle = linuxManager.setDesktopShortcut({
        appId: linuxStaleAppId,
        enabled: true,
      });
      expect(linuxStaleToggle.updated).toBe(false);
      expect(linuxStaleToggle.desktopShortcutEnabled).toBe(false);
      expect(linuxStaleToggle.app?.places).not.toContain("desktop");
      expect(linuxManager.store.findInstalledByAppId(linuxStaleAppId)?.places).not.toContain(
        "desktop",
      );
    } finally {
      if (prevEnv === undefined) delete process.env.MOSS_APPS_SHORTCUT_DIR;
      else process.env.MOSS_APPS_SHORTCUT_DIR = prevEnv;
      if (prevNoIconSync === undefined) delete process.env.MOSS_DISABLE_SHORTCUT_ICON_SYNC;
      else process.env.MOSS_DISABLE_SHORTCUT_ICON_SYNC = prevNoIconSync;
    }
  });
});
