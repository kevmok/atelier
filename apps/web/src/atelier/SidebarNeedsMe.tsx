import { useFixtureRoute } from "./useFixtureRoute";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages, msg, plural, part } from "gt-react";
import { useStore } from "zustand";

import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatRelativeTime } from "../timestampFormat";
import type { AttentionStatus, NeedsYouEntry } from "./needsYou.logic";
import { useLiveQueueStore } from "./queue/liveQueue";
import { visibleCards } from "./queue/store";
import { SIDEBAR_ROW_CLASS } from "./sidebar/SidebarNav";
import { spaceForThread } from "./sidebar/sidebar.logic";
import { useLiveSpacesStore } from "./spaces/store";
import { useNeedsYouEntries } from "./state";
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

/** Two lines: what it is, then where it comes from and how long it has waited. */
function TwoLineRow({
  tone,
  title,
  meta,
  onOpen,
}: {
  tone: "attention" | "error";
  title: string;
  meta: string;
  onOpen: () => void;
}) {
  return (
    <li className="list-none">
      <button type="button" onClick={onOpen} className={cn(SIDEBAR_ROW_CLASS, "gap-2 px-2 py-1.5")}>
        <span className="flex h-5 w-4 shrink-0 items-center justify-center self-start">
          <StatusDot tone={tone} className="size-1.5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{title}</span>
          {meta ? (
            <span className="truncate text-xs text-sidebar-muted-foreground">{meta}</span>
          ) : null}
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
  return (
    <TwoLineRow
      tone={entry.status === "failed" ? "error" : "attention"}
      title={entry.thread.title}
      meta={[spaceName, stateWords[entry.status], age].filter(Boolean).join(" · ")}
      onOpen={onOpen}
    />
  );
}

/** Threads waiting on the user, under the nav. Rows open the thread; decisions open Home. */
export function SidebarNeedsMe() {
  return useFixtureRoute() ? null : <LiveSidebarNeedsMe />;
}

function LiveSidebarNeedsMe() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const entries = useNeedsYouEntries();
  const stateWords = useStateWords();
  const spaces = useStore(useLiveSpacesStore(), (state) => state.spaces);
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_KEY, true, Schema.Boolean);
  const queueStore = useLiveQueueStore();
  const decisions = visibleCards(
    useStore(queueStore, (state) => state.cards),
    useStore(queueStore, (state) => state.hidden),
  ).length;
  if (entries.length === 0 && decisions === 0) return null;
  const hidden = entries.length - SHOWN_ROWS;
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const openHome = () => {
    close();
    void navigate({ to: "/home" });
  };
  return (
    <section aria-label={gt`Needs me`} className="mx-0.5 mb-3 flex flex-col">
      <CollapsibleSectionHeader
        expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        accessory={<span className="font-normal tabular-nums">{entries.length + decisions}</span>}
      >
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
          {decisions > 0 ? (
            <TwoLineRow
              tone="attention"
              title={gt`${plural(
                { count: decisions },
                {
                  one: part`${{ count: decisions }} decision on Home`,
                  other: part`${{ count: decisions }} decisions on Home`,
                },
              )}`}
              meta={gt({
                context: "sidebar row that opens Home's decision cards",
              })`Cards from the queue`}
              onOpen={openHome}
            />
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}
