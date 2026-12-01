import { createFileRoute } from "@tanstack/react-router";

import { MossEnterpriseKeyPage } from "~/components/auth/MossEnterpriseKeyPage";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export const Route = createFileRoute("/login_/api-key")({
  component: MossEnterpriseKeyPage,
  head: () => ({ meta: [{ title: m(msg("Enterprise key sign-in · Moss")) }] }),
});
