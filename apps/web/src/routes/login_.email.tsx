import { createFileRoute } from "@tanstack/react-router";

import { MossCloudLoginPage } from "~/components/auth/MossCloudAuthPages";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export const Route = createFileRoute("/login_/email")({
  component: MossCloudLoginPage,
  head: () => ({ meta: [{ title: m(msg("Google sign in · Moss")) }] }),
});
