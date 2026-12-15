import { describe, expect, it } from "vite-plus/test";

import { createPulsePoller, type PulseView } from "./poller";
import { PULSE_EVENT_DEBOUNCE_MS, PULSE_POLL_MS, type PulseResult } from "./pulse.logic";

const MISSING: PulseResult = { kind: "unknown", reason: "missing" };

function harness() {
  const views: PulseView[] = [];
  const loads: Array<{ signal: AbortSignal; resolve: (result: PulseResult) => void }> = [];
  const timers = new Map<number, { run: () => void; ms: number }>();
  let nextTimer = 1;
  let visible = true;
  let now = 0;
  const poller = createPulsePoller({
    load: (signal) =>
      new Promise((resolve) => {
        loads.push({ signal, resolve });
      }),
    onUpdate: (view) => views.push(view),
    isVisible: () => visible,
    now: () => now,
    setTimer: (run, ms) => {
      const id = nextTimer++;
      timers.set(id, { run, ms });
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id as number);
    },
  });
  const fire = (ms: number) => {
    const entry = [...timers.entries()].find(([, timer]) => timer.ms === ms);
    if (!entry) throw new Error(`no ${ms} ms timer pending`);
    timers.delete(entry[0]);
    entry[1].run();
  };
  return {
    poller,
    views,
    loads,
    fire,
    pending: () => [...timers.values()].map((timer) => timer.ms),
    setVisible: (value: boolean) => {
      visible = value;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function settle() {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

describe("createPulsePoller", () => {
  it("loads at start, then every 30 s while visible", async () => {
    const h = harness();
    h.poller.start();
    expect(h.loads).toHaveLength(1);
    h.loads[0]!.resolve(MISSING);
    await settle();
    expect(h.views.at(-1)).toEqual({ result: MISSING, fetchedAt: 0, loading: false });
    expect(h.pending()).toEqual([PULSE_POLL_MS]);

    h.fire(PULSE_POLL_MS);
    expect(h.loads).toHaveLength(2);
    // The old result stays on screen while the next one loads.
    expect(h.views.at(-1)).toEqual({ result: MISSING, fetchedAt: 0, loading: true });
    h.poller.stop();
    expect(h.loads[1]!.signal.aborted).toBe(true);
  });

  it("stops polling while hidden and catches up when shown after a while", async () => {
    const h = harness();
    h.poller.start();
    h.loads[0]!.resolve(MISSING);
    await settle();

    h.setVisible(false);
    h.poller.visibilityChanged();
    expect(h.pending()).toEqual([]);

    h.advance(PULSE_POLL_MS + 1);
    h.setVisible(true);
    h.poller.visibilityChanged();
    expect(h.loads).toHaveLength(2);
    h.poller.stop();
  });

  it("refetches once after a burst of queue events, ignoring the marker at mount", async () => {
    const h = harness();
    h.poller.start();
    h.poller.queueChanged("cards-0");
    h.loads[0]!.resolve(MISSING);
    await settle();
    expect(h.pending()).toEqual([PULSE_POLL_MS]);

    h.poller.queueChanged("cards-1");
    h.poller.queueChanged("cards-2");
    expect(h.pending().filter((ms) => ms === PULSE_EVENT_DEBOUNCE_MS)).toHaveLength(1);
    h.fire(PULSE_EVENT_DEBOUNCE_MS);
    expect(h.loads).toHaveLength(2);
    h.poller.stop();
  });

  it("drops an answer that a newer request replaced", async () => {
    const h = harness();
    h.poller.start();
    h.poller.refresh();
    const fresh: PulseResult = { kind: "unknown", reason: "unreachable" };
    h.loads[1]!.resolve(fresh);
    h.loads[0]!.resolve(MISSING);
    await settle();
    expect(h.loads[0]!.signal.aborted).toBe(true);
    expect(h.views.at(-1)?.result).toEqual(fresh);
    h.poller.stop();
  });
});
