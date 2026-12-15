import { createStore, type StoreApi } from "zustand";

import { applyQueueCard, sortQueueCards } from "./feed.logic";
import type { QueueCard } from "./model";

/** `offline` until the first successful connect, and again whenever the connection drops. */
export type QueueConnection = "connecting" | "online" | "offline";

export interface QueueState {
  readonly connection: QueueConnection;
  /** Open cards in server rank order. */
  readonly cards: ReadonlyArray<QueueCard>;
  /** Cards removed on screen while their write is in flight. */
  readonly hidden: Readonly<Record<string, true>>;
}

export type QueueStore = StoreApi<QueueState>;

export function createQueueStore(cards: ReadonlyArray<QueueCard> = []): QueueStore {
  return createStore<QueueState>()(() => ({
    connection: "connecting",
    cards: sortQueueCards(cards),
    hidden: {},
  }));
}

export function applyCard(store: QueueStore, card: QueueCard) {
  store.setState((state) => ({ cards: applyQueueCard(state.cards, card) }));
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
