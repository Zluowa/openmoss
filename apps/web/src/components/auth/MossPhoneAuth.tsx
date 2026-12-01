import type { MossAccountStartPhoneLoginResult, ServerSettings } from "@moss/contracts";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { MossOtpInput } from "~/components/ui/input-otp";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { serverQueryKeys } from "~/lib/serverReactQuery";
import { useTranslation } from "~/localization";
import {
  serverMossAccountSessionQueryOptions,
  serverMossCloudAccountStateQueryOptions,
  serverMossEnterpriseKeyStateQueryOptions,
  serverMossPhoneLoginMutationOptions,
  synchronizeMossManagedChatReadiness,
} from "./mossServerReactQuery";
import { MOSS_IMMEDIATE_MODEL_SELECTION } from "./activateMossChatSelection";
import { MossAuthFieldMessage, MossAuthLoading, MossAuthShell } from "./MossAuthShell";
import { MossGoogleOAuthButton } from "./MossGoogleOAuth";
import {
  normalizeMainlandPhoneInput,
  phoneAuthErrorMessageKey,
  validateMainlandPhone,
  validatePhoneCode,
} from "./mossPhoneAuth.logic";
import {
  completeMossPhoneLogin,
  resolveMossPhoneAuthenticatedSurface,
} from "./mossPhoneLogin.logic";
import { MOSS_POST_AUTH_CHAT_SEARCH } from "./mossPostAuthLanding";
import { useGT, T } from "gt-react";

const fieldClassName = "flex min-w-0 flex-col gap-2";

/**
 * The +86 field is the shared input's own frame drawn around a prefix and a bare input, so it
 * has the same border in light and dark as the key field and turns red on an error like it.
 */
const PHONE_FIELD_FRAME_CLASS_NAME =
  "flex min-h-control min-w-0 items-center rounded-control border border-border bg-background text-ui text-foreground has-aria-invalid:border-destructive/30 has-focus-visible:border-foreground/30 has-focus-visible:has-aria-invalid:border-destructive/50 has-disabled:opacity-64 dark:bg-input/32";

async function synchronizeMossPhoneLoginSettings(
  queryClient: QueryClient,
): Promise<ServerSettings | null> {
  await synchronizeMossManagedChatReadiness(queryClient);
  return queryClient.getQueryData<ServerSettings>(serverQueryKeys.settings()) ?? null;
}

export function MossPhoneLoginForm({
  pending,
  serverError,
  onSendCode,
  onVerifyCode,
  resendCooldownMs = 60_000,
}: {
  readonly pending: boolean;
  readonly serverError: string | null;
  readonly onSendCode: (phoneNumber: string) => Promise<MossAccountStartPhoneLoginResult>;
  readonly onVerifyCode: (input: {
    readonly challenge: MossAccountStartPhoneLoginResult;
    readonly code: string;
  }) => Promise<void>;
  readonly resendCooldownMs?: number | undefined;
}) {
  const gt = useGT();

  const { t } = useTranslation();
  const [phoneNumber, setPhoneNumber] = useState("");
  const [code, setCode] = useState("");
  // challenge.expiresAt is only Moss's own bookkeeping. How long an SMS code
  // really lives is a MemFire Auth console setting the API never reports, so
  // the form must not show it as the code's lifetime.
  const [challenge, setChallenge] = useState<MossAccountStartPhoneLoginResult | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [sendNotice, setSendNotice] = useState<"sent" | "resent" | null>(null);
  const [cooldownEndsAt, setCooldownEndsAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const phoneRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  // Every request, even one that failed or timed out, may have replaced the
  // code MemFire holds for that number, so any later code is a replacement.
  const requestedPhonesRef = useRef(new Set<string>());

  // A newer error replaces the one shown: an answer from Moss or Google clears the field's own.
  useEffect(() => {
    if (serverError) setFieldError(null);
  }, [serverError]);
  const shownError = fieldError ?? serverError;

  const cooldownSeconds = Math.max(0, Math.ceil((cooldownEndsAt - now) / 1_000));
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const sendCode = async () => {
    const validationError = validateMainlandPhone(phoneNumber);
    setFieldError(validationError);
    if (validationError) {
      phoneRef.current?.focus();
      return;
    }
    const requestedPhone = normalizeMainlandPhoneInput(phoneNumber);
    const replacesEarlierCode = requestedPhonesRef.current.has(requestedPhone);
    requestedPhonesRef.current.add(requestedPhone);
    setSendNotice(null);
    let result: MossAccountStartPhoneLoginResult;
    try {
      result = await onSendCode(requestedPhone);
    } catch {
      return;
    }
    setChallenge(result);
    setSendNotice(replacesEarlierCode ? "resent" : "sent");
    setPhoneNumber(result.phoneNumber);
    setCode("");
    setCooldownEndsAt(Date.now() + Math.max(0, resendCooldownMs));
    setNow(Date.now());
    requestAnimationFrame(() => codeRef.current?.focus());
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!challenge) {
      await sendCode();
      return;
    }
    const validationError = validatePhoneCode(code);
    setFieldError(validationError);
    if (validationError) {
      codeRef.current?.focus();
      return;
    }
    try {
      await onVerifyCode({ challenge, code: code.trim() });
    } catch {
      setCode("");
      requestAnimationFrame(() => codeRef.current?.focus());
    }
  };

  const changePhone = () => {
    setChallenge(null);
    setCode("");
    setFieldError(null);
    setSendNotice(null);
    requestAnimationFrame(() => phoneRef.current?.focus());
  };

  return (
    <form
      aria-busy={pending}
      className="flex min-w-0 flex-col gap-3"
      noValidate
      onSubmit={handleSubmit}
    >
      {!challenge ? (
        <div className={fieldClassName}>
          <Label htmlFor="moss-phone-number">
            <T>Phone number</T>
          </Label>
          <div className={PHONE_FIELD_FRAME_CLASS_NAME}>
            <span className="shrink-0 border-r border-border px-3 text-ui-lg text-muted-foreground">
              +86
            </span>
            <Input
              ref={phoneRef}
              aria-describedby={shownError ? "moss-phone-number-error" : undefined}
              aria-invalid={Boolean(fieldError)}
              autoComplete="tel-national"
              autoFocus
              className="min-w-0 flex-1 self-stretch"
              disabled={pending}
              id="moss-phone-number"
              inputMode="tel"
              maxLength={18}
              name="phone"
              onChange={(event) => {
                setPhoneNumber(event.target.value);
                setFieldError(null);
              }}
              placeholder={gt("Enter a mainland China phone number")}
              unstyled
              value={phoneNumber}
            />
          </div>
          <MossAuthFieldMessage error={shownError} id="moss-phone-number-error" />
        </div>
      ) : (
        <>
          <div className="flex min-h-10 items-center justify-between gap-3 rounded-control border border-border bg-background px-3 py-2">
            <span className="text-ui-lg text-foreground">{challenge.phoneNumber}</span>
            <Button disabled={pending} onClick={changePhone} size="xs" type="button" variant="link">
              <T>Change phone number</T>
            </Button>
          </div>
          <div className={fieldClassName}>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="moss-phone-code">
                <T>SMS code</T>
              </Label>
              <Button
                className="h-auto min-h-0 px-0 py-0"
                disabled={pending || cooldownSeconds > 0}
                onClick={() => void sendCode()}
                size="xs"
                type="button"
                variant="link"
              >
                {cooldownSeconds > 0
                  ? gt("Resend in {cooldownSeconds}s", { cooldownSeconds })
                  : gt("Resend")}
              </Button>
            </div>
            <MossOtpInput
              ref={codeRef}
              aria-describedby="moss-phone-code-error"
              aria-invalid={Boolean(fieldError)}
              autoComplete="one-time-code"
              disabled={pending}
              id="moss-phone-code"
              inputMode="numeric"
              name="code"
              onChange={(value) => {
                setCode(value.replace(/\D/gu, "").slice(0, 6));
                setFieldError(null);
              }}
              pasteTransformer={(pasted) => pasted.replace(/\D/gu, "").slice(0, 6)}
              value={code}
            />
            <MossAuthFieldMessage
              error={shownError}
              id="moss-phone-code-error"
              note={
                sendNotice
                  ? t(
                      sendNotice === "resent"
                        ? "mossPhoneLogin.codeResent"
                        : "mossPhoneLogin.codeSent",
                    )
                  : null
              }
            />
          </div>
        </>
      )}

      <Button className="w-full" disabled={pending} size="lg" type="submit">
        {pending
          ? challenge
            ? gt("Signing in…")
            : gt("Sending…")
          : challenge
            ? gt("Sign in")
            : gt("Get code")}
      </Button>
    </form>
  );
}

export function MossPhoneLoginPage({
  addPhoneLane = false,
}: {
  readonly addPhoneLane?: boolean | undefined;
} = {}) {
  const gt = useGT();

  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const accountQuery = useQuery(serverMossAccountSessionQueryOptions({ retry: 0 }));
  const cloudQuery = useQuery(serverMossCloudAccountStateQueryOptions());
  const enterpriseQuery = useQuery(serverMossEnterpriseKeyStateQueryOptions());
  const mutation = useMutation(serverMossPhoneLoginMutationOptions({ queryClient }));
  const [restorationError, setRestorationError] = useState<string | null>(null);
  // Google's failure shows in the form's one message line; whichever came last is shown.
  const [googleError, setGoogleError] = useState<string | null>(null);
  const authenticatedByCurrentMutation =
    mutation.data !== undefined && "authenticated" in mutation.data && mutation.data.authenticated;
  const phoneAuthenticated = Boolean(accountQuery.data?.authenticated);
  const otherLaneAuthenticated =
    !addPhoneLane &&
    (Boolean(cloudQuery.data?.authenticated) ||
      Boolean(enterpriseQuery.data?.authenticated && enterpriseQuery.data?.active));
  const sessionAuthenticated = phoneAuthenticated || otherLaneAuthenticated;
  const authenticatedSurface = resolveMossPhoneAuthenticatedSurface({
    sessionAuthenticated,
    currentMutationAuthenticated: authenticatedByCurrentMutation,
    recoveryError: restorationError,
  });

  useEffect(() => {
    if (!sessionAuthenticated || authenticatedByCurrentMutation) return;
    let active = true;
    setRestorationError(null);
    void completeMossPhoneLogin({
      authenticated: true,
      navigate: () => navigate({ to: "/", search: MOSS_POST_AUTH_CHAT_SEARCH, replace: true }),
      queryClient,
      synchronize: () => synchronizeMossPhoneLoginSettings(queryClient),
      ...(phoneAuthenticated ? {} : { immediateModelSelection: MOSS_IMMEDIATE_MODEL_SELECTION }),
    })
      .then((completed) => {
        if (active && !completed) {
          setRestorationError(gt("Can't enter Moss. Try again."));
        }
      })
      .catch(() => {
        if (active) setRestorationError(gt("Can't enter Moss. Try again."));
      });
    return () => {
      active = false;
    };
  }, [
    authenticatedByCurrentMutation,
    navigate,
    phoneAuthenticated,
    queryClient,
    sessionAuthenticated,
    gt,
  ]);

  const error = mutation.error
    ? t(
        phoneAuthErrorMessageKey(
          mutation.error,
          mutation.variables && "code" in mutation.variables ? "verify" : "send",
        ),
      )
    : restorationError;

  return (
    <MossAuthShell backToApp title={gt("Sign in to Moss")}>
      <div className="flex min-w-0 flex-col gap-5">
        {authenticatedSurface === "preparing" ? (
          <MossAuthLoading label={gt("Entering Moss…")} />
        ) : authenticatedSurface === "recovery" ? (
          <div className="flex flex-col gap-3">
            <Alert variant="error">
              <AlertDescription>{restorationError}</AlertDescription>
            </Alert>
            <Button onClick={() => void navigate({ to: "/account", replace: true })}>
              <T>Go to account page and retry</T>
            </Button>
          </div>
        ) : !accountQuery.isError && accountQuery.data?.configured === false ? (
          <Alert variant="error">
            <AlertDescription>
              <T>Phone sign-in isn't configured yet.</T>
            </AlertDescription>
          </Alert>
        ) : (
          <MossPhoneLoginForm
            pending={mutation.isPending}
            serverError={googleError ?? error}
            onSendCode={async (phoneNumber) => {
              setGoogleError(null);
              const result = await mutation.mutateAsync({ phoneNumber });
              if (!("challengeId" in result))
                throw new Error("The verification code request returned no challenge.");
              return result;
            }}
            onVerifyCode={async ({ challenge, code }) => {
              setGoogleError(null);
              const result = await mutation.mutateAsync({
                challengeId: challenge.challengeId,
                phoneNumber: challenge.phoneNumber,
                code,
              });
              if ("authenticated" in result && result.authenticated) {
                try {
                  await completeMossPhoneLogin({
                    authenticated: true,
                    navigate: () =>
                      navigate({ to: "/", search: MOSS_POST_AUTH_CHAT_SEARCH, replace: true }),
                    queryClient,
                    synchronize: () => synchronizeMossPhoneLoginSettings(queryClient),
                  });
                } catch {
                  setRestorationError(
                    gt("You're signed in, but can't enter Moss right now. Try again."),
                  );
                }
              }
            }}
          />
        )}

        <MossOtherLoginOptions
          onGoogleError={(message) => {
            if (message) mutation.reset();
            setGoogleError(message);
          }}
        />
      </div>
    </MossAuthShell>
  );
}

/**
 * The other two sign-in lanes: Google and an enterprise key. Switching to the key page replaces
 * this entry, so one 返回 leaves sign-in. `onGoogleError` takes Google's failure into the page's
 * one message line; without it the button shows the line itself.
 */
export function MossOtherLoginOptions({
  onGoogleError,
}: {
  readonly onGoogleError?: ((message: string | null) => void) | undefined;
} = {}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="h-px bg-border" role="separator" />
      <MossGoogleOAuthButton onError={onGoogleError} />
      <Button
        className="w-full"
        render={<Link replace to="/login/api-key" />}
        size="lg"
        variant="outline"
      >
        <T>Sign in with an enterprise key</T>
      </Button>
    </div>
  );
}
