import { ProviderInstanceId } from "@moss/contracts";
import { mossLaneEngineDefaultModel } from "@moss/shared/mossRealmCatalog";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";

import { MossAuthFieldMessage, MossAuthLoading, MossAuthShell } from "./MossAuthShell";
import { activateMossChatSelection } from "./activateMossChatSelection";
import {
  mossEnterpriseKeyErrorMessage,
  mossEnterpriseKeyStatusNotice,
  validateMossEnterpriseKeyInput,
} from "./mossEnterpriseKey.logic";
import { MOSS_POST_AUTH_CHAT_SEARCH } from "./mossPostAuthLanding";
import {
  serverMossEnterpriseKeyActivateMutationOptions,
  serverMossEnterpriseKeySignInMutationOptions,
  serverMossEnterpriseKeySignOutMutationOptions,
  serverMossEnterpriseKeyStateQueryOptions,
} from "./mossServerReactQuery";
import { useGT, T } from "gt-react";

const ENTERPRISE_CODEX_MODEL = mossLaneEngineDefaultModel("enterprise", "codex");
if (!ENTERPRISE_CODEX_MODEL) {
  throw new Error("The enterprise lane needs a default Codex model.");
}

const linkClassName =
  "rounded-inline font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60";

function selectEnterpriseChat(queryClient: QueryClient) {
  activateMossChatSelection(queryClient, {
    provider: "codex",
    instanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
    model: ENTERPRISE_CODEX_MODEL!,
  });
}

function EnterpriseKeyForm({
  pending,
  serverError,
  onSubmit,
}: {
  readonly pending: boolean;
  readonly serverError: string | null;
  readonly onSubmit: (apiKey: string) => Promise<void>;
}) {
  const gt = useGT();

  const [apiKey, setApiKey] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  // A newer error replaces the one shown: Moss's answer clears the field's own.
  useEffect(() => {
    if (serverError) setFieldError(null);
  }, [serverError]);
  const shownError = fieldError ?? serverError;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const error = validateMossEnterpriseKeyInput(apiKey);
    setFieldError(error);
    if (error) {
      keyRef.current?.focus();
      return;
    }
    void onSubmit(apiKey.trim())
      .then(() => setApiKey(""))
      // React Query owns the visible mutation error.
      .catch(() => undefined);
  };

  return (
    <form
      aria-busy={pending}
      className="flex min-w-0 flex-col gap-3"
      noValidate
      onSubmit={handleSubmit}
    >
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor="moss-enterprise-api-key">
          <T>Enterprise key</T>
        </Label>
        <Input
          ref={keyRef}
          aria-describedby={shownError ? "moss-enterprise-api-key-error" : undefined}
          aria-invalid={Boolean(fieldError)}
          autoComplete="off"
          autoFocus
          id="moss-enterprise-api-key"
          name="apiKey"
          onChange={(event) => {
            setApiKey(event.target.value);
            setFieldError(null);
          }}
          placeholder="moss_sk_…"
          spellCheck={false}
          type="password"
          value={apiKey}
        />
        <MossAuthFieldMessage error={shownError} id="moss-enterprise-api-key-error" />
      </div>
      <Button className="w-full" disabled={pending} size="lg" type="submit">
        {pending ? gt("Verifying...") : gt("Sign in")}
      </Button>
    </form>
  );
}

export function MossEnterpriseKeyPage() {
  const gt = useGT();

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const stateQuery = useQuery(serverMossEnterpriseKeyStateQueryOptions());
  const signIn = useMutation(serverMossEnterpriseKeySignInMutationOptions({ queryClient }));
  const activate = useMutation(serverMossEnterpriseKeyActivateMutationOptions({ queryClient }));
  const signOut = useMutation(serverMossEnterpriseKeySignOutMutationOptions({ queryClient }));
  const pending = signIn.isPending || activate.isPending || signOut.isPending;
  const mutationError = signIn.error ?? activate.error ?? signOut.error;
  const enterChat = async () => {
    selectEnterpriseChat(queryClient);
    await navigate({ to: "/", search: MOSS_POST_AUTH_CHAT_SEARCH, replace: true });
  };
  const state = stateQuery.data;
  const statusNotice = mossEnterpriseKeyStatusNotice(state?.modelGatewayStatus);

  return (
    <MossAuthShell
      backToApp
      title={gt("Sign in with an enterprise key")}
      footer={
        <span>
          <Link className={linkClassName} to="/login" replace>
            <T>Sign in another way</T>
          </Link>
        </span>
      }
    >
      {stateQuery.isPending ? (
        <MossAuthLoading label={gt("Checking enterprise key…")} />
      ) : stateQuery.isError ? (
        <Alert variant="error">
          <AlertDescription>
            <T>Can't connect to Moss. Restart and try again.</T>
          </AlertDescription>
        </Alert>
      ) : state?.configured === false ? (
        <Alert variant="error">
          <AlertDescription>
            <T>This version of Moss has no enterprise model service configured. Update Moss.</T>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="flex min-w-0 flex-col gap-6">
          {state?.authenticated ? (
            <section className="flex min-w-0 flex-col gap-3 rounded-card border border-border/70 p-4">
              <p className="text-ui-lg text-muted-foreground" role="status">
                <T>Saved on this device</T>{" "}
                <span className="font-mono text-foreground">{state.keyPrefix}…</span>
                {state.active ? gt(", in use.") : "。"}
              </p>
              {statusNotice ? (
                <p className="text-ui-sm leading-5 text-destructive" role="alert">
                  {statusNotice}
                </p>
              ) : null}
              <div className="flex min-w-0 flex-wrap gap-2">
                <Button
                  disabled={pending}
                  onClick={() =>
                    void (state.active ? Promise.resolve() : activate.mutateAsync())
                      .then(enterChat)
                      .catch(() => undefined)
                  }
                  size="sm"
                >
                  {state.active ? gt("Enter Moss") : gt("Use saved key")}
                </Button>
                <Button
                  disabled={pending}
                  onClick={() => signOut.mutate()}
                  size="sm"
                  variant="ghost"
                >
                  <T>Remove key</T>
                </Button>
              </div>
            </section>
          ) : null}
          <EnterpriseKeyForm
            pending={pending}
            serverError={mutationError ? mossEnterpriseKeyErrorMessage(mutationError) : null}
            onSubmit={async (apiKey) => {
              await signIn.mutateAsync({ apiKey });
              await enterChat();
            }}
          />
        </div>
      )}
    </MossAuthShell>
  );
}
