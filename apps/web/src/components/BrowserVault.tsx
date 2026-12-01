import { useCallback, useEffect, useRef, useState } from "react";
import type { BrowserVaultSettings, BrowserVaultSnapshot } from "@moss/contracts";
import { CentralIcon } from "~/lib/central-icons";
import { Key01Icon } from "~/lib/icons";
import { readNativeApi } from "~/nativeApi";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "./ui/dialog";
import { DisclosureRegion } from "./ui/DisclosureRegion";
import { Switch } from "./ui/switch";
import { BrowserVaultMaster } from "./BrowserVaultMaster";
import { BrowserCookieImport, type BrowserCookieDestination } from "./BrowserCookieImport";
import { useGT, T } from "gt-react";

const OPEN_EVENT = "moss:open-browser-vault";

/** Opens the saved-logins dialog, offering cookie import for `destination` when given. */
export function openBrowserVault(destination?: BrowserCookieDestination): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, destination ? { detail: destination } : {}));
}

export function BrowserVaultButton({
  destination,
}: {
  destination?: BrowserCookieDestination | undefined;
}) {
  const gt = useGT();

  if (!readNativeApi()?.browser.vault) return null;
  return (
    <IconButton
      variant="ghost"
      size="icon-sm"
      label={gt("Saved logins")}
      title={gt("Saved logins")}
      onClick={() => openBrowserVault(destination)}
    >
      <Key01Icon className="size-4" />
    </IconButton>
  );
}

export function BrowserVaultDialog() {
  const gt = useGT();

  const rawVaultApi = readNativeApi()?.browser.vault;
  // Test doubles proxy unknown namespaces with truthy no-op functions; only a
  // vault with a real API surface counts as present.
  const api =
    rawVaultApi &&
    typeof rawVaultApi.snapshot === "function" &&
    typeof rawVaultApi.onChanged === "function"
      ? rawVaultApi
      : undefined;
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<BrowserVaultSnapshot>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [master, setMaster] = useState<
    { kind: "setup" | "unlock" } | { kind: "reveal"; id: string } | null
  >(null);
  const [destination, setDestination] = useState<BrowserCookieDestination>();
  const revision = useRef(0);
  const mounted = useRef(false);
  const lastPrompt = useRef<string | undefined>(undefined);

  const reload = useCallback(async () => {
    if (!api || !mounted.current) return;
    const request = ++revision.current;
    try {
      const next = await api.snapshot();
      if (!mounted.current || request !== revision.current) return;
      setSnapshot(next);
      const id = next.pending[0]?.id;
      if (id && id !== lastPrompt.current) setOpen(true);
      lastPrompt.current = id;
    } catch {
      if (mounted.current && request === revision.current)
        setError(gt("Saved logins could not be loaded."));
    }
  }, [api, gt]);

  useEffect(() => {
    mounted.current = true;
    const show = (event: Event) => {
      setDestination((event as CustomEvent<BrowserCookieDestination | undefined>).detail);
      setOpen(true);
      void reload();
    };
    window.addEventListener(OPEN_EVENT, show);
    const unsubscribe = api?.onChanged(() => {
      void reload();
    });
    void reload();
    return () => {
      mounted.current = false;
      revision.current++;
      unsubscribe?.();
      window.removeEventListener(OPEN_EVENT, show);
    };
  }, [api, reload]);

  const act = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
    } catch {
      if (mounted.current) setError(gt("The change could not be saved. Please try again."));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const configure = (changes: Partial<BrowserVaultSettings>) => {
    if (!snapshot || !api) return;
    void act(() => api.configure({ ...snapshot.settings, ...changes }));
  };

  if (!api) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setDeleting(null);
          setMaster(null);
        }
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader className="pb-3">
          <DialogTitle className="flex items-center gap-2 pr-8">
            <CentralIcon name="key-1" className="size-4 text-muted-foreground" />
            <T>Saved logins</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {error || snapshot?.error ? (
            <div
              className="flex items-center justify-between gap-3 py-3 text-ui leading-snug text-destructive"
              role="alert"
            >
              <span>{error ?? snapshot?.error}</span>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  void reload();
                }}
              >
                <T>Retry</T>
              </Button>
            </div>
          ) : null}
          {!snapshot ? (
            <p className="py-6 text-ui leading-snug text-muted-foreground" role="status">
              <T>Loading saved logins...</T>
            </p>
          ) : (
            <>
              {snapshot.protection.locked ? (
                <div className="flex items-center justify-between gap-3 py-4 text-ui leading-snug">
                  <span>
                    <T>Saved logins are locked.</T>
                  </span>
                  <Button
                    size="sm"
                    onClick={() =>
                      setMaster({ kind: snapshot.protection.configured ? "unlock" : "setup" })
                    }
                  >
                    {snapshot.protection.configured ? gt("Unlock") : gt("Set master password")}
                  </Button>
                </div>
              ) : null}
              {open && master && master.kind !== "reveal" ? (
                <BrowserVaultMaster
                  key={master.kind}
                  api={api}
                  action={master}
                  onDone={() => {
                    setMaster(null);
                    void reload();
                  }}
                />
              ) : null}
              {snapshot.pending.map((prompt) => (
                <section key={prompt.id} className="border-b py-4">
                  <h3 className="text-ui-lg font-medium">
                    {prompt.mode === "update" ? gt("Update password?") : gt("Save password?")}
                  </h3>
                  <p className="mt-1 break-words text-ui leading-snug">{prompt.origin}</p>
                  <p className="break-words text-ui leading-snug text-muted-foreground">
                    {prompt.username}
                  </p>
                  <div className="mt-3 flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        void act(() => api.respond({ id: prompt.id, save: false }));
                      }}
                    >
                      <T>Not now</T>
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        void act(() => api.respond({ id: prompt.id, save: true }));
                      }}
                    >
                      {prompt.mode === "update" ? gt("Update") : gt("Save")}
                    </Button>
                  </div>
                </section>
              ))}
              <section aria-label={gt("Saved accounts")} className="pt-3">
                <div className="flex items-center justify-between pb-2 text-ui leading-snug font-medium text-muted-foreground">
                  <h3>
                    <T>Logins</T>
                  </h3>
                  <span>{snapshot.logins.length}</span>
                </div>
                {snapshot.logins.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 py-6 text-center">
                    <CentralIcon name="keyhole" className="size-7 text-muted-foreground/60" />
                    <p className="text-ui leading-snug text-muted-foreground">
                      <T>No saved logins.</T>
                    </p>
                    <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                      <T>Back to browser</T>
                    </Button>
                  </div>
                ) : (
                  <ul className="divide-y">
                    {snapshot.logins.map((login) => (
                      <li key={login.id} className="py-3">
                        <div className="flex items-start gap-3">
                          <CentralIcon name="key-1" className="mt-1 size-4 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-ui leading-snug font-medium">
                              {login.origin}
                            </p>
                            <p className="break-words text-ui leading-snug text-muted-foreground">
                              {login.username || gt("No username")}
                            </p>
                            <p className="mt-1 text-ui leading-snug text-muted-foreground">
                              {login.source === "agent"
                                ? gt("Saved by an agent")
                                : login.source === "user"
                                  ? gt("Saved by you")
                                  : gt("Saved login")}
                            </p>
                            {login.status !== "saved" ? (
                              <p className="mt-1 text-ui leading-snug text-muted-foreground">
                                <T>Unfinished signup</T>
                                {login.status === "expired" ? gt(" (expired)") : ""}
                              </p>
                            ) : null}
                          </div>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={gt("Reveal password for {value}", {
                              value: login.username || login.origin,
                            })}
                            title={gt("Reveal password")}
                            disabled={busy}
                            onClick={() =>
                              setMaster(
                                snapshot.protection.configured
                                  ? { kind: "reveal", id: login.id }
                                  : { kind: "setup" },
                              )
                            }
                          >
                            <CentralIcon name="eye-open" className="size-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={gt("Delete login for {value}", {
                              value: login.username || login.origin,
                            })}
                            title={gt("Delete login")}
                            disabled={busy}
                            onClick={() => setDeleting(login.id)}
                          >
                            <CentralIcon name="trash-can" className="size-4" />
                          </Button>
                        </div>
                        <DisclosureRegion
                          open={open && master?.kind === "reveal" && master.id === login.id}
                        >
                          {open && master?.kind === "reveal" && master.id === login.id ? (
                            <BrowserVaultMaster
                              key={login.id}
                              api={api}
                              action={master}
                              onDone={() => setMaster(null)}
                            />
                          ) : null}
                        </DisclosureRegion>
                        <DisclosureRegion open={deleting === login.id}>
                          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 text-ui leading-snug">
                            <span>
                              <T>Delete this saved login?</T>
                            </span>
                            <div className="flex gap-2">
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() => setDeleting(null)}
                              >
                                <T>Cancel</T>
                              </Button>
                              <Button
                                variant="destructive"
                                size="sm"
                                disabled={busy}
                                onClick={() => {
                                  void act(async () => {
                                    await api.remove(login.id);
                                    setDeleting(null);
                                  });
                                }}
                              >
                                Delete
                              </Button>
                            </div>
                          </div>
                        </DisclosureRegion>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section
                className="mt-3 space-y-4 border-t pt-4 pb-1 text-ui leading-snug"
                aria-label={gt("Saving and access")}
              >
                <h3 className="text-ui leading-snug font-medium text-muted-foreground">
                  <T>Saving &amp; access</T>
                </h3>
                <div className="flex items-center justify-between gap-4">
                  <span>
                    <T>Master password</T>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || snapshot.protection.locked}
                    onClick={() => {
                      if (snapshot.protection.configured) {
                        setMaster(null);
                        void act(() => api.lock());
                      } else setMaster({ kind: "setup" });
                    }}
                  >
                    {snapshot.protection.configured ? gt("Lock saved logins") : gt("Set up")}
                  </Button>
                </div>
                <label className="flex items-center justify-between gap-4">
                  <span>
                    <T>Allow agents to find saved accounts</T>
                  </span>
                  <Switch
                    aria-label={gt("Allow agents to find saved accounts")}
                    checked={snapshot.settings.agentUse}
                    disabled={busy}
                    onCheckedChange={(agentUse) => configure({ agentUse })}
                  />
                </label>
                <p className="text-ui leading-snug text-muted-foreground">
                  <T>Agent password filling and generation are unavailable.</T>
                </p>
                <label className="flex items-center justify-between gap-4">
                  <span>
                    <T>Offer to save passwords</T>
                  </span>
                  <Switch
                    aria-label={gt("Offer to save passwords")}
                    checked={snapshot.settings.offerSave}
                    disabled={busy}
                    onCheckedChange={(offerSave) =>
                      configure({ offerSave, ...(offerSave ? {} : { autosave: false }) })
                    }
                  />
                </label>
                <label className="flex items-center justify-between gap-4">
                  <span>
                    <T>Autosave accepted logins</T>
                  </span>
                  <Switch
                    aria-label={gt("Autosave accepted logins")}
                    checked={snapshot.settings.autosave}
                    disabled={busy || !snapshot.settings.offerSave}
                    onCheckedChange={(autosave) => configure({ autosave })}
                  />
                </label>
              </section>
              {open && destination ? (
                <BrowserCookieImport
                  key={`${destination.threadId}:${destination.tabId}:${destination.origin}`}
                  api={api}
                  destination={destination}
                />
              ) : null}
            </>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
