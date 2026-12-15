// Status and formatting rules for Pulse, kept free of React and copy so they test in plain Node.

import type { QueueConnection } from "../queue/store";
import { SWEEP_COUNT_KEYS, parsePulse, type PulseService, type PulseSnapshot } from "./model";
import type { SweepCountKey, SweepCounts, SweepRun, SweepStatus } from "./model";

/** What a status dot shows. */
export type PulseTone = "ok" | "down" | "warn" | "running" | "idle" | "unknown";

/** Why there is no snapshot to show. Every one of them reads as "Services unknown". */
export type PulseUnknownReason = "missing" | "unreachable" | "error" | "unreadable" | "not_desktop";

export type PulseResult =
  | { readonly kind: "ok"; readonly snapshot: PulseSnapshot }
  | { readonly kind: "unknown"; readonly reason: PulseUnknownReason };

/** A finished `GET /pulse`: 404 means the queue predates the endpoint. */
export function readPulseResponse(status: number, body: unknown): PulseResult {
  if (status === 404) return { kind: "unknown", reason: "missing" };
  if (status < 200 || status >= 300) return { kind: "unknown", reason: "error" };
  const snapshot = parsePulse(body);
  return snapshot === null ? { kind: "unknown", reason: "unreadable" } : { kind: "ok", snapshot };
}

export function serviceTone(service: Pick<PulseService, "ok">): PulseTone {
  return service.ok === true ? "ok" : service.ok === false ? "down" : "unknown";
}

/** A failed check's time is how long it took to fail, often the timeout, not the service's latency. */
export function serviceLatencyMs(service: Pick<PulseService, "ok" | "latency_ms">): number | null {
  return service.ok === false ? null : service.latency_ms;
}

/** One word for a whole services list: down beats unknown beats ok. */
export function servicesTone(services: ReadonlyArray<Pick<PulseService, "ok">>): PulseTone {
  if (services.length === 0) return "unknown";
  const tones = services.map(serviceTone);
  if (tones.includes("down")) return "down";
  if (tones.includes("unknown")) return "unknown";
  return "ok";
}

/** "3 ms", "1.2 s": a unit Intl formats for the locale, so it needs no translation. */
export function formatLatency(ms: number | null, locale?: string): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) {
    return new Intl.NumberFormat(locale, {
      style: "unit",
      unit: "millisecond",
      unitDisplay: "short",
      maximumFractionDigits: 0,
    }).format(Math.round(ms));
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "second",
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(ms / 1000);
}

/** "850 ms", "12.3 s", "2.5 min": how long a run took. */
export function formatDuration(ms: number | null, locale?: string): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 60_000) return formatLatency(ms, locale);
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "minute",
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(ms / 60_000);
}

export function sweepTone(status: SweepStatus | null): PulseTone {
  switch (status) {
    case "ok":
      return "ok";
    case "error":
      return "down";
    case "skipped":
      return "idle";
    case null:
      return "unknown";
  }
}

/** Counts worth showing, in a fixed order: zeros and unknowns drop out. */
export function sweepCountEntries(
  counts: SweepCounts,
): ReadonlyArray<{ readonly key: SweepCountKey; readonly count: number }> {
  return SWEEP_COUNT_KEYS.flatMap((key) => {
    const n = counts[key];
    return n === null || n === 0 ? [] : [{ key, count: n }];
  });
}

/** True when the server reported counts and all of them are zero. */
export function sweepChangedNothing(counts: SweepCounts): boolean {
  const known = SWEEP_COUNT_KEYS.map((key) => counts[key]).filter((n) => n !== null);
  return known.length > 0 && known.every((n) => n === 0);
}

export type SweepRunOutcome =
  | { readonly kind: "failed" }
  | {
      readonly kind: "counts";
      readonly entries: ReadonlyArray<{ readonly key: SweepCountKey; readonly count: number }>;
    }
  | { readonly kind: "no_changes" }
  | { readonly kind: "unknown" };

/** What a run did. A failed run never reads as "no changes": the queue stores missing counts as 0. */
export function sweepRunOutcome(run: Pick<SweepRun, "status" | "counts">): SweepRunOutcome {
  if (run.status === "error") return { kind: "failed" };
  const entries = sweepCountEntries(run.counts);
  if (entries.length > 0) return { kind: "counts", entries };
  return sweepChangedNothing(run.counts) ? { kind: "no_changes" } : { kind: "unknown" };
}

export function sweepDurationMs(run: Pick<SweepRun, "started_at" | "finished_at">): number | null {
  if (run.started_at === null || run.finished_at === null) return null;
  const ms = Date.parse(run.finished_at) - Date.parse(run.started_at);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/** When a run happened: its start, or its finish when the start is missing. */
export function sweepRunAt(run: Pick<SweepRun, "started_at" | "finished_at">): string | null {
  return run.started_at ?? run.finished_at;
}

/** Scheduled tasks titled "Queue sweep…" run the sweep, often one per hour ("Queue sweep 08:00"). */
export function isSweepTask(task: { readonly title: string }): boolean {
  return task.title.trim().toLowerCase().startsWith("queue sweep");
}

/** The item with the earliest (or latest) time; items without a readable time are skipped. */
function pickByTime<T>(
  items: ReadonlyArray<T>,
  at: (item: T) => string | null,
  order: "earliest" | "latest",
): T | null {
  let best: T | null = null;
  let bestMs = 0;
  for (const item of items) {
    const iso = at(item);
    const ms = iso === null ? Number.NaN : Date.parse(iso);
    if (Number.isNaN(ms)) continue;
    if (best === null || (order === "earliest" ? ms < bestMs : ms > bestMs)) {
      best = item;
      bestMs = ms;
    }
  }
  return best;
}

/**
 * The sweep task to show and run: the enabled "Queue sweep…" task due soonest, else the one that
 * ran last. Paused ones count only when every sweep task is paused.
 */
export function findSweepTask<
  T extends {
    readonly title: string;
    readonly enabled: boolean;
    readonly nextRunAt: string | null;
    readonly lastRunAt: string | null;
  },
>(tasks: ReadonlyArray<T>): T | null {
  const sweeps = tasks.filter(isSweepTask);
  const enabled = sweeps.filter((task) => task.enabled);
  const pool = enabled.length > 0 ? enabled : sweeps;
  return (
    pickByTime(pool, (task) => (task.enabled ? task.nextRunAt : null), "earliest") ??
    pickByTime(pool, (task) => task.lastRunAt, "latest") ??
    pool[0] ??
    null
  );
}

export type TaskRunStatus = "never" | "running" | "succeeded" | "failed";

export function taskTone(task: {
  readonly enabled: boolean;
  readonly lastRunStatus: TaskRunStatus;
}): PulseTone {
  switch (task.lastRunStatus) {
    case "running":
      return "running";
    case "failed":
      return "down";
    case "succeeded":
      return task.enabled ? "ok" : "idle";
    case "never":
      return "idle";
  }
}

interface TaskSortKey {
  readonly title: string;
  readonly enabled: boolean;
  readonly lastRunStatus: TaskRunStatus;
  readonly nextRunAt: string | null;
}

function compareTasks(a: TaskSortKey, b: TaskSortKey): number {
  const rank = (task: TaskSortKey) =>
    task.lastRunStatus === "failed" ? 0 : task.lastRunStatus === "running" ? 1 : 2;
  const next = (task: TaskSortKey) => {
    const ms = task.enabled && task.nextRunAt !== null ? Date.parse(task.nextRunAt) : Number.NaN;
    return Number.isNaN(ms) ? Number.MAX_SAFE_INTEGER : ms;
  };
  return rank(a) - rank(b) || next(a) - next(b) || a.title.localeCompare(b.title);
}

/** Failed tasks first, then running, then by next run; paused and unscheduled tasks last. */
export function sortTasks<T extends TaskSortKey>(tasks: ReadonlyArray<T>): ReadonlyArray<T> {
  return tasks.toSorted(compareTasks);
}

const STATUS_SEVERITY: Record<TaskRunStatus, number> = {
  failed: 0,
  running: 1,
  succeeded: 2,
  never: 3,
};

export interface SweepGroup<T> {
  readonly tasks: ReadonlyArray<T>;
  /** The task the row's next run shows and Run starts, as `findSweepTask` picks it. */
  readonly target: T;
  readonly enabled: boolean;
  /** The worst last status: failed, then running, then succeeded. */
  readonly lastRunStatus: TaskRunStatus;
  readonly nextRunAt: string | null;
  /** The task that ran most recently. */
  readonly lastRun: T | null;
  readonly failed: ReadonlyArray<T>;
  readonly running: boolean;
}

export type TaskListEntry<T> =
  | { readonly kind: "task"; readonly task: T }
  | { readonly kind: "sweeps"; readonly group: SweepGroup<T> };

/**
 * The scheduled tasks list, with two or more sweep tasks folded into one entry that sorts among the
 * rest by its worst status and soonest run.
 */
export function taskListEntries<T extends TaskSortKey & { readonly lastRunAt: string | null }>(
  tasks: ReadonlyArray<T>,
): ReadonlyArray<TaskListEntry<T>> {
  const sweeps = tasks.filter(isSweepTask);
  const target = sweeps.length < 2 ? null : findSweepTask(sweeps);
  if (target === null) {
    return sortTasks(tasks).map((task) => ({ kind: "task", task }));
  }
  const group: SweepGroup<T> = {
    tasks: sweeps,
    target,
    enabled: sweeps.some((task) => task.enabled),
    lastRunStatus: sweeps
      .map((task) => task.lastRunStatus)
      .reduce((worst, status) =>
        STATUS_SEVERITY[status] < STATUS_SEVERITY[worst] ? status : worst,
      ),
    nextRunAt: target.enabled ? target.nextRunAt : null,
    lastRun: pickByTime(sweeps, (task) => task.lastRunAt, "latest"),
    failed: sweeps.filter((task) => task.lastRunStatus === "failed"),
    running: sweeps.some((task) => task.lastRunStatus === "running"),
  };
  const sorted: ReadonlyArray<{ readonly key: TaskSortKey; readonly entry: TaskListEntry<T> }> = [
    ...tasks
      .filter((task) => !isSweepTask(task))
      .map((task) => ({ key: task, entry: { kind: "task" as const, task } })),
    { key: { ...group, title: target.title }, entry: { kind: "sweeps", group } },
  ];
  return sorted.toSorted((a, b) => compareTasks(a.key, b.key)).map(({ entry }) => entry);
}

/** A fixed-time schedule's wall time ("08:00") and weekdays (0 is Sunday; empty is every day). */
export interface FixedTime {
  readonly timeOfDay: string;
  readonly weekdays: ReadonlyArray<number>;
}

export interface SweepCadence {
  /** The earliest and latest run, as "HH:MM". */
  readonly first: string;
  readonly last: string;
  /** Distinct times of day. */
  readonly times: number;
  /** The times are an hour apart with none missing. */
  readonly hourly: boolean;
  /** The days every task runs on, sorted; empty means every day. Null when they differ. */
  readonly weekdays: ReadonlyArray<number> | null;
}

function minutesOfDay(timeOfDay: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeOfDay);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function normalizeWeekdays(weekdays: ReadonlyArray<number>): ReadonlyArray<number> {
  const days = [...new Set(weekdays)]
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    .toSorted((a, b) => a - b);
  return days.length === 7 ? [] : days;
}

/**
 * When a set of fixed-time tasks runs, from their schedules: enabled tasks only, unless all are
 * paused. Null when any of them has no fixed time.
 */
export function sweepCadence(
  tasks: ReadonlyArray<{ readonly enabled: boolean; readonly fixedTime: FixedTime | null }>,
): SweepCadence | null {
  const enabled = tasks.filter((task) => task.enabled);
  const pool = enabled.length > 0 ? enabled : tasks;
  const minutes = new Set<number>();
  const dayKeys = new Set<string>();
  let weekdays: ReadonlyArray<number> = [];
  for (const { fixedTime } of pool) {
    const at = fixedTime === null ? null : minutesOfDay(fixedTime.timeOfDay);
    if (fixedTime === null || at === null) return null;
    minutes.add(at);
    weekdays = normalizeWeekdays(fixedTime.weekdays);
    dayKeys.add(weekdays.join(","));
  }
  const sorted = [...minutes].toSorted((a, b) => a - b);
  const first = sorted[0];
  const last = sorted.at(-1);
  if (first === undefined || last === undefined) return null;
  return {
    first: hhmm(first),
    last: hhmm(last),
    times: sorted.length,
    hourly:
      sorted.length > 1 && sorted.every((at, i) => i === 0 || at - (sorted[i - 1] ?? 0) === 60),
    weekdays: dayKeys.size === 1 ? weekdays : null,
  };
}

const QUEUE_KIND_ORDER = ["ask", "unsent_draft", "action", "meeting_followup"];

/** Known kinds in Home's order, then any new kind the server adds; empty kinds drop out. */
export function queueKindEntries(
  byKind: ReadonlyArray<{ readonly kind: string; readonly count: number }>,
): ReadonlyArray<{ readonly kind: string; readonly count: number }> {
  const rank = (kind: string) => {
    const index = QUEUE_KIND_ORDER.indexOf(kind);
    return index === -1 ? QUEUE_KIND_ORDER.length : index;
  };
  return byKind
    .filter((entry) => entry.count > 0)
    .toSorted((a, b) => rank(a.kind) - rank(b.kind) || a.kind.localeCompare(b.kind));
}

/** The day a usage window ends on, from its `untilDay`, picked out of the daily totals. */
export function usageForDay<T extends { readonly day: string }>(
  daily: ReadonlyArray<T>,
  day: string,
): T | null {
  return daily.find((entry) => entry.day === day) ?? null;
}

/** A provider limit's dot: red under 10% left, amber under 25%. */
export function limitTone(remainingPercent: number): PulseTone {
  if (remainingPercent < 10) return "down";
  if (remainingPercent < 25) return "warn";
  return "ok";
}

/** What a scheduled task's status pill says, most pressing first. */
export type TaskPill = "running" | "failed" | "blocked" | "paused" | "next" | "done" | "never";

export function taskPill(task: {
  readonly enabled: boolean;
  readonly lastRunStatus: TaskRunStatus;
  readonly nextRunAt: string | null;
  readonly blockedReason?: string | null;
}): TaskPill {
  if (task.lastRunStatus === "running") return "running";
  if (task.lastRunStatus === "failed") return "failed";
  if (task.blockedReason) return "blocked";
  if (!task.enabled) return "paused";
  if (task.nextRunAt !== null) return "next";
  return task.lastRunStatus === "succeeded" ? "done" : "never";
}

/** Pulse's sections, in page order. */
export const PULSE_SECTIONS = ["services", "sweep", "tasks", "usage", "queue"] as const;
export type PulseSectionId = (typeof PULSE_SECTIONS)[number];
/** A filter tab: one section, or "all" of them. */
export type PulseFilter = "all" | PulseSectionId;
export const PULSE_FILTERS: ReadonlyArray<PulseFilter> = ["all", ...PULSE_SECTIONS];

/** `?view=` as the route reads it: a known section, else every section. */
export function parsePulseFilter(value: unknown): PulseFilter {
  return typeof value === "string" && (PULSE_FILTERS as ReadonlyArray<string>).includes(value)
    ? (value as PulseFilter)
    : "all";
}

/** The sections a filter shows, in page order. */
export function sectionsForFilter(filter: PulseFilter): ReadonlyArray<PulseSectionId> {
  return filter === "all" ? PULSE_SECTIONS : [filter];
}

export interface PulseTabsInput {
  /** The latest `/pulse` answer; null before the first one. */
  readonly result: PulseResult | null;
  readonly connection: QueueConnection;
  /** Null while the scheduled tasks are loading or unavailable. */
  readonly tasks: ReadonlyArray<TaskSortKey & { readonly lastRunAt: string | null }> | null;
  readonly limits: ReadonlyArray<{
    readonly windows: ReadonlyArray<{ readonly remainingPercent: number }>;
  }>;
}

export interface PulseTab {
  readonly id: PulseFilter;
  /** What the tab counts, when the count means something; else null. */
  readonly count: number | null;
  /** Something in the section needs a look. */
  readonly dot: boolean;
}

/** The queue answered badly or not at all. A browser tab, which never asks, is not a problem. */
const QUEUE_PROBLEMS: ReadonlyArray<PulseUnknownReason> = ["unreachable", "error", "unreadable"];

/**
 * The filter tabs with their counts and attention dots. A dot means a service is down (or the queue
 * isn't answering), the last sweep failed, a task's last run failed, or a limit is under 25% left.
 * Counts: services listed, task rows as shown (the sweep tasks fold into one), open cards.
 */
export function pulseTabs(input: PulseTabsInput): ReadonlyArray<PulseTab> {
  const snapshot = input.result?.kind === "ok" ? input.result.snapshot : null;
  const services = snapshot?.services ?? null;
  const servicesDot =
    (services?.some((service) => serviceTone(service) === "down") ?? false) ||
    input.connection === "offline" ||
    (input.result?.kind === "unknown" && QUEUE_PROBLEMS.includes(input.result.reason));
  const sweepDot = snapshot?.sweep?.last_run?.status === "error";
  const tasksDot = input.tasks?.some((task) => task.lastRunStatus === "failed") ?? false;
  const usageDot = input.limits.some((pool) =>
    pool.windows.some((window) => limitTone(window.remainingPercent) !== "ok"),
  );
  return [
    { id: "all", count: null, dot: false },
    { id: "services", count: services?.length ?? null, dot: servicesDot },
    { id: "sweep", count: null, dot: sweepDot },
    {
      id: "tasks",
      count: input.tasks === null ? null : taskListEntries(input.tasks).length,
      dot: tasksDot,
    },
    { id: "usage", count: null, dot: usageDot },
    { id: "queue", count: snapshot?.queue?.open ?? null, dot: false },
  ];
}

/** "CST", "GMT+5:30": the short name of the viewer's time zone at that moment, for the clock. */
export function timeZoneLabel(ms: number, locale?: string, timeZone?: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat(locale, {
      timeZoneName: "short",
      ...(timeZone ? { timeZone } : {}),
    }).formatToParts(ms);
    return parts.find((part) => part.type === "timeZoneName")?.value ?? null;
  } catch {
    return null;
  }
}

/** "service.example.com" from a service's address, or null when it isn't a URL. */
export function serviceHost(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/** Poll period while the page is visible. */
export const PULSE_POLL_MS = 30_000;
/** Queue events come in bursts during a sweep; one refetch covers the burst. */
export const PULSE_EVENT_DEBOUNCE_MS = 1_500;
