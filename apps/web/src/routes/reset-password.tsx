import { createFileRoute } from "@tanstack/react-router";

import { MossCloudResetPasswordPage } from "~/components/auth/MossCloudAuthPages";
import { parseMossCloudAuthRouteSearch } from "~/components/auth/mossCloudAuth.logic";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export const Route = createFileRoute("/reset-password")({
  validateSearch: parseMossCloudAuthRouteSearch,
  component: ResetPasswordRoute,
  head: () => ({ meta: [{ title: m(msg("Choose a new password · Moss")) }] }),
});

function ResetPasswordRoute() {
  const search = Route.useSearch();
  return <MossCloudResetPasswordPage code={search.code} />;
}
