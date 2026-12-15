import { describe, expect, it } from "vite-plus/test";

import { parsePulse } from "./model";
import {
  findSweepTask,
  formatDuration,
  formatLatency,
  parsePulseFilter,
  pulseTabs,
  queueKindEntries,
  readPulseResponse,
  sectionsForFilter,
  serviceHost,
  serviceLatencyMs,
  servicesTone,
  sortTasks,
  sweepCadence,
  sweepChangedNothing,
  sweepCountEntries,
  sweepRunOutcome,
  taskListEntries,
  taskPill,
  taskTone,
  timeZoneLabel,
  type PulseTabsInput,
  type TaskRunStatus,
} from "./pulse.logic";

const ZERO = {
  created: 0,
  updated: 0,
  resolved: 0,
  suppressed: 0,
  rejected: 0,
  skipped_like_dismissed: 0,
};

const UNKNOWN = {
  created: null,
  updated: null,
  resolved: null,
  suppressed: null,
  rejected: null,
  skipped_like_dismissed: null,
};

describe("readPulseResponse", () => {
  it("reads the contract shape, keeping what the server left out as unknown", () => {
    const result = readPulseResponse(200, {
      generated_at: "2026-12-10T18:00:00.000Z",
      services: [
        { name: "queue", ok: true, latency_ms: 3, detail: "20 open cards" },
        { name: "mcp" },
        { ok: true },
      ],
      sweep: {
        last_run: null,
        recent: [
          { id: 7, started_at: "2026-12-10T17:00:00Z", status: "ok", counts: { created: 2 } },
          { id: 8, started_at: "2026-12-10T17:30:00Z", status: "nope", thread_id: "t-1" },
        ],
      },
      queue: { open: 20, by_kind: { ask: 5, action: "x" } },
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    const { snapshot } = result;
    expect(snapshot.services).toEqual([
      { name: "queue", ok: true, latency_ms: 3, detail: "20 open cards", url: null },
      // A service with only a name is unknown, not down; one with no name is dropped.
      { name: "mcp", ok: null, latency_ms: null, detail: null, url: null },
    ]);
    // Recent runs come newest first, and the newest stands in for a missing last run.
    expect(snapshot.sweep?.recent.map((run) => run.id)).toEqual(["8", "7"]);
    expect(snapshot.sweep?.last_run).toMatchObject({ id: "8", status: null, thread_id: "t-1" });
    expect(snapshot.sweep?.recent[1]?.counts).toEqual({ ...UNKNOWN, created: 2 });
    expect(snapshot.queue).toEqual({
      open: 20,
      by_kind: [{ kind: "ask", count: 5 }],
      resolved_today: null,
      dismissed_today: null,
    });
  });

  it("treats a 404, an error status, and a non-object body as unknown", () => {
    expect(readPulseResponse(404, { error: "no route" })).toEqual({
      kind: "unknown",
      reason: "missing",
    });
    expect(readPulseResponse(503, null)).toEqual({ kind: "unknown", reason: "error" });
    expect(readPulseResponse(200, "ok")).toEqual({ kind: "unknown", reason: "unreadable" });
  });

  it("keeps sections the server did not send apart from empty ones", () => {
    expect(parsePulse({})).toEqual({
      generated_at: null,
      services: null,
      sweep: null,
      queue: null,
    });
    expect(parsePulse({ services: [], sweep: { last_run: null } })).toMatchObject({
      services: [],
      sweep: { last_run: null, recent: [] },
    });
  });
});

describe("status", () => {
  it("rolls services up with down beating unknown beating ok", () => {
    expect(servicesTone([{ ok: true }, { ok: true }])).toBe("ok");
    expect(servicesTone([{ ok: true }, { ok: null }])).toBe("unknown");
    expect(servicesTone([{ ok: null }, { ok: false }])).toBe("down");
    expect(servicesTone([])).toBe("unknown");
  });

  it("colors a task by its last run, and a paused success as idle", () => {
    expect(taskTone({ enabled: true, lastRunStatus: "failed" })).toBe("down");
    expect(taskTone({ enabled: true, lastRunStatus: "running" })).toBe("running");
    expect(taskTone({ enabled: true, lastRunStatus: "succeeded" })).toBe("ok");
    expect(taskTone({ enabled: false, lastRunStatus: "succeeded" })).toBe("idle");
    expect(taskTone({ enabled: true, lastRunStatus: "never" })).toBe("idle");
  });

  it("sorts failed, then running, then by next run, with paused tasks last", () => {
    const base = { enabled: true, lastRunStatus: "succeeded" as const, nextRunAt: null };
    const sorted = sortTasks([
      { ...base, title: "paused", enabled: false, nextRunAt: "2026-12-10T18:01:00Z" },
      { ...base, title: "later", nextRunAt: "2026-12-11T09:00:00Z" },
      { ...base, title: "soon", nextRunAt: "2026-12-10T18:30:00Z" },
      { ...base, title: "running", lastRunStatus: "running" as const },
      { ...base, title: "failed", lastRunStatus: "failed" as const },
    ]);
    expect(sorted.map((task) => task.title)).toEqual([
      "failed",
      "running",
      "soon",
      "later",
      "paused",
    ]);
  });

  it("finds the sweep task by title, preferring an enabled one", () => {
    const base = { nextRunAt: null, lastRunAt: null };
    const tasks = [
      { ...base, id: "a", title: "Daily roundup", enabled: true },
      { ...base, id: "b", title: "Queue sweep (old)", enabled: false },
      { ...base, id: "c", title: "  queue sweep, every 30 min", enabled: true },
    ];
    expect(findSweepTask(tasks)?.id).toBe("c");
    expect(findSweepTask(tasks.slice(0, 2))?.id).toBe("b");
    expect(findSweepTask(tasks.slice(0, 1))).toBeNull();
  });

  it("picks the sweep task due soonest, whatever order the server lists them in", () => {
    const sweep = (hour: string, nextRunAt: string | null, lastRunAt: string | null) => ({
      id: hour,
      title: `Queue sweep ${hour}`,
      enabled: true,
      nextRunAt,
      lastRunAt,
    });
    const tasks = [
      sweep("08:00", "2026-12-11T14:00:00Z", "2026-12-10T14:00:00Z"),
      sweep("12:00", "2026-12-10T18:00:00Z", "2026-12-09T18:00:00Z"),
      sweep("13:00", "2026-12-10T19:00:00Z", "2026-12-09T19:00:00Z"),
      { ...sweep("11:30", "2026-12-10T17:50:00Z", null), enabled: false },
    ];
    // The paused task is due sooner but does not count while others are enabled.
    expect(findSweepTask(tasks)?.id).toBe("12:00");
    // With no next run anywhere, the one that ran last.
    const unscheduled = tasks.map((task) => ({ ...task, nextRunAt: null }));
    expect(findSweepTask(unscheduled)?.id).toBe("08:00");
  });
});

describe("scheduled task list", () => {
  const task = (
    id: string,
    input: {
      readonly title?: string;
      readonly enabled?: boolean;
      readonly lastRunStatus?: TaskRunStatus;
      readonly nextRunAt?: string | null;
      readonly lastRunAt?: string | null;
    } = {},
  ) => ({
    id,
    title: id,
    enabled: true,
    lastRunStatus: "succeeded" as TaskRunStatus,
    nextRunAt: null,
    lastRunAt: null,
    ...input,
  });
  const hourly = (hour: number, input: Parameters<typeof task>[1] = {}) => {
    const hh = String(hour).padStart(2, "0");
    return task(`sweep-${hh}`, {
      title: `Queue sweep ${hh}:00`,
      lastRunAt: `2026-12-10T${hh}:00:00Z`,
      nextRunAt: hour <= 11 ? `2026-12-11T${hh}:00:00Z` : `2026-12-10T${hh}:00:00Z`,
      ...input,
    });
  };

  it("folds the hourly sweep tasks into one entry with the worst status and the next run", () => {
    const entries = taskListEntries([
      hourly(8),
      hourly(9, { lastRunStatus: "failed" }),
      hourly(10, { lastRunStatus: "running" }),
      hourly(12),
      hourly(13),
      task("Fork update", { nextRunAt: "2026-12-11T08:30:00Z" }),
      task("Digest", { nextRunAt: "2026-12-10T12:30:00Z" }),
    ]);
    expect(entries.map((entry) => (entry.kind === "task" ? entry.task.id : "sweeps"))).toEqual([
      // Failed sorts first, so the failure stays in view.
      "sweeps",
      "Digest",
      "Fork update",
    ]);
    const group = entries[0]?.kind === "sweeps" ? entries[0].group : null;
    expect(group).toMatchObject({
      lastRunStatus: "failed",
      nextRunAt: "2026-12-10T12:00:00Z",
      running: true,
    });
    expect(group?.target.id).toBe("sweep-12");
    expect(group?.lastRun?.id).toBe("sweep-13");
    expect(group?.failed.map((failed) => failed.id)).toEqual(["sweep-09"]);
    expect(group?.tasks).toHaveLength(5);
  });

  it("sorts a healthy sweep entry by its next run and leaves a lone sweep task unfolded", () => {
    const entries = taskListEntries([
      task("Fork update", { nextRunAt: "2026-12-11T08:30:00Z" }),
      hourly(12),
      hourly(13),
      task("Report", { lastRunStatus: "failed" }),
    ]);
    expect(entries.map((entry) => (entry.kind === "task" ? entry.task.id : "sweeps"))).toEqual([
      "Report",
      "sweeps",
      "Fork update",
    ]);
    expect(taskListEntries([hourly(12), task("Report")]).map((entry) => entry.kind)).toEqual([
      "task",
      "task",
    ]);
  });

  it("works out when the sweep runs from the tasks' schedules", () => {
    const weekdays = [1, 2, 3, 4, 5];
    const at = (timeOfDay: string, days = weekdays, enabled = true) => ({
      enabled,
      fixedTime: { timeOfDay, weekdays: days },
    });
    const elevenHours = Array.from({ length: 11 }, (_, i) => at(`${8 + i}:00`)).toReversed();
    expect(sweepCadence(elevenHours)).toEqual({
      first: "08:00",
      last: "18:00",
      times: 11,
      hourly: true,
      weekdays,
    });
    // A gap is not hourly, and a paused task does not count.
    expect(sweepCadence([at("08:00"), at("10:00"), at("09:00", weekdays, false)])).toMatchObject({
      times: 2,
      hourly: false,
    });
    // Every day of the week is "every day"; days that differ between tasks are left out.
    expect(sweepCadence([at("08:00", [0, 1, 2, 3, 4, 5, 6]), at("09:00", [])])?.weekdays).toEqual(
      [],
    );
    expect(sweepCadence([at("08:00"), at("09:00", [1, 3])])?.weekdays).toBeNull();
    expect(sweepCadence([at("08:00"), { enabled: true, fixedTime: null }])).toBeNull();
  });
});

describe("formatting", () => {
  it("shows sweep counts in a fixed order without zeros or unknowns", () => {
    expect(
      sweepCountEntries({ ...ZERO, rejected: 1, created: 3, updated: null, resolved: 2 }),
    ).toEqual([
      { key: "created", count: 3 },
      { key: "resolved", count: 2 },
      { key: "rejected", count: 1 },
    ]);
    expect(sweepChangedNothing(ZERO)).toBe(true);
    expect(sweepChangedNothing(UNKNOWN)).toBe(false);
  });

  it("calls a failed run failed, not no changes, even with the zero counts the queue stores", () => {
    expect(sweepRunOutcome({ status: "error", counts: ZERO })).toEqual({ kind: "failed" });
    expect(sweepRunOutcome({ status: "error", counts: { ...ZERO, created: 2 } })).toEqual({
      kind: "failed",
    });
    expect(sweepRunOutcome({ status: "ok", counts: ZERO })).toEqual({ kind: "no_changes" });
    expect(sweepRunOutcome({ status: "skipped", counts: UNKNOWN })).toEqual({ kind: "unknown" });
    expect(sweepRunOutcome({ status: "ok", counts: { ...ZERO, updated: 1 } })).toEqual({
      kind: "counts",
      entries: [{ key: "updated", count: 1 }],
    });
  });

  it("shows no latency for a failed check, which only measured how long it took to fail", () => {
    expect(serviceLatencyMs({ ok: false, latency_ms: 2500 })).toBeNull();
    expect(serviceLatencyMs({ ok: true, latency_ms: 11 })).toBe(11);
    expect(serviceLatencyMs({ ok: null, latency_ms: 40 })).toBe(40);
  });

  it("formats latency and durations with locale units", () => {
    expect(formatLatency(3, "en-US")).toBe("3 ms");
    expect(formatLatency(1840, "en-US")).toBe("1.8 sec");
    expect(formatLatency(null, "en-US")).toBeNull();
    expect(formatDuration(41_000, "en-US")).toBe("41 sec");
    expect(formatDuration(150_000, "en-US")).toBe("2.5 min");
  });

  it("orders queue kinds like Home and drops empty ones", () => {
    expect(
      queueKindEntries([
        { kind: "meeting_followup", count: 2 },
        { kind: "brand_new", count: 1 },
        { kind: "action", count: 0 },
        { kind: "ask", count: 5 },
      ]),
    ).toEqual([
      { kind: "ask", count: 5 },
      { kind: "meeting_followup", count: 2 },
      { kind: "brand_new", count: 1 },
    ]);
  });
});

describe("view filter", () => {
  it("reads ?view= as a known section, and anything else as every section", () => {
    expect(parsePulseFilter("tasks")).toBe("tasks");
    expect(parsePulseFilter("queue")).toBe("queue");
    expect(parsePulseFilter("all")).toBe("all");
    expect(parsePulseFilter("devices")).toBe("all");
    expect(parsePulseFilter("Tasks")).toBe("all");
    expect(parsePulseFilter(undefined)).toBe("all");
    expect(parsePulseFilter(3)).toBe("all");
  });

  it("shows every section for All and just the one otherwise, in page order", () => {
    expect(sectionsForFilter("all")).toEqual(["services", "sweep", "tasks", "usage", "queue"]);
    expect(sectionsForFilter("sweep")).toEqual(["sweep"]);
    expect(sectionsForFilter("usage")).toEqual(["usage"]);
  });
});

describe("tab dots and counts", () => {
  const okRun = { id: "1", started_at: null, finished_at: null, counts: ZERO, note: null };
  const snapshot = (input: {
    readonly services?: ReadonlyArray<{ readonly ok: boolean | null }>;
    readonly sweepStatus?: "ok" | "error" | "skipped";
    readonly open?: number;
  }): PulseTabsInput["result"] => ({
    kind: "ok",
    snapshot: {
      generated_at: null,
      services: (input.services ?? [{ ok: true }]).map((service, i) => ({
        name: `s${i}`,
        latency_ms: 3,
        detail: null,
        url: null,
        ...service,
      })),
      sweep: {
        last_run: { ...okRun, status: input.sweepStatus ?? "ok", thread_id: null },
        recent: [],
      },
      queue: { open: input.open ?? 4, by_kind: [], resolved_today: 0, dismissed_today: 0 },
    },
  });
  const task = (title: string, lastRunStatus: TaskRunStatus = "succeeded") => ({
    title,
    enabled: true,
    lastRunStatus,
    nextRunAt: null,
    lastRunAt: null,
  });
  const calm: PulseTabsInput = {
    result: snapshot({}),
    connection: "online",
    tasks: [task("Fork update")],
    limits: [{ windows: [{ remainingPercent: 60 }, { remainingPercent: 30 }] }],
  };
  const dots = (input: PulseTabsInput) =>
    Object.fromEntries(pulseTabs(input).map((tab) => [tab.id, tab.dot]));

  it("has no dots when everything is fine", () => {
    expect(dots(calm)).toEqual({
      all: false,
      services: false,
      sweep: false,
      tasks: false,
      usage: false,
      queue: false,
    });
  });

  it("marks Services for a service down, the live feed offline, or a queue that won't answer", () => {
    expect(
      dots({ ...calm, result: snapshot({ services: [{ ok: true }, { ok: false }] }) }).services,
    ).toBe(true);
    // Unknown is not down.
    expect(dots({ ...calm, result: snapshot({ services: [{ ok: null }] }) }).services).toBe(false);
    expect(dots({ ...calm, connection: "offline" }).services).toBe(true);
    expect(dots({ ...calm, connection: "connecting" }).services).toBe(false);
    expect(dots({ ...calm, result: { kind: "unknown", reason: "unreachable" } }).services).toBe(
      true,
    );
    expect(dots({ ...calm, result: { kind: "unknown", reason: "error" } }).services).toBe(true);
    // A browser tab never asks, and an older queue has no /pulse: neither is a problem.
    expect(dots({ ...calm, result: { kind: "unknown", reason: "not_desktop" } }).services).toBe(
      false,
    );
    expect(dots({ ...calm, result: { kind: "unknown", reason: "missing" } }).services).toBe(false);
    expect(dots({ ...calm, result: null }).services).toBe(false);
  });

  it("marks Sweep for a failed last run only", () => {
    expect(dots({ ...calm, result: snapshot({ sweepStatus: "error" }) }).sweep).toBe(true);
    expect(dots({ ...calm, result: snapshot({ sweepStatus: "skipped" }) }).sweep).toBe(false);
  });

  it("marks Tasks for any failed task, sweep tasks included", () => {
    expect(dots({ ...calm, tasks: [task("Fork update", "failed")] }).tasks).toBe(true);
    expect(
      dots({ ...calm, tasks: [task("Queue sweep 08:00"), task("Queue sweep 09:00", "failed")] })
        .tasks,
    ).toBe(true);
    expect(dots({ ...calm, tasks: [task("Fork update", "running")] }).tasks).toBe(false);
    expect(dots({ ...calm, tasks: null }).tasks).toBe(false);
  });

  it("marks Usage when a limit window is under 25% left", () => {
    expect(dots({ ...calm, limits: [{ windows: [{ remainingPercent: 24 }] }] }).usage).toBe(true);
    expect(dots({ ...calm, limits: [{ windows: [{ remainingPercent: 25 }] }] }).usage).toBe(false);
    expect(dots({ ...calm, limits: [] }).usage).toBe(false);
  });

  it("counts services, task rows as shown and open cards; the rest carry no count", () => {
    const sweeps = Array.from({ length: 11 }, (_, i) => task(`Queue sweep ${8 + i}:00`));
    const counts = Object.fromEntries(
      pulseTabs({
        ...calm,
        result: snapshot({ services: [{ ok: true }, { ok: true }, { ok: false }], open: 18 }),
        tasks: [...sweeps, task("Fork update")],
      }).map((tab) => [tab.id, tab.count]),
    );
    // The 11 hourly sweep tasks fold into one row, so Tasks counts 2.
    expect(counts).toEqual({
      all: null,
      services: 3,
      sweep: null,
      tasks: 2,
      usage: null,
      queue: 18,
    });
    const unknown = Object.fromEntries(
      pulseTabs({ ...calm, result: null, tasks: null }).map((tab) => [tab.id, tab.count]),
    );
    expect(unknown).toMatchObject({ services: null, tasks: null, queue: null });
  });
});

describe("task pill", () => {
  const base = {
    enabled: true,
    lastRunStatus: "succeeded" as TaskRunStatus,
    nextRunAt: "2026-12-10T18:00:00Z",
    blockedReason: null,
  };

  it("says what is most pressing: running, failed, blocked, paused, then the next run", () => {
    expect(taskPill({ ...base, lastRunStatus: "running" })).toBe("running");
    expect(taskPill({ ...base, lastRunStatus: "failed", enabled: false })).toBe("failed");
    expect(taskPill({ ...base, blockedReason: "Managed policy" })).toBe("blocked");
    expect(taskPill({ ...base, enabled: false })).toBe("paused");
    expect(taskPill(base)).toBe("next");
    expect(taskPill({ ...base, nextRunAt: null })).toBe("done");
    expect(taskPill({ ...base, nextRunAt: null, lastRunStatus: "never" })).toBe("never");
  });
});

describe("clock and addresses", () => {
  it("names the time zone for the clock", () => {
    const winter = Date.UTC(2026, 11, 10, 3, 42);
    expect(timeZoneLabel(winter, "en-US", "America/Chicago")).toBe("CST");
    expect(timeZoneLabel(Date.UTC(2026, 6, 10), "en-US", "America/Chicago")).toBe("CDT");
    expect(timeZoneLabel(winter, "en-US", "Not/AZone")).toBeNull();
  });

  it("shows a service's host, and nothing for a value that isn't a URL", () => {
    expect(serviceHost("https://beacon-report.example.com/health")).toBe(
      "beacon-report.example.com",
    );
    expect(serviceHost("http://127.0.0.1:4411/mcp")).toBe("127.0.0.1:4411");
    expect(serviceHost("not a url")).toBeNull();
    expect(serviceHost(null)).toBeNull();
  });
});
