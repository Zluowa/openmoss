// FILE: mossbot.ts
// Purpose: Shell half of `mossbot`: lets meeting / workspace Page Apps invite
// Mossbot assistants, post meeting notes, generate summaries, and ask in context.
// Layer: Web pageApps capability

import {
  PageAppCapabilityError,
  type PageAppShellPlugin,
} from "@moss/shared/pageAppCapabilityPlugin";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

const METHODS = new Set([
  "listBots",
  "joinMeeting",
  "postNote",
  "summarizeMeeting",
  "askInMeeting",
]);

export const mossbotShellPlugin: PageAppShellPlugin = {
  name: "mossbot",
  consent: "standing",
  modes: ["full", "embed"],
  label: m(msg("Moss assistant collaboration")),
  purpose: m(msg("Lets this app page invite Moss assistants to meetings and write up the notes.")),
  rateLimit: { burst: 10, perMinute: 40 },
  call: (ctx, method, args) => {
    if (!METHODS.has(method)) {
      throw new PageAppCapabilityError("invalid_argument", `mossbot has no "${method}".`);
    }
    return ctx.serverCall(method, args);
  },
};
