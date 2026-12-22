import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import { useStore } from "zustand";

import { isElectron } from "~/env";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { useAllEnvironmentShellsBootstrapped, useProjects } from "../state/entities";
import { useDesk, type DeskState } from "./desk/desk";
import {
  createFixtureActions,
  fixtureProjectName,
  fixtureRequests,
  fixtureThreadShells,
} from "./fixtures";
import { DeskAskBox } from "./home/AskBox";
import { ClosedForYou } from "./home/ClosedForYou";
import { spaceForThread } from "./home/cardMeta.logic";
import { CardSpacesProvider } from "./home/cardParts";
import { activeSpaceRows, cardAnchorId, queueItem as queueRow } from "./home/home.logic";
import { HomeView, type HomeCardItem } from "./home/HomeView";
import { ThreadTriageProvider } from "./home/threadTriage";
import { emptySweep, type GuideItem, type Meeting } from "./home/sweep.logic";
import type { useSweep } from "./home/useSweep";
import { useLiveSweep } from "./home/LiveSweep";
import { LiveNeedsYouCard, ShellNeedsYouCard } from "./LiveNeedsYouCard";
import { selectLiveCardKeys, selectNeedsYou, type NeedsYouEntry } from "./needsYou.logic";
import { CrumbState, NeedsYouCard, StatusIcon } from "./NeedsYouCard";
import { queueApi } from "./queue/api";
import {
  createMemoryTransport,
  fixtureClosedCards,
  fixtureQueueCards,
  fixtureQueueEnv,
  QUEUE_FIXTURE_IDS,
} from "./queue/fixtures";
import { retryLiveQueue, useLiveQueueStore } from "./queue/liveQueue";
import type { QueueCard } from "./queue/model";
import { sourceChipLinks } from "./queue/links.logic";
import {
  QueueCardView,
  QueueKindIcon,
  SourceLinks,
  type QueueCardActions,
  type QueueCardEnv,
} from "./queue/QueueCard";
import { useQueueCardActions } from "./queue/QueueCardList";
import { createQueueStore, visibleCards } from "./queue/store";
import { useLiveQueueEnv } from "./queue/useLiveQueueEnv";
import type { Space } from "./spaces/model";
import {
  sharedFixtureSpaces,
  useFixtureSpacesWorld,
  useLiveSpacesWorld,
  type SpacesWorld,
} from "./spaces/world";
import { useNeedsYouEntries } from "./state";
import { LiveAgentStrip } from "./turns/AgentStrip";
import { withoutCoveredAsks } from "./turns/coveredCards.logic";
import { track, useTimeOnPage } from "./usage";

const NO_DELEGATED_THREADS: ReadonlySet<string> = new Set();

/** A thread card on Home: its agent waits on the user, so it groups first. */
function threadItem(
  entry: NeedsYouEntry,
  spaces: ReadonlyArray<Space>,
  card: ReactNode,
): HomeCardItem {
  return {
    key: entry.key,
    anchorId: cardAnchorId(entry.key),
    title: entry.thread.title,
    kind: "thread",
    deadline: null,
    space: spaceForThread(entry.thread, spaces),
    icon: <StatusIcon status={entry.status} />,
    card,
    ask: entry.ask?.text,
    state: <CrumbState status={entry.status} />,
    since: entry.since,
  };
}

/** A queue card on Home, grouped by its deadline. */
function queueItem(
  card: QueueCard,
  spaces: ReadonlyArray<Space>,
  env: QueueCardEnv,
  actions: QueueCardActions,
): HomeCardItem {
  const links = sourceChipLinks(card.source_links);
  return {
    ...queueRow(card, spaces),
    icon: <QueueKindIcon kind={card.kind} />,
    card: (
      <QueueCardView card={card} env={env} actions={actions} anchorId={cardAnchorId(card.id)} />
    ),
    links: links.length ? <SourceLinks links={links} env={env} className="" /> : undefined,
    triage: {
      due: (date) => actions.due(card, date),
      drop: () => actions.dismiss(card, "not_relevant", null),
    },
  };
}

function HomeAskBox({ world, desk }: { world: SpacesWorld; desk: DeskState }) {
  return <DeskAskBox desk={desk} canSend={world.canOperate} onSend={world.sendToLead} />;
}

function LiveDeskAskBox({ world }: { world: SpacesWorld }) {
  return <HomeAskBox world={world} desk={useDesk()} />;
}

function LiveHome({ target }: { target?: string | undefined }) {
  const world = useLiveSpacesWorld();
  const entries = useNeedsYouEntries();
  const projects = useProjects();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const projectNames = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const liveKeys = selectLiveCardKeys(entries);
  const queueStore = useLiveQueueStore();
  const connection = useStore(queueStore, (state) => state.connection);
  const queueCards = withoutCoveredAsks(
    visibleCards(
      useStore(queueStore, (state) => state.cards),
      useStore(queueStore, (state) => state.hidden),
    ),
    world.threads,
    new Set(entries.map((entry) => entry.thread.id)),
  );
  const { env, sendToThread } = useLiveQueueEnv();
  const queueActions = useQueueCardActions(queueStore, queueApi, sendToThread, env.slack);
  const { lastChecked, sweep } = useLiveSweep();
  useTimeOnPage("home.close", true);
  return (
    <ThreadTriageProvider>
      <CardSpacesProvider spaces={world.spaces}>
        <HomeView
          items={[
            ...entries.map((entry) => {
              const projectName =
                projectNames.get(`${entry.ref.environmentId}:${entry.thread.projectId}`) ?? null;
              const anchorId = cardAnchorId(entry.key);
              return threadItem(
                entry,
                world.spaces,
                liveKeys.has(entry.key) ? (
                  <LiveNeedsYouCard entry={entry} projectName={projectName} anchorId={anchorId} />
                ) : (
                  <ShellNeedsYouCard entry={entry} projectName={projectName} anchorId={anchorId} />
                ),
              );
            }),
            ...queueCards.map((card) => queueItem(card, world.spaces, env, queueActions)),
          ]}
          world={world}
          target={target}
          connection={connection}
          retry={retryLiveQueue}
          loading={!bootstrapped || connection === "connecting"}
          lastChecked={lastChecked}
          sweep={sweep}
          activeSpaces={activeSpaceRows(world.spaces, world.threads, world.now)}
          onOpenSpace={world.openSpace}
          onOpenAllSpaces={world.openSpaces}
          agents={<LiveAgentStrip />}
          closed={
            <ClosedForYou
              store={queueStore}
              transport={queueApi}
              env={env}
              onReopen={queueActions.reopen}
              onLook={() => track("closed.open")}
            />
          }
          askBox={<LiveDeskAskBox world={world} />}
        />
      </CardSpacesProvider>
    </ThreadTriageProvider>
  );
}

/** Stable occurrences across a quick return to Home, with one call already in progress. */
function useSampleSweep(nowMs: number): ReturnType<typeof useSweep> {
  const gt = useGT();
  const halfHour = 30 * 60_000;
  const anchor = Math.floor(nowMs / halfHour) * halfHour;
  const at = (minutes: number) => new Date(anchor + minutes * 60_000).toISOString();
  const workshop = "https://calendar.google.com/calendar/event?eid=sample-workshop";
  const meetings: Meeting[] = [
    {
      title: gt`Beacon launch review`,
      start: at(-5),
      end: at(45),
      prep: gt`Three customers still need launch dates. Leave with an owner and a next step for each.`,
      talkingPoints: [
        gt`Which customers are ready to choose a date today?`,
        gt`What is blocking the others, and who can clear it?`,
        gt`Who will update the launch checklist after this call?`,
      ],
      cardIds: [QUEUE_FIXTURE_IDS.agent, QUEUE_FIXTURE_IDS.overdue],
      sampleNotes: gt`Ask Sam to confirm the last three dates before Friday.`,
    },
    {
      title: gt`Design workshop planning`,
      start: at(60),
      end: at(90),
      url: workshop,
      prep: gt`Agree on a facilitator and an agenda before replying to Maya.`,
      choice: { go: true, why: gt`You own the agenda, and Sam needs a yes before Friday.` },
      background: [
        {
          text: gt`Last time you promised Maya a facilitator by the 17th.`,
          url: "https://example.com/notes/workshop",
        },
        {
          text: gt`Sam is free that day and has led two of these.`,
          url: "https://example.com/chat/sam",
        },
      ],
      talkingPoints: [
        gt`Can Sam lead the workshop and leave ten minutes for questions?`,
        gt`Which exercise will help us decide what to prototype next?`,
      ],
      cardIds: [QUEUE_FIXTURE_IDS.draft],
      sampleNotes: gt`Bring two sketches. Send Maya the agenda once Sam confirms.`,
    },
    {
      title: gt`Roadmap office hours`,
      start: at(60),
      end: at(90),
      choice: { go: false, why: gt`Nothing on the list is yours. Read the notes after.` },
    },
  ];
  const guide: GuideItem[] = [
    {
      id: "workshop-reply",
      card: QUEUE_FIXTURE_IDS.draft,
      say: gt`Reply to Maya first. She asked twice and the draft is ready.`,
      how: gt`Check the date with Sam, then send the draft as it is.`,
      minutes: 5,
    },
    {
      id: "workshop-prep",
      meeting: workshop,
      say: gt`Get ready for the workshop call.`,
      how: gt`Pick one exercise to suggest.`,
      minutes: 10,
    },
    {
      id: "launch-checklist",
      card: QUEUE_FIXTURE_IDS.overdue,
      say: gt`Update the launch checklist today.`,
      how: gt`Add the three dates Sam confirmed.`,
      minutes: 15,
    },
  ];
  return {
    brief: {
      ...emptySweep,
      at: new Date(nowMs - 12 * 60_000).toISOString(),
      guide,
      meetings,
      minutes: {
        [QUEUE_FIXTURE_IDS.ask]: 5,
        [QUEUE_FIXTURE_IDS.agent]: 120,
        [QUEUE_FIXTURE_IDS.meeting]: 15,
      },
    },
    unavailable: false,
    publish: undefined,
  };
}

/** Sample cards whose actions go nowhere, for checking the design without agents. */
function FixtureHome() {
  const gt = useGT();
  const [nowMs] = useState(() => Date.now());
  const world = useFixtureSpacesWorld(sharedFixtureSpaces(nowMs));
  const sweep = useSampleSweep(nowMs);
  const entries = selectNeedsYou(fixtureThreadShells(nowMs), {
    now: new Date(nowMs).toISOString(),
    delegatedUnderParent: NO_DELEGATED_THREADS,
  });
  const actions = createFixtureActions(() => {});
  const [queue] = useState(() => {
    const cards = fixtureQueueCards(nowMs);
    const closed = fixtureClosedCards(nowMs);
    return {
      store: createQueueStore(cards),
      transport: createMemoryTransport(cards, undefined, closed),
    };
  });
  const queueCards = visibleCards(
    useStore(queue.store, (state) => state.cards),
    useStore(queue.store, (state) => state.hidden),
  );
  const threadTitles = new Map(
    fixtureThreadShells(nowMs, { includeQuiet: true }).map((thread) => [
      thread.id as string,
      thread.title,
    ]),
  );
  const { env, sendToThread } = fixtureQueueEnv(threadTitles);
  const queueActions = useQueueCardActions(queue.store, queue.transport, sendToThread);
  // Desk stands in as a sample thread: the box works, and sends only report the call.
  const [desk] = useState<DeskState>(() => {
    const shell: EnvironmentThreadShell = { ...world.threads[0]!, title: gt`Desk` };
    return { status: "ready", shell, ref: null, start: async () => null };
  });
  return (
    <CardSpacesProvider spaces={world.spaces}>
      <HomeView
        items={[
          ...entries.map((entry) => {
            const requests = fixtureRequests(entry.key);
            return threadItem(
              entry,
              world.spaces,
              <NeedsYouCard
                sample
                entry={entry}
                projectName={fixtureProjectName(entry.thread.projectId)}
                live={requests !== null}
                requests={requests}
                actions={actions}
                anchorId={cardAnchorId(entry.key)}
              />,
            );
          }),
          ...queueCards.map((card) => queueItem(card, world.spaces, env, queueActions)),
        ]}
        world={world}
        loading={false}
        sweep={sweep}
        lastChecked={sweep.brief.at}
        note={
          <span className="text-warning-foreground">
            <T>Sample data. Nothing is sent.</T>
          </span>
        }
        activeSpaces={activeSpaceRows(world.spaces, world.threads, world.now)}
        onOpenSpace={world.openSpace}
        onOpenAllSpaces={world.openSpaces}
        closed={
          <ClosedForYou
            store={queue.store}
            transport={queue.transport}
            env={env}
            onReopen={queueActions.reopen}
          />
        }
        askBox={<HomeAskBox world={world} desk={desk} />}
      />
    </CardSpacesProvider>
  );
}

export function HomePage({
  fixtures = false,
  target,
}: {
  fixtures?: boolean;
  target?: string | undefined;
}) {
  return (
    <SidebarInset
      {...workspaceAreaProps("atelier-home", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron}>
          <span className="sr-only">
            <T>Home</T>
          </span>
        </WorkspacePageHeader>
        {fixtures ? <FixtureHome /> : <LiveHome target={target} />}
      </div>
    </SidebarInset>
  );
}
