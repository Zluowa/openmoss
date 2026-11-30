import type { ServerProviderUsageSnapshot } from "@moss/contracts";

import type { TranslationKey } from "~/localization";

/** The one line an account shows when it has no usage to draw; never the server's own text. */
export function providerUsageStatusLineKey(
  status: ServerProviderUsageSnapshot["status"],
): TranslationKey | undefined {
  switch (status) {
    case "needs-auth":
      return "settings.usage.line.needsAuth";
    case "unsupported":
      return "settings.usage.line.unsupported";
    case "error":
      return "settings.usage.line.error";
    default:
      return undefined;
  }
}
