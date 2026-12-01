// FILE: media.ts
// Purpose: Shell half of `media`: image and video generation through the
// viewer's Moss account. Standing consent per page; guests are excluded.
// Layer: Web pageApps capability

import {
  PageAppCapabilityError,
  type PageAppShellPlugin,
} from "@moss/shared/pageAppCapabilityPlugin";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

const METHODS = new Set(["listModels", "generateImage", "generateVideo", "getJob"]);

export const mediaShellPlugin: PageAppShellPlugin = {
  name: "media",
  consent: "standing",
  modes: ["full", "embed"],
  label: m(msg("Media generation")),
  purpose: m(msg("Lets this app page generate images and videos, using your account credits.")),
  rateLimit: { burst: 4, perMinute: 15 },
  call: (ctx, method, args) => {
    if (!METHODS.has(method)) {
      throw new PageAppCapabilityError("invalid_argument", `media has no "${method}".`);
    }
    return ctx.serverCall(method, args);
  },
};
