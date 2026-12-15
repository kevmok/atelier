import { useRouterState } from "@tanstack/react-router";
import { profile } from "./profile";

/** A demo build stays in sample mode even outside an Atelier route, including quick capture. */
export function useFixtureRoute(): boolean {
  return useRouterState({
    select: (state) => {
      const value = (state.location.search as Record<string, unknown>).fixtures;
      return profile.demo || value === true || value === 1 || value === "1";
    },
  });
}
