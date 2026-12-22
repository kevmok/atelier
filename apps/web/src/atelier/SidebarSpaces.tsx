import { useFixtureRoute } from "./useFixtureRoute";
import { useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, plural, part } from "gt-react";
import { MessageCircleIcon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { useStore } from "zustand";

import { Button } from "../components/ui/button";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { useLiveQueueStore } from "./queue/liveQueue";
import { visibleCards } from "./queue/store";
import { SIDEBAR_ROW_CLASS } from "./sidebar/SidebarNav";
import { groupSpacesBySection, spaceInitial } from "./sidebar/sidebar.logic";
import type { Space } from "./spaces/model";
import { currentProjects } from "./spaces/projects.logic";
import { NewSpaceDialog } from "./spaces/SpaceDialogs";
import {
  openCardCount,
  spaceActivity,
  spaceMembers,
  type SpaceActivity,
} from "./spaces/spaces.logic";
import {
  sharedFixtureSpaces,
  useFixtureSpacesWorld,
  useLiveSpacesWorld,
  type FixtureSpaces,
  type SpacesWorld,
} from "./spaces/world";
import { StatusDot } from "./ui";

const EXPANDED_KEY = "atelier:sidebar-spaces-expanded";

/** The Space's emoji, or the first letter of its name in a small tile. */
function SpaceMark({ space }: { space: Space }) {
  if (space.emoji) {
    return (
      <span aria-hidden className="flex size-5 shrink-0 items-center justify-center text-base">
        {space.emoji}
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center rounded-md bg-sidebar-foreground/8 text-2xs font-semibold text-sidebar-muted-foreground"
    >
      {spaceInitial(space.name)}
    </span>
  );
}

/**
 * What the row's dot says. A Space needs the user when a member thread asks or a decision is open;
 * running shows blue; idle shows nothing. The words stay in the DOM for screen readers.
 */
function SpaceState({
  id,
  activity,
  openCards,
}: {
  id: string;
  activity: SpaceActivity;
  openCards: number;
}) {
  const gt = useGT();
  const needsYou = activity === "attention" || openCards > 0;
  const words = [
    activity === "attention"
      ? gt({ context: "a project's state" })`Needs you`
      : activity === "running"
        ? gt({ context: "a project's state" })`Running`
        : gt({ context: "a project's state" })`Idle`,
    openCards > 0
      ? gt`${plural(
          { count: openCards },
          {
            one: part`${{ count: openCards }} open decision`,
            other: part`${{ count: openCards }} open decisions`,
          },
        )}`
      : null,
  ];
  return (
    <span id={id} data-activity={activity} className="flex size-4 items-center justify-center">
      {needsYou ? (
        <StatusDot tone="attention" className="size-1.5" />
      ) : activity === "running" ? (
        <StatusDot tone="running" className="size-1.5 motion-safe:animate-status-pulse" />
      ) : null}
      {words.map((word) =>
        word ? (
          <span key={word} className="sr-only">
            {word}
          </span>
        ) : null,
      )}
    </span>
  );
}

function SpaceRow({
  space,
  activity,
  openCards,
  current,
  onOpenLead,
  onOpenOverview,
}: {
  space: Space;
  activity: SpaceActivity;
  openCards: number;
  current: boolean;
  onOpenLead: (() => void) | null;
  onOpenOverview: () => void;
}) {
  const gt = useGT();
  const stateId = useId();

  return (
    <li
      data-space={space.id}
      className={cn(
        "group/space flex min-h-8 list-none items-center rounded-lg hover:bg-sidebar-row-hover",
        current && "bg-frame-selected hover:bg-frame-selected",
      )}
    >
      <button
        type="button"
        onClick={onOpenOverview}
        aria-current={current ? "page" : undefined}
        // The state sits beside the name; this carries it to the name's button.
        aria-describedby={stateId}
        className={cn(
          SIDEBAR_ROW_CLASS,
          "h-8 pointer-coarse:h-11 flex-1 gap-1.5 ps-1.5 pe-1 hover:bg-transparent",
        )}
      >
        <SpaceMark space={space} />
        <span className="min-w-0 truncate">{space.name}</span>
      </button>
      <SpaceState id={stateId} activity={activity} openCards={openCards} />
      {onOpenLead ? (
        <button
          type="button"
          onClick={onOpenLead}
          aria-label={gt`Open the ${{ name: space.name }} lead chat`}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:size-11"
        >
          <MessageCircleIcon aria-hidden className="size-4" />
        </button>
      ) : null}
    </li>
  );
}

/** The sidebar's Spaces under Work and Personal: the name opens the overview, the bubble opens chat. */
function SidebarSpacesView({
  world,
  openCards,
  currentSpaceId,
}: {
  world: SpacesWorld;
  openCards: (space: Space) => number;
  currentSpaceId: string | null;
}) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [expanded, setExpanded] = useLocalStorage(
    world.fixtures ? EXPANDED_KEY + ":sample" : EXPANDED_KEY,
    true,
    Schema.Boolean,
  );
  const [creating, setCreating] = useState(false);
  const current = currentProjects(world.spaces);
  // Without the queue there's nothing to list or create, so the section stays out of the way.
  if (world.status !== "ready" && world.spaces.length === 0) return null;
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const sectionLabels = {
    work: gt({ context: "sidebar group of work projects" })`Work`,
    personal: gt({ context: "sidebar group of personal projects" })`Personal`,
  };
  return (
    <section aria-label={gt`Projects`} className="mx-0.5 mb-3 flex flex-col">
      <div className="flex items-center gap-0.5">
        <div className="min-w-0 flex-1">
          <CollapsibleSectionHeader
            expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            accessory={
              current.length > 0 ? (
                <span className="font-normal tabular-nums">{current.length}</span>
              ) : undefined
            }
          >
            <T>Projects</T>
          </CollapsibleSectionHeader>
        </div>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`New project`}
          onClick={() => setCreating(true)}
        >
          <PlusIcon />
        </Button>
      </div>
      {expanded ? (
        current.length === 0 ? (
          <p className="px-2 py-1 text-xs text-sidebar-muted-foreground">
            <T>No projects yet.</T>
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            {groupSpacesBySection(current).map((group) => (
              <div key={group.section} role="group" aria-label={sectionLabels[group.section]}>
                <p aria-hidden className="px-2 pt-1.5 pb-1 text-xs text-sidebar-muted-foreground">
                  {sectionLabels[group.section]}
                </p>
                <ul className="flex flex-col gap-px">
                  {group.spaces.map((space) => {
                    const members = spaceMembers(space, world.threads);
                    return (
                      <SpaceRow
                        key={space.id}
                        space={space}
                        activity={spaceActivity(members.members, world.now)}
                        openCards={openCards(space)}
                        current={space.id === currentSpaceId}
                        onOpenLead={
                          members.lead
                            ? () => {
                                close();
                                if (members.lead) world.openThread(members.lead);
                              }
                            : null
                        }
                        onOpenOverview={() => {
                          close();
                          world.openSpace(space.id);
                        }}
                      />
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )
      ) : null}
      {creating ? <NewSpaceDialog world={world} open onOpenChange={setCreating} /> : null}
    </section>
  );
}

function useCurrentSpaceId(): string | null {
  return useRouterState({
    select: (state) => {
      const match = /^\/spaces\/([^/]+)/.exec(state.location.pathname);
      return match ? decodeURIComponent(match[1]!) : null;
    },
  });
}

function LiveSidebarSpaces() {
  const world = useLiveSpacesWorld();
  const queueStore = useLiveQueueStore();
  const online = useStore(queueStore, (state) => state.connection === "online");
  const cards = visibleCards(
    useStore(queueStore, (state) => state.cards),
    useStore(queueStore, (state) => state.hidden),
  );
  return (
    <SidebarSpacesView
      world={world}
      openCards={(space) => openCardCount(space, online ? cards : null)}
      currentSpaceId={useCurrentSpaceId()}
    />
  );
}

/** Sample Spaces for `?fixtures=1`; tests pass their own `fixture`. */
export function FixtureSidebarSpaces({ fixture }: { fixture?: FixtureSpaces }) {
  const [shared] = useState(() => fixture ?? sharedFixtureSpaces(Date.now()));
  const world = useFixtureSpacesWorld(shared);
  return (
    <SidebarSpacesView
      world={world}
      openCards={(space) => openCardCount(space, null)}
      currentSpaceId={useCurrentSpaceId()}
    />
  );
}

/** Mounted under Needs me. `?fixtures=1` swaps in sample Spaces. */
export function SidebarSpaces() {
  return useFixtureRoute() ? <FixtureSidebarSpaces /> : <LiveSidebarSpaces />;
}
