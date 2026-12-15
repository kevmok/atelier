import { profile } from "../atelier/profile";
import { createFileRoute } from "@tanstack/react-router";

import { SpacesIndexPage } from "../atelier/spaces/SpacesIndexPage";

export const Route = createFileRoute("/_chat/spaces/")({
  // `?fixtures=1` lists the sample Spaces.
  validateSearch: (search: Record<string, unknown>): { readonly fixtures?: true } =>
    search.fixtures === 1 || search.fixtures === true || search.fixtures === "1"
      ? { fixtures: true }
      : {},
  component: function SpacesRoute() {
    const { fixtures } = Route.useSearch();
    return <SpacesIndexPage fixtures={profile.demo || fixtures === true} />;
  },
});
