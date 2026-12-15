import { T, useGT, plural, part } from "gt-react";
import { LayoutGridIcon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { useStore } from "zustand";

import { isElectron } from "~/env";
import { SidebarInset } from "../../components/ui/sidebar";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useLiveQueueStore } from "../queue/liveQueue";
import { visibleCards } from "../queue/store";
import { Glyph, PageTitle, PillButton, Section, StatusDot } from "../ui";
import type { Space, SpaceSection } from "./model";
import { NewSpaceDialog } from "./SpaceDialogs";
import {
  openCardCount,
  spaceCounts,
  spaceMembers,
  spaceSections,
  type SpaceCounts,
} from "./spaces.logic";
import {
  sharedFixtureSpaces,
  useFixtureSpacesWorld,
  useLiveSpacesWorld,
  type FixtureSpaces,
  type SpacesWorld,
} from "./world";

function SpaceIndexRow({
  space,
  counts,
  onOpen,
}: {
  space: Space;
  counts: SpaceCounts;
  onOpen: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const parts = [
    counts.needYou > 0
      ? gt`${plural(
          { count: counts.needYou },
          {
            one: part`${{ count: counts.needYou }} needs you`,
            other: part`${{ count: counts.needYou }} need you`,
          },
        )}`
      : null,
    counts.running > 0 ? gt`${{ count: counts.running }} running` : null,
  ].filter((value) => value !== null);
  return (
    <li
      data-space={space.id}
      className="relative -mx-3 list-none after:pointer-events-none after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-border/60 last:after:hidden"
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={space.name}
        aria-describedby={`${id}-catchup ${id}-meta`}
        className="flex w-full min-w-0 cursor-pointer items-center gap-4 rounded-xl px-3 py-3 text-left outline-none transition-colors duration-150 ease-out hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Glyph
          emoji={space.emoji}
          icon={<LayoutGridIcon className="size-4 text-muted-foreground" />}
          className="size-10 rounded-xl bg-accent/60 text-xl"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="min-w-0 truncate text-title font-medium text-foreground">
            {space.name}
          </span>
          <span id={`${id}-catchup`} className="min-w-0 truncate text-body text-muted-foreground">
            {space.catchup ?? <T>No catch-up yet.</T>}
          </span>
        </span>
        <span
          id={`${id}-meta`}
          className="flex shrink-0 items-center gap-2 text-meta text-muted-foreground tabular-nums"
        >
          {counts.needYou > 0 ? (
            <StatusDot tone="attention" />
          ) : counts.running > 0 ? (
            <StatusDot tone="running" />
          ) : null}
          {parts.length > 0 ? parts.join(" · ") : gt({ context: "a Space's state" })`Quiet`}
        </span>
      </button>
    </li>
  );
}

function SectionTitle({ section }: { section: SpaceSection }) {
  const gt = useGT();
  return section === "personal"
    ? gt({ context: "a Space's section" })`Personal`
    : gt({ context: "a Space's section" })`Work`;
}

/** Every Space under Work and Personal, with its catch-up and who needs the user. */
function SpacesIndexView({
  world,
  openCards,
}: {
  world: SpacesWorld;
  openCards: (space: Space) => number;
}) {
  const gt = useGT();
  const [creating, setCreating] = useState(false);
  const groups = spaceSections(world.spaces);
  return (
    <SidebarInset
      {...workspaceAreaProps("atelier-spaces", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron}>
          {world.fixtures ? (
            <span className="text-xs text-warning-foreground">
              <T>Sample data. Nothing is sent.</T>
            </span>
          ) : null}
        </WorkspacePageHeader>
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-6 pt-8 pb-16">
            <PageTitle
              title={<T>Spaces</T>}
              actions={
                world.status === "ready" ? (
                  <PillButton
                    icon={<PlusIcon aria-hidden className="size-4" />}
                    onClick={() => setCreating(true)}
                  >
                    <T>New Space</T>
                  </PillButton>
                ) : null
              }
            />
            {world.spaces.length === 0 ? (
              <div
                className="flex flex-col items-start gap-3 text-body text-muted-foreground"
                role="status"
              >
                {world.status === "loading" ? (
                  <T>Loading Spaces…</T>
                ) : world.status === "offline" ? (
                  <T>The queue server isn't reachable, so Spaces can't load.</T>
                ) : (
                  <>
                    <p>
                      <T>
                        No Spaces yet. A Space groups the threads for one piece of work under a lead
                        thread.
                      </T>
                    </p>
                    <PillButton
                      variant="primary"
                      icon={<PlusIcon aria-hidden className="size-4" />}
                      onClick={() => setCreating(true)}
                    >
                      <T>New Space</T>
                    </PillButton>
                  </>
                )}
              </div>
            ) : (
              groups.map((group) => (
                <div
                  key={group.section}
                  role="region"
                  aria-label={
                    group.section === "personal"
                      ? gt({ context: "a Space's section" })`Personal`
                      : gt({ context: "a Space's section" })`Work`
                  }
                >
                  <Section
                    title={<SectionTitle section={group.section} />}
                    count={group.spaces.length}
                  >
                    <ul className="flex flex-col">
                      {group.spaces.map((space) => (
                        <SpaceIndexRow
                          key={space.id}
                          space={space}
                          counts={spaceCounts(
                            spaceMembers(space, world.threads).members,
                            openCards(space),
                            world.now,
                          )}
                          onOpen={() => world.openSpace(space.id)}
                        />
                      ))}
                    </ul>
                  </Section>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
      {creating ? <NewSpaceDialog world={world} open onOpenChange={setCreating} /> : null}
    </SidebarInset>
  );
}

function LiveSpacesIndex() {
  const world = useLiveSpacesWorld();
  const queueStore = useLiveQueueStore();
  const online = useStore(queueStore, (state) => state.connection === "online");
  const cards = visibleCards(
    useStore(queueStore, (state) => state.cards),
    useStore(queueStore, (state) => state.hidden),
  );
  return (
    <SpacesIndexView
      world={world}
      openCards={(space) => openCardCount(space, online ? cards : null)}
    />
  );
}

/** The index over sample Spaces. Tests pass their own `fixture`; the app shares one. */
export function FixtureSpacesIndex({ fixture }: { fixture?: FixtureSpaces }) {
  const [shared] = useState(() => fixture ?? sharedFixtureSpaces(Date.now()));
  const world = useFixtureSpacesWorld(shared);
  return <SpacesIndexView world={world} openCards={(space) => openCardCount(space, null)} />;
}

export function SpacesIndexPage({ fixtures = false }: { fixtures?: boolean }) {
  return fixtures ? <FixtureSpacesIndex /> : <LiveSpacesIndex />;
}
