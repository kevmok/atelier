import { useEffect, useState } from "react";

import { createPulsePoller, INITIAL_PULSE_VIEW, type PulseLoader, type PulseView } from "./poller";

/**
 * The latest `/pulse` result for as long as the calling view is mounted. `queueMarker` is any value
 * that changes when the queue's live feed delivers an event (the open cards list works).
 */
export function usePulse(
  load: PulseLoader,
  queueMarker: unknown,
): PulseView & { readonly refresh: () => void } {
  const [view, setView] = useState<PulseView>(INITIAL_PULSE_VIEW);
  const [poller] = useState(() =>
    createPulsePoller({
      load,
      onUpdate: setView,
      isVisible: () => document.visibilityState === "visible",
      now: () => Date.now(),
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: (handle) => window.clearTimeout(handle as number),
    }),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the /pulse poll timer and the page visibility listener while Pulse is mounted
  useEffect(() => {
    poller.start();
    const onVisibility = () => poller.visibilityChanged();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      poller.stop();
    };
  }, [poller]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the poller a queue SSE event arrived, so it refetches /pulse after the burst
  useEffect(() => {
    poller.queueChanged(queueMarker);
  }, [poller, queueMarker]);

  return { ...view, refresh: poller.refresh };
}
