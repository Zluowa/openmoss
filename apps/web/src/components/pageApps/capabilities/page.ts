// FILE: page.ts
// Purpose: Shell half of `page`: metadata, and publishing a new version of
// the page after the viewer confirms it.
// Layer: Web pageApps capability

import {
  PageAppCapabilityError,
  type PageAppShellPlugin,
} from "@moss/shared/pageAppCapabilityPlugin";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export const pageShellPlugin: PageAppShellPlugin = {
  name: "page",
  consent: "none",
  modes: ["full", "embed"],
  label: m(msg("Update app page")),
  purpose: m(msg("Lets this app page publish a new version of itself.")),
  rateLimit: { burst: 3, perMinute: 6 },
  call: async (ctx, method, args) => {
    if (method === "metadata") return ctx.serverCall("metadata", null);
    if (method === "publish") {
      const ok = await ctx.confirm({
        title: m(msg("Publish new version?")),
        body: m(
          msg(
            "“{title}” wants to replace itself with new content. The old version stays in the history.",
            {
              title: ctx.title,
            },
          ),
        ),
        confirmLabel: m(msg("Publish")),
      });
      if (!ok) throw new PageAppCapabilityError("not_granted", "The viewer did not publish.");
      return ctx.serverCall("publish", args);
    }
    throw new PageAppCapabilityError("invalid_argument", `page has no "${method}".`);
  },
};
