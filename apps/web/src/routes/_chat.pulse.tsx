import { profile } from "../atelier/profile";
import { createFileRoute } from "@tanstack/react-router";

import { PulsePage } from "../atelier/pulse/PulsePage";
import { parsePulseFilter, type PulseSectionId } from "../atelier/pulse/pulse.logic";

export const Route = createFileRoute("/_chat/pulse")({
  // `#/pulse?fixtures=1` shows sample status whose Run now buttons start nothing; `view` picks
  // one section's tab ("services", "sweep", "tasks", "usage", "queue"), and no `view` shows all.
  validateSearch: (
    search: Record<string, unknown>,
  ): { readonly fixtures?: true; readonly view?: PulseSectionId } => {
    const view = parsePulseFilter(search.view);
    return {
      ...(search.fixtures === 1 || search.fixtures === true || search.fixtures === "1"
        ? { fixtures: true as const }
        : {}),
      ...(view === "all" ? {} : { view }),
    };
  },
  component: function PulseRoute() {
    const { fixtures, view } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <PulsePage
        fixtures={profile.demo || fixtures === true}
        filter={view ?? "all"}
        onFilterChange={(next) =>
          void navigate({
            search: (previous) => ({
              ...(previous.fixtures ? { fixtures: true as const } : {}),
              ...(next === "all" ? {} : { view: next }),
            }),
            replace: true,
          })
        }
      />
    );
  },
});
