import { profile } from "../profile";
import { useEffect } from "react";

import { isElectron } from "~/env";
import { fetchOpenCards, queueEventsUrl } from "./api";
import { createQueueFeed, type QueueFeed } from "./feed";
import { createQueueStore } from "./store";

/** Live queue, shared by Home and the sidebar. */
const liveQueueStore = createQueueStore();

let feed: QueueFeed | null = null;
let holders = 0;

const spaceListeners = new Set<() => void>();
const sweepListeners = new Set<() => void>();
const briefingListeners = new Set<() => void>();
const changeListeners = new Set<() => void>();

/** Runs `listener` on each `space.updated` event of the shared connection. Spaces reload on it. */
export function onLiveSpaceUpdated(listener: () => void): () => void {
  spaceListeners.add(listener);
  return () => spaceListeners.delete(listener);
}

/** Runs `listener` on each `sweep.logged` event. Home re-reads when the sweep last checked. */
export function onLiveSweepLogged(listener: () => void): () => void {
  sweepListeners.add(listener);
  return () => sweepListeners.delete(listener);
}

/** The event carries no user data. Home fetches a fresh snapshot from the local queue. */
export function onLiveBriefingUpdated(listener: () => void): () => void {
  briefingListeners.add(listener);
  return () => briefingListeners.delete(listener);
}

/** Runs `listener` when a card was changed for the user or a change was undone. */
export function onLiveCardChanges(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function acquire() {
  holders += 1;
  if (feed !== null) return;
  // The queue answers only the desktop app's origin (t3code://app); a browser tab or a test page
  // would be refused, so it never tries.
  if (profile.demo || !isElectron) {
    liveQueueStore.setState({ connection: "offline" });
    return;
  }
  feed = createQueueFeed({
    store: liveQueueStore,
    loadCards: fetchOpenCards,
    openEvents: () => {
      const source = new EventSource(queueEventsUrl);
      source.addEventListener("space.updated", () => {
        // Copy first: a listener that re-subscribes during delivery would otherwise loop forever.
        for (const listener of Array.from(spaceListeners)) listener();
      });
      source.addEventListener("sweep.logged", () => {
        for (const listener of Array.from(sweepListeners)) listener();
      });
      source.addEventListener("briefing.updated", () => {
        for (const listener of Array.from(briefingListeners)) listener();
      });
      source.addEventListener("changes.updated", () => {
        for (const listener of Array.from(changeListeners)) listener();
      });
      return source;
    },
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
  });
  feed.start();
}

function release() {
  holders -= 1;
  if (holders > 0 || feed === null) return;
  feed.stop();
  feed = null;
}

/** The live queue store, with one SSE connection held open while any view uses it. */
export function useLiveQueueStore() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the queue server's SSE connection open while a view shows its cards
  useEffect(() => {
    acquire();
    return release;
  }, []);
  return liveQueueStore;
}

export function retryLiveQueue() {
  feed?.stop();
  feed?.start();
}
