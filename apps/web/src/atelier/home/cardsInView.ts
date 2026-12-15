// Which of Home's cards sit in the top band of the scroll box (the index highlights the first) and
// which are on screen at all. One store per Home, fed by observeIntersection on each card's slot.

import { useState, useSyncExternalStore } from "react";

import { observeIntersection } from "../../lib/observeIntersection";
import { TOP_INSET_PX } from "./homeKeys";

/** The top 40% of the view, less the inset where a card that has scrolled past still peeks out. */
const BAND_MARGIN = `-${TOP_INSET_PX}px 0px -60% 0px`;

export interface CardsInView {
  readonly band: ReadonlySet<string>;
  readonly onScreen: ReadonlySet<string>;
}

function createCardsInView() {
  let state: CardsInView = { band: new Set(), onScreen: new Set() };
  const listeners = new Set<() => void>();
  let pending = false;
  const notify = () => {
    // One IntersectionObserver batch reports many cards; render once for all of them.
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      for (const listener of listeners) listener();
    });
  };
  const toggle = (field: keyof CardsInView, key: string, on: boolean) => {
    if (state[field].has(key) === on) return;
    const next = new Set(state[field]);
    if (on) next.add(key);
    else next.delete(key);
    state = { ...state, [field]: next };
    notify();
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => state,
    /** Ref for a card's slot, keyed by its `data-home-card`. */
    slotRef(node: HTMLElement | null) {
      const key = node?.dataset.homeCard;
      if (!node || key === undefined) return;
      const root = node.closest("[data-home-scroll]");
      const stopBand = observeIntersection(
        node,
        (entry) => toggle("band", key, entry.isIntersecting),
        { root, rootMargin: BAND_MARGIN },
      );
      const stopScreen = observeIntersection(
        node,
        (entry) => toggle("onScreen", key, entry.isIntersecting),
        { root },
      );
      return () => {
        stopBand();
        stopScreen();
        toggle("band", key, false);
        toggle("onScreen", key, false);
      };
    },
  };
}

export function useCardsInView() {
  const [store] = useState(createCardsInView);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { ...state, slotRef: store.slotRef };
}
