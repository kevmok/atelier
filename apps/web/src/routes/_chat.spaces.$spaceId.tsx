import { profile } from "../atelier/profile";
import { createFileRoute } from "@tanstack/react-router";

import { SPACE_TABS, SpaceOverviewPage, type SpaceTab } from "../atelier/spaces/SpaceOverviewPage";

const LINKED_TABS: ReadonlySet<unknown> = new Set(SPACE_TABS.filter((tab) => tab !== "overview"));

export const Route = createFileRoute("/_chat/spaces/$spaceId")({
  // `?fixtures=1` shows sample Spaces whose actions go nowhere; `tab` opens Chats, PRs, Files or
  // Meetings, so each tab has its own link.
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    readonly fixtures?: true;
    readonly file?: string;
    readonly tab?: Exclude<SpaceTab, "overview">;
  } => ({
    ...(search.fixtures === 1 || search.fixtures === true || search.fixtures === "1"
      ? { fixtures: true as const }
      : {}),
    ...(search.tab === "files" && typeof search.file === "string" ? { file: search.file } : {}),
    ...(LINKED_TABS.has(search.tab) ? { tab: search.tab as Exclude<SpaceTab, "overview"> } : {}),
  }),
  component: function SpaceRoute() {
    const { spaceId } = Route.useParams();
    const { fixtures, tab } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <SpaceOverviewPage
        spaceId={spaceId}
        fixtures={profile.demo || fixtures === true}
        tab={tab ?? "overview"}
        onTabChange={(next) =>
          void navigate({
            search: (previous) => ({
              ...(previous.fixtures ? { fixtures: true as const } : {}),
              ...(next === "overview" ? {} : { tab: next }),
            }),
            replace: true,
          })
        }
      />
    );
  },
});
