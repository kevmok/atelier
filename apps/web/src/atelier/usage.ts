// What the user opens and clicks, kept in the queue on this computer so Atelier can be improved
// from facts. Names and card ids only: the queue refuses anything with a space in it.

import { useEffect } from "react";

import { isElectron } from "~/env";
import { profile } from "./profile";
import { QueueRequestError, request } from "./queue/api";
import * as Schema from "effect/Schema";

interface UsageEvent {
  readonly at: string;
  readonly name: string;
  readonly card_id?: string;
  readonly detail?: string;
  readonly ms?: number;
}

const FLUSH_MS = 10_000;
/** What the queue takes at once. Older events go first when it stays unreachable. */
const MAX_WAITING = 200;

const isQueueRequestError = Schema.is(QueueRequestError);
let waiting: UsageEvent[] = [];
let timer: number | null = null;

export function track(
  name: string,
  { card, detail, ms }: { card?: string; detail?: string; ms?: number } = {},
) {
  if (profile.demo || !isElectron) return;
  waiting = [
    ...waiting.slice(1 - MAX_WAITING),
    {
      at: new Date().toISOString(),
      name,
      ...(card === undefined ? {} : { card_id: card }),
      ...(detail === undefined ? {} : { detail }),
      ...(ms === undefined ? {} : { ms }),
    },
  ];
  timer ??= window.setTimeout(flush, FLUSH_MS);
}

function flush() {
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
  if (waiting.length === 0) return;
  const events = waiting;
  waiting = [];
  request("/usage", { method: "POST", body: { events }, keepalive: true }).catch(
    (cause: unknown) => {
      // Refused, or an older queue without this route: these would fail again.
      if (isQueueRequestError(cause) && cause.reachable) return;
      waiting = [...events, ...waiting].slice(-MAX_WAITING);
    },
  );
}

if (typeof window !== "undefined") window.addEventListener("pagehide", flush);

/** Logs how long a page was on screen, each time it is left or the window is hidden. */
export function useTimeOnPage(name: string, live: boolean) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures from mount to unmount, and pauses while the window is hidden
  useEffect(() => {
    if (!live) return;
    let since: number | null = null;
    const start = () => {
      since ??= Date.now();
    };
    const stop = () => {
      if (since !== null) track(name, { ms: Date.now() - since });
      since = null;
    };
    const change = () => (document.visibilityState === "visible" ? start() : stop());
    change();
    document.addEventListener("visibilitychange", change);
    return () => {
      document.removeEventListener("visibilitychange", change);
      stop();
    };
  }, [name, live]);
}
