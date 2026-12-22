import { threadKey } from "@t3tools/client-runtime/state/entities";
import { T, useGT, plural, part } from "gt-react";
import { PencilIcon, PlusIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useStore } from "zustand";

import { isElectron } from "~/env";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useProjects } from "../../state/entities";
import { createFixtureActions, fixtureProjectName, fixtureRequests } from "../fixtures";
import { LiveNeedsYouCard, ShellNeedsYouCard } from "../LiveNeedsYouCard";
import { selectLiveCardKeys, selectNeedsYou } from "../needsYou.logic";
import { NeedsYouCard } from "../NeedsYouCard";
import { queueApi } from "../queue/api";
import { createMemoryTransport, fixtureQueueEnv } from "../queue/fixtures";
import { useLiveQueueStore } from "../queue/liveQueue";
import { QueueCardList, QueueStatusNote, useQueueCardActions } from "../queue/QueueCardList";
import { createQueueStore, visibleCards } from "../queue/store";
import { useLiveQueueEnv } from "../queue/useLiveQueueEnv";
import { PullRequestGlyph } from "../../components/pullRequest/pullRequestIcons";
import { useNeedsYouEntries } from "../state";
import { PageTitle, PillTabs, Section, StatusDot, TagPill } from "../ui";
import { fixtureSpaceCards } from "./fixtures";
import { useSpaceMeetingCount } from "./meetings/SpaceMeetings";
import type { Space } from "./model";
import { ProjectTags } from "./ProjectParts";
import { ProjectComposer } from "./ProjectComposer";
import type { ComposerHandle } from "./SpaceComposer";
import { AddThreadsDialog, EditSpaceDialog } from "./SpaceDialogs";
import { SpaceFilesTab } from "./SpaceFilesTab";
import { SpaceMeetingsTab } from "./SpaceMeetingsTab";
import {
  SpaceChatList,
  SpaceOverview,
  SpacePullRequestList,
  ThreadGroupsOffNote,
} from "./SpaceOverview";
import {
  openCardCount,
  pullRequestTotal,
  spaceActivity,
  spaceChats,
  spaceCounts,
  spaceMembers,
  spacePullRequests,
  spaceQueueCards,
  type SpaceMembers,
} from "./spaces.logic";
import {
  sharedFixtureSpaces,
  useFixtureSpacesWorld,
  useLiveSpacesWorld,
  type FixtureSpaces,
  type SpacesWorld,
} from "./world";
import { CardSpacesProvider } from "../home/cardParts";

export const SPACE_TABS = ["overview", "chats", "prs", "files", "meetings"] as const;
export type SpaceTab = (typeof SPACE_TABS)[number];

const NO_DELEGATED_THREADS: ReadonlySet<string> = new Set();

/** "Waiting on you": Home's cards for this Space's threads and its queue cards. */
function DecisionsSection({
  count,
  note,
  children,
}: {
  count: number;
  note?: ReactNode;
  children: ReactNode;
}) {
  const gt = useGT();
  return (
    <div role="region" aria-label={gt`Waiting on you`}>
      <Section title={<T>Waiting on you</T>} count={count > 0 ? count : null} action={note}>
        {count > 0 ? (
          <div className="flex flex-col gap-3">{children}</div>
        ) : (
          <p className="py-1 text-body text-muted-foreground">
            <T>Nothing in this project needs you right now.</T>
          </p>
        )}
      </Section>
    </div>
  );
}

/** Home's live cards for the Space's threads, then its queue cards. */
function LiveSpaceDecisions({ space, members }: { space: Space; members: SpaceMembers }) {
  const gt = useGT();
  const memberKeys = new Set(
    members.members.map((thread) =>
      threadKey({ environmentId: thread.environmentId, threadId: thread.id }),
    ),
  );
  const entries = useNeedsYouEntries().filter((entry) => memberKeys.has(entry.key));
  const liveKeys = selectLiveCardKeys(entries);
  const projects = useProjects();
  const projectNames = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const queueStore = useLiveQueueStore();
  const connection = useStore(queueStore, (state) => state.connection);
  const cards = spaceQueueCards(
    visibleCards(
      useStore(queueStore, (state) => state.cards),
      useStore(queueStore, (state) => state.hidden),
    ),
    space.id,
  );
  const { env, sendToThread } = useLiveQueueEnv();
  const queueActions = useQueueCardActions(queueStore, queueApi, sendToThread, env.slack);
  return (
    <DecisionsSection
      count={entries.length + cards.length}
      note={<QueueStatusNote connection={connection} />}
    >
      {entries.map((entry) => {
        const projectName =
          projectNames.get(`${entry.ref.environmentId}:${entry.thread.projectId}`) ?? null;
        return liveKeys.has(entry.key) ? (
          <LiveNeedsYouCard key={entry.key} entry={entry} projectName={projectName} />
        ) : (
          <ShellNeedsYouCard key={entry.key} entry={entry} projectName={projectName} />
        );
      })}
      <QueueCardList cards={cards} env={env} actions={queueActions} heading={gt`From the queue`} />
    </DecisionsSection>
  );
}

/** Sample cards whose actions go nowhere. */
function FixtureSpaceDecisions({
  fixture,
  world,
  space,
  members,
}: {
  fixture: FixtureSpaces;
  world: SpacesWorld;
  space: Space;
  members: SpaceMembers;
}) {
  const gt = useGT();
  const entries = selectNeedsYou(members.members, {
    now: world.now,
    delegatedUnderParent: NO_DELEGATED_THREADS,
  });
  const actions = createFixtureActions(() => {});
  const [queue] = useState(() => {
    const cards = fixtureSpaceCards(fixture.nowMs);
    return { store: createQueueStore(cards), transport: createMemoryTransport(cards) };
  });
  const cards = spaceQueueCards(
    visibleCards(
      useStore(queue.store, (state) => state.cards),
      useStore(queue.store, (state) => state.hidden),
    ),
    space.id,
  );
  const { env, sendToThread } = fixtureQueueEnv(
    new Map(world.threads.map((thread) => [thread.id as string, thread.title])),
  );
  const queueActions = useQueueCardActions(queue.store, queue.transport, sendToThread);
  return (
    <DecisionsSection
      count={entries.length + cards.length}
      note={
        <span className="text-meta text-warning-foreground">
          <T>Sample data. Nothing is sent.</T>
        </span>
      }
    >
      {entries.map((entry) => {
        const requests = fixtureRequests(entry.key);
        return (
          <NeedsYouCard
            sample
            key={entry.key}
            entry={entry}
            projectName={fixtureProjectName(entry.thread.projectId)}
            live={requests !== null}
            requests={requests}
            actions={actions}
          />
        );
      })}
      <QueueCardList cards={cards} env={env} actions={queueActions} heading={gt`From the queue`} />
    </DecisionsSection>
  );
}

/** Overview, Chats, PRs, Files and Meetings as pill tabs; arrow keys move between them. */
interface SpaceTabBarProps {
  tab: SpaceTab;
  onTabChange: (tab: SpaceTab) => void;
  chatCount: number;
  pullRequestCount: number;
}

function LiveSpaceTabBar({ spaceId, ...props }: SpaceTabBarProps & { spaceId: string }) {
  const meetingCount = useSpaceMeetingCount(spaceId);
  return <SpaceTabBar {...props} meetingCount={meetingCount} />;
}

function SpaceTabBar({
  tab,
  onTabChange,
  chatCount,
  pullRequestCount,
  meetingCount = null,
}: SpaceTabBarProps & { meetingCount?: number | null }) {
  const gt = useGT();
  const tabs: ReadonlyArray<{ id: SpaceTab; label: string; count?: number | null }> = [
    { id: "overview", label: gt({ context: "a tab of a project" })`Overview` },
    { id: "chats", label: gt({ context: "a tab of a project" })`Chats`, count: chatCount },
    { id: "prs", label: gt({ context: "a tab of a project" })`PRs`, count: pullRequestCount },
    { id: "files", label: gt({ context: "a tab of a project" })`Files` },
    { id: "meetings", label: gt({ context: "a tab of a project" })`Meetings`, count: meetingCount },
  ];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = SPACE_TABS.indexOf(tab);
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % SPACE_TABS.length
        : event.key === "ArrowLeft"
          ? (index + SPACE_TABS.length - 1) % SPACE_TABS.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? SPACE_TABS.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    onTabChange(SPACE_TABS[next]!);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div onKeyDown={onKeyDown}>
      <PillTabs tabs={tabs} value={tab} onChange={onTabChange} label={gt`Project sections`} />
    </div>
  );
}

function SpaceScreen({
  world,
  spaceId,
  tab,
  onTabChange,
  openCards,
  renderDecisions,
}: {
  world: SpacesWorld;
  spaceId: string;
  tab: SpaceTab;
  onTabChange: (tab: SpaceTab) => void;
  /** The Space's open decisions, for "Needs you"; the live list when it has loaded. */
  openCards: (space: Space) => number;
  renderDecisions: (space: Space, members: SpaceMembers) => ReactNode;
}) {
  const gt = useGT();
  const [dialog, setDialog] = useState<"add" | "edit" | "step" | null>(null);
  const space = world.spaces.find((candidate) => candidate.id === spaceId) ?? null;
  const members = space === null ? null : spaceMembers(space, world.threads);
  return (
    <SidebarInset
      {...workspaceAreaProps("atelier-space", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron}>
          <WorkspaceBreadcrumb ariaLabel={gt`Project breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem>
              <button
                type="button"
                onClick={world.openSpaces}
                className="cursor-pointer rounded-sm outline-none transition-colors duration-150 ease-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <WorkspaceBreadcrumbText>
                  <T>Projects</T>
                </WorkspaceBreadcrumbText>
              </button>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
              <WorkspaceBreadcrumbText>{space?.name ?? spaceId}</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {world.fixtures ? (
            <span className="text-xs text-warning-foreground">
              <T>Demo</T>
            </span>
          ) : null}
          {space !== null ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                // The label is hidden on narrow windows, so the button names itself.
                aria-label={gt`Add threads`}
                onClick={() => setDialog("add")}
              >
                <PlusIcon aria-hidden />
                <span className="hidden sm:inline">
                  <T>Add threads</T>
                </span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={gt`Edit project`}
                onClick={() => setDialog("edit")}
              >
                <PencilIcon aria-hidden />
                <span className="hidden sm:inline">
                  <T>Edit project</T>
                </span>
              </Button>
            </>
          ) : null}
        </WorkspacePageHeader>
        {space === null || members === null ? (
          <div
            className="mx-auto w-full max-w-3xl px-6 py-10 text-body text-muted-foreground"
            role="status"
          >
            {world.status === "loading" ? (
              <T>Loading the project…</T>
            ) : world.status === "offline" ? (
              <T>The queue server isn't reachable, so this project can't load.</T>
            ) : (
              <T>There's no project with this id. It may have been deleted.</T>
            )}
          </div>
        ) : (
          <SpaceBody
            world={world}
            space={space}
            members={members}
            tab={tab}
            onTabChange={onTabChange}
            openCards={openCards(space)}
            decisions={
              tab === "overview" ? (
                // Cards look up their Space here for its emoji and the crumb's name.
                <CardSpacesProvider spaces={world.spaces}>
                  {renderDecisions(space, members)}
                </CardSpacesProvider>
              ) : null
            }
            onAddThreads={() => setDialog("add")}
            onEditStep={() => setDialog("step")}
          />
        )}
      </div>
      {space !== null && members !== null && dialog === "add" ? (
        <AddThreadsDialog
          // Picks belong to one Space, even if the route moves while the dialog is open.
          key={space.id}
          world={world}
          space={space}
          memberIds={new Set(members.members.map((thread) => thread.id as string))}
          open
          onOpenChange={(open) => setDialog(open ? "add" : null)}
        />
      ) : null}
      {space !== null && (dialog === "edit" || dialog === "step") ? (
        <EditSpaceDialog
          key={space.id}
          atStep={dialog === "step"}
          world={world}
          space={space}
          open
          onOpenChange={(open) => (open ? undefined : setDialog(null))}
        />
      ) : null}
    </SidebarInset>
  );
}

/** The title, tags and tabs, the open tab, and the composer stuck to the bottom. */
function SpaceBody({
  world,
  space,
  members,
  tab,
  onTabChange,
  openCards,
  decisions,
  onAddThreads,
  onEditStep,
}: {
  world: SpacesWorld;
  space: Space;
  members: SpaceMembers;
  tab: SpaceTab;
  onTabChange: (tab: SpaceTab) => void;
  openCards: number;
  decisions: ReactNode;
  onAddThreads: () => void;
  onEditStep: () => void;
}) {
  const gt = useGT();
  const composer = useRef<ComposerHandle>(null);
  const chats = spaceChats({
    members,
    threads: world.threads,
    formerLeadIds: world.formerLeads(space.id),
    now: world.now,
  });
  const pullRequests = spacePullRequests(members.members);
  const pullRequestCount = pullRequestTotal(pullRequests);
  const activity = spaceActivity(members.members, world.now);
  const counts = spaceCounts(members.members, openCards, world.now);
  const tabProps = { tab, onTabChange, chatCount: chats.length, pullRequestCount };
  const sectionLabel =
    space.section === "personal"
      ? gt({ context: "a project's section" })`Personal`
      : gt({ context: "a project's section" })`Work`;
  const tabLabel =
    tab === "overview"
      ? gt({ context: "a tab of a project" })`Overview`
      : tab === "chats"
        ? gt({ context: "a tab of a project" })`Chats`
        : tab === "prs"
          ? gt({ context: "a tab of a project" })`PRs`
          : tab === "files"
            ? gt({ context: "a tab of a project" })`Files`
            : gt({ context: "a tab of a project" })`Meetings`;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-6 pt-8 pb-10">
        <PageTitle emoji={space.emoji} title={space.name} />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <TagPill>{sectionLabel}</TagPill>
          <ProjectTags space={space} />
          {pullRequestCount > 0 ? (
            <TagPill icon={<PullRequestGlyph.pullRequest aria-hidden className="size-3.5" />}>
              {gt`${plural(
                { count: pullRequestCount },
                {
                  one: part`${{ count: pullRequestCount }} PR`,
                  other: part`${{ count: pullRequestCount }} PRs`,
                },
              )}`}
            </TagPill>
          ) : null}
          {counts.running > 0 ? (
            <TagPill icon={<StatusDot tone="running" className="size-1.5" />}>
              {gt`${{ count: counts.running }} running`}
            </TagPill>
          ) : null}
        </div>
        {space.goal === null ? null : (
          <p className="mt-3 max-w-prose text-body text-pretty text-muted-foreground">
            {space.goal}
          </p>
        )}
        <div className="mt-7">
          {world.fixtures ? (
            <SpaceTabBar {...tabProps} />
          ) : (
            <LiveSpaceTabBar {...tabProps} spaceId={space.id} />
          )}
        </div>
        <div role="tabpanel" aria-label={tabLabel} className="mt-7 flex flex-col">
          {tab === "overview" ? (
            <SpaceOverview
              world={world}
              space={space}
              members={members}
              chats={chats}
              pullRequests={pullRequests}
              activity={activity}
              needsYou={counts.needYou > 0}
              decisions={decisions}
              onAddThreads={onAddThreads}
              onEditStep={onEditStep}
              onWork={(text) => composer.current?.write(text)}
              onViewChats={() => onTabChange("chats")}
              onViewPullRequests={() => onTabChange("prs")}
            />
          ) : tab === "chats" ? (
            <div className="flex flex-col gap-6">
              {world.threadGroupsOff ? <ThreadGroupsOffNote /> : null}
              <SpaceChatList
                world={world}
                space={space}
                members={members}
                chats={chats}
                onAddThreads={onAddThreads}
              />
            </div>
          ) : tab === "prs" ? (
            <SpacePullRequestList world={world} groups={pullRequests} byChat />
          ) : world.fixtures ? (
            <p className="text-sm text-muted-foreground">
              <T>Atelier demo keeps your folders and meeting history private.</T>
            </p>
          ) : tab === "files" ? (
            <SpaceFilesTab folders={space.folders} />
          ) : (
            <SpaceMeetingsTab spaceId={space.id} />
          )}
        </div>
      </div>
      {/* Sticks to the bottom of the scroll area, over the end of the page, like Glasshouse. */}
      <div className="sticky bottom-0 z-10 bg-background">
        <div className="mx-auto w-full max-w-3xl px-6 pt-2 pb-6">
          <ProjectComposer
            // The route keeps this tree when only the Space changes, so a draft must not follow it.
            key={space.id}
            ref={composer}
            world={world}
            space={space}
            chats={chats}
          />
        </div>
      </div>
    </div>
  );
}

function LiveSpaceOverview(props: {
  spaceId: string;
  tab: SpaceTab;
  onTabChange: (tab: SpaceTab) => void;
}) {
  const world = useLiveSpacesWorld();
  const queueStore = useLiveQueueStore();
  const online = useStore(queueStore, (state) => state.connection === "online");
  const cards = visibleCards(
    useStore(queueStore, (state) => state.cards),
    useStore(queueStore, (state) => state.hidden),
  );
  return (
    <SpaceScreen
      {...props}
      world={world}
      openCards={(space) => openCardCount(space, online ? cards : null)}
      renderDecisions={(space, members) => <LiveSpaceDecisions space={space} members={members} />}
    />
  );
}

/** The overview over sample Spaces. Tests pass their own `fixture`; the app shares one. */
export function FixtureSpaceOverview(props: {
  spaceId: string;
  tab: SpaceTab;
  onTabChange: (tab: SpaceTab) => void;
  fixture?: FixtureSpaces;
}) {
  const [fixture] = useState(() => props.fixture ?? sharedFixtureSpaces(Date.now()));
  const world = useFixtureSpacesWorld(fixture);
  return (
    <SpaceScreen
      spaceId={props.spaceId}
      tab={props.tab}
      onTabChange={props.onTabChange}
      world={world}
      openCards={(space) => openCardCount(space, null)}
      renderDecisions={(space, members) => (
        <FixtureSpaceDecisions fixture={fixture} world={world} space={space} members={members} />
      )}
    />
  );
}

export function SpaceOverviewPage({
  spaceId,
  fixtures = false,
  tab,
  onTabChange,
}: {
  spaceId: string;
  fixtures?: boolean;
  tab: SpaceTab;
  onTabChange: (tab: SpaceTab) => void;
}) {
  return fixtures ? (
    <FixtureSpaceOverview spaceId={spaceId} tab={tab} onTabChange={onTabChange} />
  ) : (
    <LiveSpaceOverview spaceId={spaceId} tab={tab} onTabChange={onTabChange} />
  );
}
