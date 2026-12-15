import { profile } from "../profile";
import { useEffect } from "react";
import { createStore, type StoreApi } from "zustand";

import { isElectron } from "~/env";
import { onLiveSpaceUpdated, useLiveQueueStore } from "../queue/liveQueue";
import type { QueueStore } from "../queue/store";
import { spacesApi, type SpacesTransport } from "./api";
import { applySpace, sortSpaces, type Space } from "./model";

/** `loading` until the first list arrives; `offline` when the queue can't be reached. */
export type SpacesStatus = "loading" | "ready" | "offline";

export interface SpacesState {
  readonly status: SpacesStatus;
  readonly spaces: ReadonlyArray<Space>;
}

export type SpacesStore = StoreApi<SpacesState>;

export function createSpacesStore(
  spaces?: ReadonlyArray<Space>,
  status: SpacesStatus = spaces === undefined ? "loading" : "ready",
): SpacesStore {
  return createStore<SpacesState>()(() => ({ status, spaces: sortSpaces(spaces ?? []) }));
}

export function storeSpace(store: SpacesStore, space: Space) {
  store.setState((state) => ({ spaces: applySpace(state.spaces, space) }));
}

export function dropSpace(store: SpacesStore, id: string) {
  store.setState((state) => ({ spaces: state.spaces.filter((space) => space.id !== id) }));
}

/** Live Spaces, shared by the sidebar and the overview. */
const liveSpacesStore = createSpacesStore();

let holders = 0;
let stopListening: (() => void) | null = null;
let latestLoad = 0;

async function reload(transport: SpacesTransport) {
  const load = ++latestLoad;
  try {
    const spaces = await transport.list();
    if (load === latestLoad)
      liveSpacesStore.setState({ status: "ready", spaces: sortSpaces(spaces) });
  } catch {
    // The last list stays on screen; the queue's own status note says it is offline.
    if (load === latestLoad) liveSpacesStore.setState({ status: "offline" });
  }
}

function acquire(queueStore: QueueStore) {
  holders += 1;
  if (stopListening !== null) return;
  // Like the card feed, only the desktop app's origin is let in; elsewhere it never tries.
  if (profile.demo || !isElectron) {
    liveSpacesStore.setState({ status: "offline" });
    stopListening = () => {};
    return;
  }
  const stopSpaceEvents = onLiveSpaceUpdated(() => void reload(spacesApi));
  // A reconnect may have missed `space.updated` events, so it reloads like the card feed does.
  const stopConnection = queueStore.subscribe((state, previous) => {
    if (state.connection === "online" && previous.connection !== "online") void reload(spacesApi);
  });
  stopListening = () => {
    stopSpaceEvents();
    stopConnection();
  };
  void reload(spacesApi);
}

function release() {
  holders -= 1;
  if (holders > 0 || stopListening === null) return;
  stopListening();
  stopListening = null;
}

/** The live Spaces store, loaded while any view uses it and reloaded on `space.updated`. */
export function useLiveSpacesStore(): SpacesStore {
  const queueStore = useLiveQueueStore();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the queue's shared SSE connection for Space changes while a view shows Spaces
  useEffect(() => {
    acquire(queueStore);
    return release;
  }, [queueStore]);
  return liveSpacesStore;
}
