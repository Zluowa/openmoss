import { useMutation } from "@tanstack/react-query";
import { serverMossCloudStartGoogleOAuthMutationOptions } from "./mossServerReactQuery";
import { useState } from "react";
import { SiGoogle } from "react-icons/si";

import { Button } from "~/components/ui/button";
import { ensureNativeApi } from "~/nativeApi";

import { MossAuthFieldMessage } from "./MossAuthShell";
import { beginMossGoogleOAuth, mossGoogleOAuthStartErrorMessage } from "./mossGoogleOAuth.logic";
import {
  type MossGoogleOAuthPurpose,
  recordMossGoogleOAuthPurpose,
} from "./mossGoogleOAuthPurpose";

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
  const mutation = useMutation(serverMossCloudStartGoogleOAuthMutationOptions());
  const [ownError, setOwnError] = useState<string | null>(null);
  const setError = onError ?? setOwnError;

  const start = async () => {
    setError(null);
    try {
      await beginMossGoogleOAuth({
        start: () => mutation.mutateAsync(),
        openExternal: (authorizationUrl) => ensureNativeApi().shell.openExternal(authorizationUrl),
        onFlowOpened: ({ flowId, expiresAt }) =>
          recordMossGoogleOAuthPurpose({ flowId, purpose, expiresAt }),
      });
    } catch (cause) {
      setError(mossGoogleOAuthStartErrorMessage(cause));
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Button
        aria-label="使用 Google 继续"
        className="w-full gap-2"
        disabled={mutation.isPending}
        onClick={() => void start()}
        size="lg"
        type="button"
        variant="outline"
      >
        <SiGoogle aria-hidden="true" className="size-4" />
        {mutation.isPending ? "正在打开 Google…" : "使用 Google 继续"}
      </Button>
      {onError ? null : <MossAuthFieldMessage error={ownError} id="moss-google-error" />}
    </div>
  );
}
