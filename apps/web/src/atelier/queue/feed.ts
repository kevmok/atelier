// Keeps a QueueStore in step with the queue server: SSE for changes, `GET /cards` for the full
// list on every (re)connect. Dependencies come in as functions so tests drive it without a
// network or real timers.

import type { QueueCard } from "./model";
import { mergeSnapshot, readQueueEvent } from "./feed.logic";
import { applyCard, type QueueConnection, type QueueStore } from "./store";

/** The part of EventSource the feed uses. */
export interface QueueEventSource {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: MessageEvent) => void): void;
  close(): void;
}

export interface QueueFeedDeps {
  readonly store: QueueStore;
  readonly loadCards: () => Promise<{
    readonly cards: ReadonlyArray<QueueCard>;
    readonly generatedAt: string;
  }>;
  readonly openEvents: () => QueueEventSource;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
}

export interface QueueFeed {
  readonly start: () => void;
  readonly stop: () => void;
}

/** Waits between reconnects; the last one repeats. */
export const RECONNECT_BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;
/** Three missed 15 s heartbeats: the connection is dead even if the socket never said so. */
export const STALE_AFTER_MS = 45_000;

const NAMED_EVENTS = ["card.upserted", "card.updated", "space.updated", "heartbeat"] as const;

export function createQueueFeed(deps: QueueFeedDeps): QueueFeed {
  const { store } = deps;
  let running = false;
  let source: QueueEventSource | null = null;
  // Bumped on every connect and drop, so callbacks from an old connection do nothing.
  let generation = 0;
  let failures = 0;
  let retryTimer: unknown = null;
  let staleTimer: unknown = null;
  let loadingGeneration: number | null = null;
  let loadAgain = false;
  let arrivedDuringLoad: QueueCard[] = [];

  const setConnection = (connection: QueueConnection) => {
    if (store.getState().connection !== connection) store.setState({ connection });
  };

  const clearTimers = () => {
    if (retryTimer !== null) deps.clearTimer(retryTimer);
    if (staleTimer !== null) deps.clearTimer(staleTimer);
    retryTimer = null;
    staleTimer = null;
  };

  const closeSource = () => {
    generation += 1;
    if (source !== null) {
      source.onmessage = null;
      source.onerror = null;
      source.close();
      source = null;
    }
  };

  function drop() {
    if (!running) return;
    closeSource();
    clearTimers();
    setConnection("offline");
    const delay = RECONNECT_BACKOFF_MS[Math.min(failures, RECONNECT_BACKOFF_MS.length - 1)]!;
    failures += 1;
    retryTimer = deps.setTimer(connect, delay);
  }

  function armStaleTimer() {
    if (staleTimer !== null) deps.clearTimer(staleTimer);
    staleTimer = deps.setTimer(drop, STALE_AFTER_MS);
  }

  async function load() {
    if (loadingGeneration === generation) {
      loadAgain = true;
      return;
    }
    // A load left over from a dropped connection is ignored when it lands; this one replaces it.
    const current = generation;
    loadingGeneration = current;
    arrivedDuringLoad = [];
    loadAgain = false;
    let loaded = false;
    try {
      const list = await deps.loadCards();
      if (current === generation && running) {
        store.setState({
          cards: mergeSnapshot(list.cards, list.generatedAt, arrivedDuringLoad),
          connection: "online",
        });
        failures = 0;
        loaded = true;
      }
    } catch {
      // Reachable SSE but no list is as useless as no connection; retry the whole thing.
      if (current === generation) drop();
    } finally {
      if (loadingGeneration === current) {
        loadingGeneration = null;
        arrivedDuringLoad = [];
        const again = loadAgain && loaded;
        loadAgain = false;
        if (again) void load();
      }
    }
  }

  function onEvent(name: string, data: unknown) {
    armStaleTimer();
    const event = readQueueEvent(name, typeof data === "string" ? data : "");
    if (event.type === "ready" || event.type === "refetch") {
      void load();
    } else if (event.type === "card") {
      if (loadingGeneration === generation) arrivedDuringLoad.push(event.card);
      applyCard(store, event.card);
    }
  }

  function connect() {
    retryTimer = null;
    if (!running) return;
    closeSource();
    const current = generation;
    const next = deps.openEvents();
    source = next;
    const listen = (name: string) => (event: MessageEvent) => {
      if (current === generation) onEvent(name, event.data);
    };
    next.onmessage = listen("message");
    for (const name of NAMED_EVENTS) next.addEventListener(name, listen(name));
    next.onerror = () => {
      if (current === generation) drop();
    };
    armStaleTimer();
  }

  return {
    start: () => {
      if (running) return;
      running = true;
      failures = 0;
      connect();
    },
    stop: () => {
      running = false;
      closeSource();
      clearTimers();
    },
  };
}
