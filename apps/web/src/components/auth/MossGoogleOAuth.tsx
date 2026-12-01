import type { MossCloudAuthRouteSearch } from "./mossCloudAuth.logic";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  serverMossCloudAccountStateQueryOptions,
  serverMossCloudStartGoogleOAuthMutationOptions,
} from "./mossServerReactQuery";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { SiGoogle } from "react-icons/si";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { TextAction } from "~/components/ui/text-action";
import { useTranslation } from "~/localization";
import { ensureNativeApi } from "~/nativeApi";

import { MossAuthFieldMessage } from "./MossAuthShell";
import {
  beginMossGoogleOAuth,
  type MossGoogleOAuthLoopback,
  mossGoogleOAuthStartErrorMessage,
  parseMossGoogleOAuthPaste,
} from "./mossGoogleOAuth.logic";
import {
  type MossGoogleOAuthPurpose,
  recordMossGoogleOAuthPurpose,
} from "./mossGoogleOAuthPurpose";
import { useGT } from "gt-react";

/** How long the browser gets to come back before the paste step is offered. */
const PASTE_OFFER_DELAY_MS = 5_000;

type WaitingFlow = { readonly flowId: string; readonly expiresAt: string };

function desktopLoopback(onStarted: () => void): MossGoogleOAuthLoopback | null {
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  const start = bridge?.startGoogleLoopback;
  const expect = bridge?.expectGoogleLoopbackFlow;
  const close = bridge?.closeGoogleLoopback;
  if (!start || !expect || !close) return null;
  return {
    start: () => {
      onStarted();
      return start();
    },
    expect: (port, flowId, expiresAt) => expect(port, flowId, expiresAt),
    close: () => close(),
  };
}

/** Closes the desktop listener this screen opened, if any. */
function closeDesktopLoopback(): void {
  void window.desktopBridge?.closeGoogleLoopback?.().catch(() => undefined);
}

/**
 * 使用 Google 继续. A failure is one short line: in the page's own message line when the page
 * passes `onError` (the phone page), otherwise in a line under the button.
 */
export function MossGoogleOAuthButton({
  purpose = "login",
  onError,
}: {
  readonly purpose?: MossGoogleOAuthPurpose | undefined;
  readonly onError?: ((message: string | null) => void) | undefined;
}) {
  const gt = useGT();

  const { t } = useTranslation();
  const navigate = useNavigate();
  const accountQuery = useQuery(serverMossCloudAccountStateQueryOptions());
  const mutation = useMutation(serverMossCloudStartGoogleOAuthMutationOptions());
  const [ownError, setOwnError] = useState<string | null>(null);
  const setError = onError ?? setOwnError;
  const [waitingFlow, setWaitingFlow] = useState<WaitingFlow | null>(null);
  const [pasteOffered, setPasteOffered] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteValue, setPasteValue] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const loopbackOpenedRef = useRef(false);

  const closeLoopback = () => {
    if (!loopbackOpenedRef.current) return;
    loopbackOpenedRef.current = false;
    closeDesktopLoopback();
  };

  // Leaving the sign-in screen abandons its flow, so its listener goes too.
  useEffect(
    () => () => {
      if (loopbackOpenedRef.current) closeDesktopLoopback();
    },
    [],
  );

  const endWaiting = () => {
    setWaitingFlow(null);
    setPasteOffered(false);
    setPasteOpen(false);
    setPasteValue("");
    setPasteError(null);
  };

  useEffect(() => {
    if (!waitingFlow) return;
    const offerTimer = setTimeout(() => setPasteOffered(true), PASTE_OFFER_DELAY_MS);
    // The flow ends at its expiry: nothing pasted afterwards may reach it.
    const expiryTimer = setTimeout(
      () => {
        if (loopbackOpenedRef.current) {
          loopbackOpenedRef.current = false;
          closeDesktopLoopback();
        }
        setWaitingFlow(null);
        setPasteOffered(false);
        setPasteOpen(false);
        setPasteValue("");
        setPasteError(null);
      },
      Math.max(0, Date.parse(waitingFlow.expiresAt) - Date.now()),
    );
    return () => {
      clearTimeout(offerTimer);
      clearTimeout(expiryTimer);
    };
  }, [waitingFlow]);

  const start = async () => {
    setError(null);
    endWaiting();
    try {
      await beginMossGoogleOAuth({
        start: (options) => mutation.mutateAsync(options),
        openExternal: (authorizationUrl) => ensureNativeApi().shell.openExternal(authorizationUrl),
        // Off unless this deployment's Auth project allows the loopback return.
        loopback:
          accountQuery.data?.googleLoopbackRedirect === true
            ? desktopLoopback(() => {
                loopbackOpenedRef.current = true;
              })
            : null,
        onFlowOpened: ({ flowId, expiresAt }) => {
          recordMossGoogleOAuthPurpose({ flowId, purpose, expiresAt });
          setWaitingFlow({ flowId, expiresAt });
        },
      });
    } catch (cause) {
      setError(mossGoogleOAuthStartErrorMessage(cause));
    }
  };

  const submitPaste = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = parseMossGoogleOAuthPaste(pasteValue, waitingFlow?.flowId ?? null);
    // What was pasted is never shown again, whether or not it was accepted.
    setPasteValue("");
    if (!result.ok) {
      setPasteError(
        result.reason === "invalid"
          ? t("auth.googlePaste.invalid")
          : t("auth.googlePaste.wrongFlow"),
      );
      return;
    }
    closeLoopback();
    endWaiting();
    void navigate({
      to: "/auth/callback",
      search: result.search as MossCloudAuthRouteSearch,
      replace: true,
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Button
        aria-label={gt("Continue with Google")}
        className="w-full gap-2"
        disabled={mutation.isPending}
        onClick={() => void start()}
        size="lg"
        type="button"
        variant="outline"
      >
        <SiGoogle aria-hidden="true" className="size-4" />
        {mutation.isPending ? gt("Opening Google…") : gt("Continue with Google")}
      </Button>
      {onError ? null : <MossAuthFieldMessage error={ownError} id="moss-google-error" />}
      {waitingFlow && pasteOffered && !pasteOpen ? (
        <TextAction className="self-center" onClick={() => setPasteOpen(true)} type="button">
          {t("auth.googlePaste.reveal")}
        </TextAction>
      ) : null}
      {waitingFlow && pasteOpen ? (
        <form className="flex min-w-0 flex-col gap-2" onSubmit={submitPaste}>
          <div className="flex min-w-0 gap-2">
            <Input
              aria-invalid={pasteError !== null}
              aria-label={t("auth.googlePaste.label")}
              autoComplete="off"
              autoFocus
              className="min-w-0 flex-1"
              onChange={(event) => {
                setPasteValue(event.target.value);
                setPasteError(null);
              }}
              spellCheck={false}
              value={pasteValue}
            />
            <Button disabled={pasteValue.trim().length === 0} type="submit" variant="outline">
              {t("auth.googlePaste.continue")}
            </Button>
          </div>
          <MossAuthFieldMessage error={pasteError} id="moss-google-paste-error" />
        </form>
      ) : null}
    </div>
  );
}
