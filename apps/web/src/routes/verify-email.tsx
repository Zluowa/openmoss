import { createFileRoute } from "@tanstack/react-router";

import { MossCloudVerifyEmailPage } from "~/components/auth/MossCloudAuthPages";
import { parseMossCloudAuthRouteSearch } from "~/components/auth/mossCloudAuth.logic";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export const Route = createFileRoute("/verify-email")({
  validateSearch: parseMossCloudAuthRouteSearch,
  component: VerifyEmailRoute,
  head: () => ({ meta: [{ title: m(msg("Verify email · Moss")) }] }),
});

function VerifyEmailRoute() {
  const search = Route.useSearch();
  return <MossCloudVerifyEmailPage code={search.code} email={search.email} />;
}
