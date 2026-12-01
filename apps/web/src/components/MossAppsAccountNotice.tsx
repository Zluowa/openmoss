import type { MossAppsAvailability } from "@moss/contracts";
import { useTranslation } from "~/localization";
import { Alert, AlertAction, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";

/**
 * Account scope stays beside the Apps catalog, in the one in-page notice: a short line that names
 * what is out of reach, with at most one action. No provider setup details.
 */
export function MossAppsAccountNotice({
  availability,
  onAction,
}: {
  readonly availability: MossAppsAvailability;
  readonly onAction: () => void;
}) {
  const { t } = useTranslation();
  if (availability === "ready") return null;
  return (
    <Alert size="sm" role="status" data-testid="moss-apps-account-notice">
      <AlertTitle className="font-normal">
        {t(
          availability === "authentication-required"
            ? "apps.error.login"
            : availability === "login-account-required"
              ? "apps.error.loginAccount"
              : availability === "unconfigured"
                ? "apps.error.unconfigured"
                : "plugins.warning.appCatalogUnreachable",
        )}
      </AlertTitle>
      {/* Nothing to retry or sign in to while Moss Apps is not offered (a gateway without the
          Apps module answers that way too): one calm line, no button. */}
      {availability !== "unconfigured" ? (
        <AlertAction>
          <Button variant="ghost" size="xs" onClick={onAction}>
            {t(
              availability === "authentication-required"
                ? "sidebar.accountMenu.signIn"
                : availability === "login-account-required"
                  ? "sidebar.accountMenu.chooseAccount"
                  : "apps.connect.retry",
            )}
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  );
}
