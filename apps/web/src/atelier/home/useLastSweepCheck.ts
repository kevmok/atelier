// When the queue sweep last finished a check, for Home's "Last checked 12m ago". Read from the
// queue's `GET /sweep-runs` on mount, on each reconnect and on each `sweep.logged` event.

import { profile, storageKeyFor } from "../profile";
import * as Schema from "effect/Schema";
import { useEffect } from "react";
import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { useStore } from "zustand";

import { isElectron } from "~/env";
import { request } from "../queue/api";
import { onLiveSweepLogged, useLiveQueueStore } from "../queue/liveQueue";
import { lastSweepCheck } from "./home.logic";

const enabled = !profile.demo && profile.workflows.length > 0;
const key = storageKeyFor("atelier:last-successful-sweep:v1");

export function useLastSweepCheck(): string | null {
  const queueStore = useLiveQueueStore();
  const online = useStore(queueStore, (state) => state.connection === "online");
  const [at] = useLocalStorage(key, "", Schema.String);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the queue server's sweep log while Home is open, again on reconnect and on each logged sweep
  useEffect(() => {
    // Like the card feed: only the desktop app's origin is let in.
    if (!enabled || !isElectron || !online) return;
    let current = true;
    const load = () => {
      request("/sweep-runs?limit=10")
        .then((body) => {
          const latest = lastSweepCheck(body);
          if (current && latest) writeLocalStorageValue(key, latest, "", Schema.String);
        })
        // Keep the last confirmed time across reconnects and app restarts.
        .catch(() => undefined);
    };
    load();
    const stop = onLiveSweepLogged(load);
    return () => {
      current = false;
      stop();
    };
  }, [online]);
  return enabled && Number.isFinite(Date.parse(at)) ? at : null;
}
