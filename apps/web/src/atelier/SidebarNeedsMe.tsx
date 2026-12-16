import { useFixtureRoute } from "./useFixtureRoute";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages, msg } from "gt-react";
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
import { useLiveSpacesStore } from "./spaces/store";
import { StatusDot } from "./ui";

const EXPANDED_KEY = "atelier:sidebar-needs-me-expanded";
const SHOWN_ROWS = 6;

/** "needs your ok", "asked a question": the second line's state, after the Space. */
function useStateWords(): Record<AttentionStatus, string> {
  const gt = useGT();
  return {
    approval: gt({ context: "thread state in the sidebar, after the Space name" })`needs your ok`,
    input: gt({ context: "thread state in the sidebar, after the Space name" })`asked a question`,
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
  const meta = [spaceName, stateWords[entry.status], age].filter(Boolean).join(" · ");
  return (
    <li className="list-none">
      <button type="button" onClick={onOpen} className={cn(SIDEBAR_ROW_CLASS, "gap-2 px-2 py-1.5")}>
        <span className="flex h-5 w-4 shrink-0 items-center justify-center self-start">
          <StatusDot
            tone={entry.status === "failed" ? "error" : "attention"}
            className="size-1.5"
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{entry.thread.title}</span>
          <span className="truncate text-xs text-sidebar-muted-foreground">{meta}</span>
        </span>
      </button>
    </li>
  );
}

export function LiveSidebarNav({ threadCount }: { threadCount: number }) {
  const spaces = useStore(useLiveSpacesStore(), (state) => state.spaces);
  const queueStore = useLiveQueueStore();
  const { sweep } = useLiveSweep();
  const { plan } = useDayPlan(false);
  const threads = useQuietThreadShells();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const cards = visibleCards(
    useStore(queueStore, (state) => state.cards),
    useStore(queueStore, (state) => state.hidden),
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

export function SidebarNeedsMe({ entries }: { entries: readonly NeedsYouEntry[] }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const stateWords = useStateWords();
  const spaces = useStore(useLiveSpacesStore(), (state) => state.spaces);
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_KEY, true, Schema.Boolean);
  if (useFixtureRoute() || entries.length === 0) return null;
  const hidden = entries.length - SHOWN_ROWS;
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const openHome = () => {
    close();
    window.dispatchEvent(new Event(SHOW_NEEDS));
    void navigate({ to: "/home" });
  };
  return (
    <section aria-label={gt`Needs me`} className="mx-0.5 mb-3 flex flex-col">
      <CollapsibleSectionHeader expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        <T>Needs me</T>
      </CollapsibleSectionHeader>
      {expanded ? (
        <ul className="flex flex-col gap-px">
          {entries.slice(0, SHOWN_ROWS).map((entry) => (
            <NeedsMeRow
              key={entry.key}
              entry={entry}
              spaceName={spaceForThread(spaces, entry.thread)?.name ?? null}
              stateWords={stateWords}
              onOpen={() => {
                close();
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(entry.ref),
                });
              }}
            />
          ))}
          {hidden > 0 ? (
            <li className="list-none">
              <button
                type="button"
                onClick={openHome}
                className={cn(
                  SIDEBAR_ROW_CLASS,
                  "h-7 ps-8 pe-2 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground",
                )}
              >
                {gt`${{ count: hidden }} more on Home`}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}
