import { useFixtureRoute } from "./useFixtureRoute";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages, msg } from "gt-react";
import type { ReactNode } from "react";
import { useStore } from "zustand";

import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useNowMinute } from "../hooks/useNowMinute";
import { useQuietThreadShells } from "../state/entities";
import { useDayPlan } from "./home/DayPlan";
import { queueItem, SHOW_NEEDS } from "./home/home.logic";
import { useLiveSweep } from "./home/LiveSweep";
import { buildDay } from "./home/plan.logic";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatRelativeTime } from "../timestampFormat";
import type { AttentionStatus, NeedsYouEntry } from "./needsYou.logic";
import { useLiveQueueStore } from "./queue/liveQueue";
import { visibleCards } from "./queue/store";
import { SidebarNav, SIDEBAR_ROW_CLASS } from "./sidebar/SidebarNav";
import { spaceForThread } from "./sidebar/sidebar.logic";
import type { Space } from "./spaces/model";
import { useLiveSpacesStore } from "./spaces/store";
import { useNeedsYouEntries, useTurnRows } from "./state";
import { withoutCoveredAsks } from "./turns/coveredCards.logic";
import { TurnMark, type Turn } from "./turns/TurnMark";
import type { TurnRow } from "./turns/turns.logic";
import { StatusDot } from "./ui";

const EXPANDED_KEY = "atelier:sidebar-needs-me-expanded";
const SHOWN_ROWS = 6;

/** "needs your ok", "asked a question": the second line's state, after the Space. */
function useStateWords(): Record<AttentionStatus, string> {
  const gt = useGT();
  return {
    approval: gt({ context: "thread state in the sidebar, after the Space name" })`needs your ok`,
    input: gt({ context: "thread state in the sidebar, after the Space name" })`asked a question`,
    asked: gt({ context: "thread state in the sidebar, after the Space name" })`asked a question`,
    request: gt({ context: "thread state in the sidebar, after the Space name" })`guest request`,
    failed: gt({ context: "thread state in the sidebar, after the Space name" })`failed`,
    limited: gt({ context: "thread state in the sidebar, after the Space name" })`hit a limit`,
  };
}

/** "3m": ticks on the shared minute clock. */
function useAge(since: string): string | null {
  const nowMinute = useNowMinute();
  const resolve = useMessages();
  const parts = formatRelativeTime(since, Date.parse(`${nowMinute}:00.000Z`), resolve);
  if (parts === null) return null;
  return parts.suffix === null ? resolve(msg({ context: "relative time" })`now`) : parts.value;
}

function TurnRowButton({
  turn,
  failed = false,
  title,
  meta,
  onOpen,
}: {
  turn: Turn;
  failed?: boolean;
  title: string;
  meta: string;
  onOpen: () => void;
}) {
  return (
    <li className="list-none">
      <button type="button" onClick={onOpen} className={cn(SIDEBAR_ROW_CLASS, "gap-2 px-2 py-1.5")}>
        <span className="flex h-5 w-4 shrink-0 items-center justify-center self-start">
          {failed ? <StatusDot tone="error" className="size-2" /> : <TurnMark turn={turn} />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{title}</span>
          <span className="truncate text-xs text-sidebar-muted-foreground">{meta}</span>
        </span>
      </button>
    </li>
  );
}

function NeedsMeRow({
  entry,
  spaceName,
  stateWords,
  onOpen,
}: {
  entry: NeedsYouEntry;
  spaceName: string | null;
  stateWords: Record<AttentionStatus, string>;
  onOpen: () => void;
}) {
  const age = useAge(entry.since);
  // The question itself says more than "asked a question", and the row has room for one of them.
  const meta =
    entry.ask?.text ?? [spaceName, stateWords[entry.status], age].filter(Boolean).join(" · ");
  return (
    <TurnRowButton
      turn="yours"
      failed={entry.status === "failed"}
      title={entry.thread.title}
      meta={meta}
      onOpen={onOpen}
    />
  );
}

function AgentRow({
  row,
  turn,
  spaceName,
  onOpen,
}: {
  row: TurnRow;
  turn: Turn;
  spaceName: string | null;
  onOpen: () => void;
}) {
  const age = useAge(row.since);
  return (
    <TurnRowButton
      turn={turn}
      title={row.thread.title}
      meta={[spaceName, age].filter(Boolean).join(" · ")}
      onOpen={onOpen}
    />
  );
}

/** "Your turn 4": folds on its own, and keeps its count while folded. */
function TurnSection({
  label,
  storageKey,
  count,
  children,
}: {
  label: string;
  storageKey: string;
  count: number;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useLocalStorage(storageKey, true, Schema.Boolean);
  if (count === 0) return null;
  return (
    <section aria-label={label} className="mx-0.5 mb-2 flex flex-col">
      <CollapsibleSectionHeader
        expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        accessory={<span className="tabular-nums">{count}</span>}
      >
        {label}
      </CollapsibleSectionHeader>
      {expanded ? <ul className="flex flex-col gap-px">{children}</ul> : null}
    </section>
  );
}

export function LiveSidebarNav({ threadCount }: { threadCount: number }) {
  const spaces = useStore(useLiveSpacesStore(), (state) => state.spaces);
  const queueStore = useLiveQueueStore();
  const { sweep } = useLiveSweep();
  const { plan } = useDayPlan(false);
  const threads = useQuietThreadShells();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const yourTurn = new Set<string>(useNeedsYouEntries().map((entry) => entry.thread.id));
  const cards = withoutCoveredAsks(
    visibleCards(
      useStore(queueStore, (state) => state.cards),
      useStore(queueStore, (state) => state.hidden),
    ),
    threads,
    yourTurn,
  );
  const decisions = buildDay(
    cards.map((card) => queueItem(card, spaces)),
    plan,
    threads,
    now,
    sweep.brief,
  ).needs.size;
  const sample = useFixtureRoute();
  return <SidebarNav needsCount={sample ? 0 : threadCount + decisions} />;
}

/** Every thread in play under one of three marks: your turn, working, finished. */
export function SidebarTurnsView({
  entries,
  working,
  finished,
  spaces,
  onOpenThread,
  onOpenHome,
}: {
  entries: readonly NeedsYouEntry[];
  working: readonly TurnRow[];
  finished: readonly TurnRow[];
  spaces: readonly Space[];
  onOpenThread: (ref: ScopedThreadRef) => void;
  onOpenHome: () => void;
}) {
  const gt = useGT();
  const stateWords = useStateWords();
  const hidden = entries.length - SHOWN_ROWS;
  const agentRows = (rows: readonly TurnRow[], turn: Turn) =>
    rows
      .slice(0, SHOWN_ROWS)
      .map((row) => (
        <AgentRow
          key={row.key}
          row={row}
          turn={turn}
          spaceName={spaceForThread(spaces, row.thread)?.name ?? null}
          onOpen={() => onOpenThread(row.ref)}
        />
      ));
  return (
    <>
      <TurnSection label={gt`Your turn`} storageKey={EXPANDED_KEY} count={entries.length}>
        {entries.slice(0, SHOWN_ROWS).map((entry) => (
          <NeedsMeRow
            key={entry.key}
            entry={entry}
            spaceName={spaceForThread(spaces, entry.thread)?.name ?? null}
            stateWords={stateWords}
            onOpen={() => onOpenThread(entry.ref)}
          />
        ))}
        {hidden > 0 ? (
          <li className="list-none">
            <button
              type="button"
              onClick={onOpenHome}
              className={cn(
                SIDEBAR_ROW_CLASS,
                "h-7 ps-8 pe-2 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground",
              )}
            >
              {gt`${{ count: hidden }} more on Home`}
            </button>
          </li>
        ) : null}
      </TurnSection>
      <TurnSection
        label={gt({ context: "sidebar section of running agents" })`Working`}
        storageKey="atelier:sidebar-working-expanded"
        count={working.length}
      >
        {agentRows(working, "working")}
      </TurnSection>
      <TurnSection
        label={gt({ context: "sidebar section of agents that are done" })`Finished`}
        storageKey="atelier:sidebar-finished-expanded"
        count={finished.length}
      >
        {agentRows(finished, "finished")}
      </TurnSection>
    </>
  );
}

export function SidebarNeedsMe({ entries }: { entries: readonly NeedsYouEntry[] }) {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const spaces = useStore(useLiveSpacesStore(), (state) => state.spaces);
  const { working, finished } = useTurnRows();
  if (useFixtureRoute()) return null;
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <SidebarTurnsView
      entries={entries}
      working={working}
      finished={finished}
      spaces={spaces}
      onOpenHome={() => {
        close();
        window.dispatchEvent(new Event(SHOW_NEEDS));
        void navigate({ to: "/home" });
      }}
      onOpenThread={(ref) => {
        close();
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
      }}
    />
  );
}
