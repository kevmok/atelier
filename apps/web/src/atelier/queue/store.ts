import { createStore, type StoreApi } from "zustand";

import { applyClosedCard, applyQueueCard, sortQueueCards } from "./feed.logic";
import type { QueueCard } from "./model";

/** `offline` until the first successful connect, and again whenever the connection drops. */
export type QueueConnection = "connecting" | "online" | "offline";

export interface QueueState {
  readonly connection: QueueConnection;
  /** Open cards in server rank order. */
  readonly cards: ReadonlyArray<QueueCard>;
  /** Cards agents closed, newest first. Filled once a view asks for them (ClosedForYou). */
  readonly closed: ReadonlyArray<QueueCard>;
  /** Cards removed on screen while their write is in flight. */
  readonly hidden: Readonly<Record<string, true>>;
}

export type QueueStore = StoreApi<QueueState>;

export function createQueueStore(cards: ReadonlyArray<QueueCard> = []): QueueStore {
  return createStore<QueueState>()(() => ({
    connection: "connecting",
    cards: sortQueueCards(cards),
    closed: [],
    hidden: {},
  }));
}

export function applyCard(store: QueueStore, card: QueueCard) {
  store.setState((state) => ({
    cards: applyQueueCard(state.cards, card),
    closed: applyClosedCard(state.closed, card),
  }));
}

/** A fetched list, plus any card that closed while it loaded and minus any that reopened. */
export function setClosed(store: QueueStore, list: ReadonlyArray<QueueCard>) {
  store.setState((state) => {
    const open = new Set(state.cards.map((card) => card.id));
    const newest = list[0]?.updated_at ?? "";
    return {
      closed: [...list, ...state.closed.filter((card) => card.updated_at > newest)]
        .filter((card) => !open.has(card.id))
        .reduce(applyClosedCard, [] as ReadonlyArray<QueueCard>),
    };
  });
}

export function setHidden(store: QueueStore, id: string, hidden: boolean) {
  store.setState((state) => {
    if (hidden === (state.hidden[id] === true)) return state;
    const next = { ...state.hidden };
    if (hidden) next[id] = true;
    else delete next[id];
    return { hidden: next };
  });
}

export function visibleCards(
  cards: ReadonlyArray<QueueCard>,
  hidden: QueueState["hidden"],
): ReadonlyArray<QueueCard> {
  return cards.filter((card) => hidden[card.id] !== true);
}
