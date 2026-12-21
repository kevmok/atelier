import { useStore } from "zustand";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useQuietThreadShells } from "../../state/entities";
import { useLiveQueueStore } from "../queue/liveQueue";
import { visibleCards } from "../queue/store";
import { useLiveSpacesStore } from "../spaces/store";
import { useNeedsYouEntries } from "../state";
import { withoutCoveredAsks } from "../turns/coveredCards.logic";
import { useDayPlan } from "./DayPlan";
import { queueItem } from "./home.logic";
import { useMeetingVisibility } from "./MeetingPrep";
import { buildDay } from "./plan.logic";
import type { Sweep } from "./sweep.logic";

/** Today as Home sees it, for what stays on while Home is closed: its count and its reminders. */
export function useLiveDay(brief: Sweep) {
  const spaces = useStore(useLiveSpacesStore(), (state) => state.spaces);
  const queueStore = useLiveQueueStore();
  const { plan } = useDayPlan(false);
  const [hiddenMeetings] = useMeetingVisibility(false);
  const threads = useQuietThreadShells();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const items = withoutCoveredAsks(
    visibleCards(
      useStore(queueStore, (state) => state.cards),
      useStore(queueStore, (state) => state.hidden),
    ),
    threads,
    new Set<string>(useNeedsYouEntries().map((entry) => entry.thread.id)),
  ).map((card) => queueItem(card, spaces));
  return { items, now, day: buildDay(items, plan, threads, now, brief, hiddenMeetings) };
}
