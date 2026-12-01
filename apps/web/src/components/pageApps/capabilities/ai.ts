// FILE: ai.ts
// Purpose: Shell half of `ai`: one memoryless model request through Moss,
// streamed back to the page.
// Layer: Web pageApps capability

import type { PageAppShellPlugin } from "@moss/shared/pageAppCapabilityPlugin";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export const aiShellPlugin: PageAppShellPlugin = {
  name: "ai",
  consent: "standing",
  modes: ["full", "embed"],
  label: m(msg("Use AI")),
  purpose: m(
    msg("Lets this app page ask models questions through your Moss account, using your credits."),
  ),
  rateLimit: { burst: 6, perMinute: 20 },
  watch: (ctx, method, args, sink) => {
    if (method !== "ask") {
      sink.end({ code: "invalid_argument", message: m(msg('ai has no "{method}".', { method })) });
      return () => undefined;
    }
    return ctx.serverWatch("ask", args, sink);
  },
};
