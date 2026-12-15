import { profile } from "../atelier/profile";
import { createFileRoute } from "@tanstack/react-router";

import { HomePage } from "../atelier/HomePage";

export const Route = createFileRoute("/_chat/home")({
  // `#/home?fixtures=1` shows sample cards whose actions go nowhere.
  validateSearch: (
    search: Record<string, unknown>,
  ): { readonly fixtures?: true; readonly card?: string } => ({
    ...(search.fixtures === 1 || search.fixtures === true || search.fixtures === "1"
      ? { fixtures: true as const }
      : {}),
    ...(typeof search.card === "string" ? { card: search.card } : {}),
  }),
  component: function HomeRoute() {
    const { fixtures, card } = Route.useSearch();
    return <HomePage target={card} fixtures={profile.demo || fixtures === true} />;
  },
});
