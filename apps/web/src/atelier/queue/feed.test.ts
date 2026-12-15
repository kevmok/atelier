import { describe, expect, it } from "vite-plus/test";

import { FIXTURE_NOW_MS } from "../fixtures";
import {
  createQueueFeed,
  RECONNECT_BACKOFF_MS,
  STALE_AFTER_MS,
  type QueueEventSource,
} from "./feed";
import { sortQueueCards } from "./feed.logic";
import { fixtureQueueCards, QUEUE_FIXTURE_IDS } from "./fixtures";
import type { QueueCard } from "./model";
import { createQueueStore } from "./store";

class FakeEventSource implements QueueEventSource {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private readonly listeners = new Map<string, Array<(event: MessageEvent) => void>>();

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
  }
  ready() {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ type: "ready" }) }));
  }
  emit(type: string, payload: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(payload) });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  fail() {
    this.onerror?.(new Event("error"));
  }
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (cause: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type CardList = { cards: ReadonlyArray<QueueCard>; generatedAt: string };

function harness() {
  const store = createQueueStore();
  const sources: FakeEventSource[] = [];
  const loads: Array<Deferred<CardList>> = [];
  const timers = new Map<number, { run: () => void; ms: number }>();
  let nextTimer = 1;
  const feed = createQueueFeed({
    store,
    loadCards: () => {
      const load = deferred<CardList>();
      loads.push(load);
      return load.promise;
    },
    openEvents: () => {
      const source = new FakeEventSource();
      sources.push(source);
      return source;
    },
    setTimer: (run, ms) => {
      const id = nextTimer++;
      timers.set(id, { run, ms });
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id as number);
    },
  });
  /** Runs the pending timer with this delay, as if that much time passed. */
  const fire = (ms: number) => {
    const entry = [...timers.entries()].find(([, timer]) => timer.ms === ms);
    if (!entry) throw new Error(`no ${ms} ms timer pending`);
    timers.delete(entry[0]);
    entry[1].run();
  };
  const pendingDelays = () =>
    [...timers.values()].map((timer) => timer.ms).toSorted((a, b) => a - b);
  const latest = () => sources.at(-1)!;
  return { store, feed, sources, loads, fire, pendingDelays, latest };
}

const cards = sortQueueCards(fixtureQueueCards(FIXTURE_NOW_MS));
const card = (id: string) => cards.find((entry) => entry.id === id)!;
/** Lets the feed's awaited load continue; a few microtask turns, no clock involved. */
async function settle() {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}
const ids = (list: ReadonlyArray<QueueCard>) => list.map((entry) => entry.id);

describe("createQueueFeed", () => {
  it("loads the list when the stream says ready, then applies card events", async () => {
    const h = harness();
    h.feed.start();
    expect(h.store.getState().connection).toBe("connecting");

    h.latest().ready();
    h.loads[0]!.resolve({ cards, generatedAt: "2026-12-10T18:00:00.000Z" });
    await settle();
    expect(h.store.getState().connection).toBe("online");
    expect(ids(h.store.getState().cards)).toEqual(ids(cards));

    const fresh = { ...card(QUEUE_FIXTURE_IDS.ask), id: "qc-new", score: 0.99 };
    h.latest().emit("card.upserted", { type: "card.upserted", result: "created", card: fresh });
    expect(h.store.getState().cards[0]?.id).toBe("qc-new");

    h.latest().emit("card.updated", {
      change: "resolved",
      card: { ...card(QUEUE_FIXTURE_IDS.draft), status: "resolved" },
    });
    expect(ids(h.store.getState().cards)).not.toContain(QUEUE_FIXTURE_IDS.draft);
    h.feed.stop();
  });

  it("keeps an event that arrives while the list is loading", async () => {
    const h = harness();
    h.feed.start();
    h.latest().ready();
    const closed = {
      ...card(QUEUE_FIXTURE_IDS.draft),
      status: "dismissed" as const,
      updated_at: "2026-12-10T18:00:01.000Z",
    };
    h.latest().emit("card.updated", { change: "dismissed", card: closed });
    h.loads[0]!.resolve({ cards, generatedAt: "2026-12-10T18:00:00.000Z" });
    await settle();
    expect(ids(h.store.getState().cards)).not.toContain(QUEUE_FIXTURE_IDS.draft);
    h.feed.stop();
  });

  it("goes offline on error, reconnects with growing backoff, and reloads on reconnect", async () => {
    const h = harness();
    h.feed.start();
    h.latest().fail();
    expect(h.store.getState().connection).toBe("offline");
    expect(h.sources[0]!.closed).toBe(true);
    expect(h.pendingDelays()).toEqual([RECONNECT_BACKOFF_MS[0]]);

    h.fire(RECONNECT_BACKOFF_MS[0]);
    h.latest().fail();
    expect(h.pendingDelays()).toEqual([RECONNECT_BACKOFF_MS[1]]);

    h.fire(RECONNECT_BACKOFF_MS[1]);
    expect(h.sources).toHaveLength(3);
    h.latest().ready();
    h.loads[0]!.resolve({ cards, generatedAt: "2026-12-10T18:00:00.000Z" });
    await settle();
    expect(h.store.getState().connection).toBe("online");
    expect(h.store.getState().cards).toHaveLength(cards.length);

    // A clean reconnect resets the backoff.
    h.latest().fail();
    expect(h.pendingDelays()).toEqual([RECONNECT_BACKOFF_MS[0]]);
    h.feed.stop();
  });

  it("treats a failed list load like a dropped connection", async () => {
    const h = harness();
    h.feed.start();
    h.latest().ready();
    h.loads[0]!.reject(new Error("HTTP 500"));
    await settle();
    expect(h.store.getState().connection).toBe("offline");
    expect(h.latest().closed).toBe(true);
    expect(h.pendingDelays()).toEqual([RECONNECT_BACKOFF_MS[0]]);
    h.feed.stop();
  });

  it("reconnects when heartbeats stop, and refetches when a Space changes", async () => {
    const h = harness();
    h.feed.start();
    h.latest().ready();
    h.loads[0]!.resolve({ cards, generatedAt: "2026-12-10T18:00:00.000Z" });
    await settle();

    h.latest().emit("space.updated", { change: "updated", space: { id: "atlas" } });
    expect(h.loads).toHaveLength(2);
    h.loads[1]!.resolve({ cards: cards.slice(0, 2), generatedAt: "2026-12-10T18:05:00.000Z" });
    await settle();
    expect(h.store.getState().cards).toHaveLength(2);

    h.fire(STALE_AFTER_MS);
    expect(h.store.getState().connection).toBe("offline");
    expect(h.sources[0]!.closed).toBe(true);
    h.feed.stop();
  });

  it("ignores a list that lands after the connection it belongs to dropped", async () => {
    const h = harness();
    h.feed.start();
    h.latest().ready();
    h.latest().fail();
    h.loads[0]!.resolve({ cards, generatedAt: "2026-12-10T18:00:00.000Z" });
    await settle();
    expect(h.store.getState().cards).toHaveLength(0);
    expect(h.store.getState().connection).toBe("offline");

    h.fire(RECONNECT_BACKOFF_MS[0]);
    h.latest().ready();
    expect(h.loads).toHaveLength(2);
    h.feed.stop();
  });

  it("stops cleanly: closes the stream and leaves no timers", () => {
    const h = harness();
    h.feed.start();
    h.feed.stop();
    expect(h.sources[0]!.closed).toBe(true);
    expect(h.pendingDelays()).toEqual([]);
  });
});
