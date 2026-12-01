import { createFileRoute } from "@tanstack/react-router";

import { ProfilePage } from "~/components/profile/ProfilePage";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export const Route = createFileRoute("/profile")({
  component: ProfilePage,
  head: () => ({ meta: [{ title: m(msg("Profile · Moss")) }] }),
});
