import type { ProviderKind, ServerProviderStatus } from "@moss/contracts";
import { Button } from "~/components/ui/button";
import { ExternalLinkIcon } from "~/lib/icons";
import { useTranslation } from "~/localization";
import { AgentInstallButton } from "../AgentInstallButton";
import { AgentSignInButton } from "../AgentSignInButton";
import type { CliAgentState } from "./cliAgentState";

/** The one button an agent's state carries, drawn the same (outline, like the page's other
 *  buttons) in the list and on its page. */
export function CliAgentAction(props: {
  readonly provider: ProviderKind;
  readonly title: string;
  readonly setupDocsHref: string;
  readonly state: CliAgentState;
  readonly providerStatus: ServerProviderStatus | undefined;
  readonly onOpenGuide: () => void;
}) {
  const { t, format } = useTranslation();
  const { state } = props;
  if (state.action === "install" && state.readiness) {
    return (
      <AgentInstallButton
        provider={props.provider}
        providerLabel={props.title}
        readiness={state.readiness}
        status={props.providerStatus}
        fallbackUrl={props.setupDocsHref}
      />
    );
  }
  if (state.action === "signIn") {
    return (
      <AgentSignInButton
        provider={props.provider}
        providerLabel={props.title}
        status={props.providerStatus}
        variant="outline"
      />
    );
  }
  if (state.action === "signInGuide") {
    return (
      <Button
        type="button"
        size="xs"
        variant="outline"
        aria-label={format("chat.modelSource.signInFor", { provider: props.title })}
        onClick={props.onOpenGuide}
      >
        {t("provider.readiness.signInAction")}
      </Button>
    );
  }
  if (state.action === "guide") {
    return (
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={props.onOpenGuide}
        aria-label={format("settings.providers.setupGuideAria", { provider: props.title })}
      >
        {t("settings.providers.setupGuide")}
        <ExternalLinkIcon className="size-3" />
      </Button>
    );
  }
  return null;
}
