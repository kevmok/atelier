// Keeps one `GET /pulse` result fresh: every 30 s while the page is visible, at once when it comes
// back into view after a while, and shortly after queue events. Dependencies come in as functions
// so tests drive it without a network or real timers.

import { PULSE_EVENT_DEBOUNCE_MS, PULSE_POLL_MS, type PulseResult } from "./pulse.logic";

export type PulseLoader = (signal: AbortSignal) => Promise<PulseResult>;

export interface PulseView {
  /** Null until the first answer. */
  readonly result: PulseResult | null;
  readonly fetchedAt: number | null;
  readonly loading: boolean;
}

export const INITIAL_PULSE_VIEW: PulseView = { result: null, fetchedAt: null, loading: true };

export interface PulsePollerDeps {
  readonly load: PulseLoader;
  readonly onUpdate: (view: PulseView) => void;
  readonly isVisible: () => boolean;
  readonly now: () => number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
}

export interface PulsePoller {
  readonly start: () => void;
  readonly stop: () => void;
  readonly refresh: () => void;
  /** Called with the queue's latest change marker; a new one refetches after a short pause. */
  readonly queueChanged: (marker: unknown) => void;
  readonly visibilityChanged: () => void;
}

export function createPulsePoller(deps: PulsePollerDeps): PulsePoller {
  let running = false;
  let view = INITIAL_PULSE_VIEW;
  let request = 0;
  let inFlight: AbortController | null = null;
  let pollTimer: unknown = null;
  let eventTimer: unknown = null;
  let lastMarker: { readonly value: unknown } | null = null;

  const emit = (next: PulseView) => {
    view = next;
    deps.onUpdate(view);
  };

  const clearPoll = () => {
    if (pollTimer !== null) deps.clearTimer(pollTimer);
    pollTimer = null;
  };

  const clearEvent = () => {
    if (eventTimer !== null) deps.clearTimer(eventTimer);
    eventTimer = null;
  };

  const schedulePoll = () => {
    clearPoll();
    if (running && deps.isVisible()) pollTimer = deps.setTimer(refresh, PULSE_POLL_MS);
  };

  function refresh() {
    if (!running) return;
    clearPoll();
    clearEvent();
    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;
    const current = ++request;
    if (!view.loading) emit({ ...view, loading: true });
    void deps
      .load(controller.signal)
      .catch((): PulseResult => ({ kind: "unknown", reason: "unreachable" }))
      .then((result) => {
        // A newer request or a stop replaced this one while it was out.
        if (!running || current !== request) return;
        inFlight = null;
        emit({ result, fetchedAt: deps.now(), loading: false });
        schedulePoll();
      });
  }

  return {
    start: () => {
      if (running) return;
      running = true;
      refresh();
    },
    stop: () => {
      running = false;
      request += 1;
      inFlight?.abort();
      inFlight = null;
      clearPoll();
      clearEvent();
    },
    refresh,
    queueChanged: (marker) => {
      const first = lastMarker === null;
      if (!first && Object.is(lastMarker!.value, marker)) return;
      lastMarker = { value: marker };
      // The first marker is the queue's state at mount, which the first load already covers.
      if (first || !running) return;
      clearEvent();
      eventTimer = deps.setTimer(() => {
        eventTimer = null;
        refresh();
      }, PULSE_EVENT_DEBOUNCE_MS);
    },
    visibilityChanged: () => {
      if (!running) return;
      if (!deps.isVisible()) {
        clearPoll();
        return;
      }
      const age = view.fetchedAt === null ? Number.POSITIVE_INFINITY : deps.now() - view.fetchedAt;
      if (age >= PULSE_POLL_MS) refresh();
      else if (pollTimer === null && inFlight === null) schedulePoll();
    },
  };
}
