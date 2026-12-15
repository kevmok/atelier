/* oxlint-disable t3code/no-untranslated-copy -- sample status for tests and `#/pulse?fixtures=1`, not app copy */
import type { SweepCountKey } from "./model";
import { readPulseResponse, type PulseResult } from "./pulse.logic";
import type { PulseTaskItem, PulseUsage, RunTaskNow } from "./types";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const iso = (ms: number) => new Date(ms).toISOString();

function counts(partial: Partial<Record<SweepCountKey, number>>): Record<SweepCountKey, number> {
  return {
    created: 0,
    updated: 0,
    resolved: 0,
    suppressed: 0,
    rejected: 0,
    skipped_like_dismissed: 0,
    ...partial,
  };
}

/** A sweep run as the queue server sends it (services/queue/src/sweeps.ts). */
function run(
  nowMs: number,
  id: number,
  minutesAgo: number,
  input: {
    readonly status?: "ok" | "error" | "skipped";
    readonly counts?: Partial<Record<SweepCountKey, number>>;
    readonly note?: string;
    readonly thread_id?: string;
    readonly tookMs?: number;
  } = {},
) {
  const startedMs = nowMs - minutesAgo * MINUTE_MS;
  return {
    id,
    started_at: iso(startedMs),
    finished_at: iso(startedMs + (input.tookMs ?? 41_000)),
    status: input.status ?? "ok",
    counts: counts(input.counts ?? {}),
    note: input.note ?? null,
    ...(input.thread_id ? { thread_id: input.thread_id } : {}),
  };
}

export const PULSE_FIXTURE_SWEEP_TASK_ID = "fx-task-sweep";
export const PULSE_FIXTURE_FAILED_TASK_ID = "fx-task-report";

/** A `GET /pulse` body in the wire shape, so fixtures and tests go through the parser. */
export function fixturePulseBody(nowMs: number) {
  const runs = [
    run(nowMs, 6, 12, {
      counts: { created: 3, updated: 2, resolved: 2, suppressed: 4, rejected: 1 },
      note: "Slack, Linear, calendar, notes, T3 threads",
      thread_id: "fx-sweep-thread",
    }),
    run(nowMs, 5, 42, { counts: { updated: 1, skipped_like_dismissed: 2 } }),
    run(nowMs, 4, 72, { status: "error", note: "Linear MCP timed out after 30 s", tookMs: 30_400 }),
    run(nowMs, 3, 102, { counts: { created: 1, resolved: 3 } }),
    run(nowMs, 2, 132, { status: "skipped", note: "Outside working hours" }),
  ];
  return {
    generated_at: iso(nowMs - 4_000),
    services: [
      { name: "queue", ok: true, latency_ms: 3, detail: "20 open cards" },
      {
        name: "mcp",
        ok: true,
        latency_ms: 11,
        detail: "8 tools",
        url: "https://queue.example.invalid/mcp",
      },
      {
        name: "report-site",
        ok: false,
        latency_ms: 1840,
        detail: "HTTP 502 from the report site",
        url: "https://report.example.invalid",
      },
    ],
    sweep: { last_run: runs[0], recent: runs },
    queue: {
      open: 20,
      by_kind: { ask: 5, unsent_draft: 7, action: 6, meeting_followup: 2 },
      resolved_today: 4,
      dismissed_today: 2,
    },
  };
}

export function fixturePulseLoader(nowMs: number) {
  const result = readPulseResponse(200, fixturePulseBody(nowMs));
  return (): Promise<PulseResult> => Promise.resolve(result);
}

function task(
  input: Pick<PulseTaskItem, "id" | "title" | "schedule"> & Partial<PulseTaskItem>,
): PulseTaskItem {
  return {
    enabled: true,
    fixedTime: null,
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    runnable: true,
    blockedReason: null,
    ...input,
  };
}

export function fixturePulseTasks(nowMs: number): ReadonlyArray<PulseTaskItem> {
  return [
    task({
      id: PULSE_FIXTURE_SWEEP_TASK_ID,
      title: "Queue sweep",
      schedule: "Every 30 minutes",
      lastRunAt: iso(nowMs - 12 * MINUTE_MS),
      lastRunStatus: "succeeded",
      nextRunAt: iso(nowMs + 18 * MINUTE_MS),
      runCount: 214,
    }),
    task({
      id: "fx-task-digest",
      title: "Daily roundup",
      schedule: "Weekdays at 8:30 AM",
      fixedTime: { timeOfDay: "08:30", weekdays: [1, 2, 3, 4, 5] },
      lastRunAt: iso(nowMs - 5 * HOUR_MS),
      lastRunStatus: "succeeded",
      nextRunAt: iso(nowMs + 19 * HOUR_MS),
      runCount: 48,
    }),
    task({
      id: PULSE_FIXTURE_FAILED_TASK_ID,
      title: "Beacon report refresh",
      schedule: "Every day at 7:00 AM",
      fixedTime: { timeOfDay: "07:00", weekdays: [] },
      lastRunAt: iso(nowMs - 9 * HOUR_MS),
      lastRunStatus: "failed",
      lastRunError: "Analytics session expired. Sign in again and rerun.",
      nextRunAt: iso(nowMs + 15 * HOUR_MS),
      runCount: 31,
    }),
    task({
      id: "fx-task-build",
      title: "Check release builds",
      schedule: "Every 6 hours",
      lastRunAt: iso(nowMs - 2 * MINUTE_MS),
      lastRunStatus: "running",
      nextRunAt: iso(nowMs + 6 * HOUR_MS),
      runCount: 12,
    }),
    task({
      id: "fx-task-ingest",
      title: "Index team notes",
      schedule: "Every day at 6:00 AM",
      fixedTime: { timeOfDay: "06:00", weekdays: [] },
      enabled: false,
      lastRunAt: iso(nowMs - 3 * DAY_MS),
      lastRunStatus: "succeeded",
      runCount: 22,
    }),
    task({
      id: "fx-task-hook",
      title: "PR review webhook",
      schedule: "On webhook",
      runnable: false,
      lastRunAt: iso(nowMs - 26 * HOUR_MS),
      lastRunStatus: "succeeded",
      runCount: 7,
    }),
  ];
}

export const fixturePulseUsage: PulseUsage = {
  status: "ready",
  today: { costUsd: 12.4, totalTokens: 3_240_000 },
  week: { costUsd: 81.15, totalTokens: 24_600_000, sessions: 63 },
  providers: [
    { id: "claude", label: "Claude Code", costUsd: 70.1, totalTokens: 20_100_000 },
    { id: "codex", label: "Codex", costUsd: 11.05, totalTokens: 4_500_000 },
  ],
  limits: [
    {
      id: "claudeAgent",
      label: "Claude",
      windows: [
        { id: "session", label: "Session", remainingPercent: 62, resets: "resets in 2h 10m" },
        { id: "weekly", label: "Weekly", remainingPercent: 18, resets: "resets in 3d" },
      ],
    },
    {
      id: "codex",
      label: "Codex",
      windows: [
        { id: "5h", label: "5 hours", remainingPercent: 91, resets: "resets in 4h" },
        { id: "weekly", label: "Weekly", remainingPercent: 74, resets: "resets in 5d" },
      ],
    },
  ],
};

/** Run now for sample tasks: answers after a moment and starts nothing. */
export const fixtureRunTask: RunTaskNow = () =>
  new Promise((resolve) => {
    window.setTimeout(() => resolve({ ok: true }), 400);
  });
