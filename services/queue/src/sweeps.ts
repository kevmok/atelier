// Sweep run log: one row per queue-sweep run, written by the sweep at the end
// of each run (POST /sweep-runs or the MCP tool log_sweep_run) and read by
// GET /sweep-runs and GET /pulse.

import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { isoNow, parseDeadline } from "./time.ts";
import { asObject, bad, optEnum, optString, type Json } from "./validate.ts";

export const SWEEP_STATUSES = ["ok", "error", "skipped"] as const;
export type SweepStatus = (typeof SWEEP_STATUSES)[number];

export const SWEEP_COUNT_KEYS = [
  "created",
  "updated",
  "suppressed",
  "rejected",
  "resolved",
  "skipped_like_dismissed",
] as const;
export type SweepCounts = Record<(typeof SWEEP_COUNT_KEYS)[number], number>;

export interface SweepRun {
  id: number;
  started_at: string;
  finished_at: string;
  status: SweepStatus;
  counts: SweepCounts;
  note: string | null;
  /** Present only when the run gave one. */
  thread_id?: string;
}

type Row = Record<string, SQLInputValue>;
const MAX_COUNT = 100_000;

function toRun(r: Row): SweepRun {
  const counts = {} as SweepCounts;
  for (const k of SWEEP_COUNT_KEYS) counts[k] = Number(r[k] ?? 0);
  const run: SweepRun = {
    id: Number(r.id),
    started_at: r.started_at as string,
    finished_at: r.finished_at as string,
    status: r.status as SweepStatus,
    counts,
    note: (r.note as string | null) ?? null,
  };
  if (r.thread_id) run.thread_id = r.thread_id as string;
  return run;
}

/** An ISO datetime; without an offset it uses the configured time zone. */
export function instant(o: Json, key: string): number | undefined {
  const raw = optString(o, key, 64);
  if (raw === undefined || raw === null) return undefined;
  const d = parseDeadline(raw);
  if (!d || d.kind !== "instant")
    throw bad(`${key} must be an ISO datetime (no offset = configured time zone)`);
  return d.ms;
}

export function createSweepLog(opts: {
  db: DatabaseSync;
  now: () => number;
  emit: (event: string, data: Record<string, unknown>) => void;
}) {
  const { db, now, emit } = opts;
  const insert = db.prepare(
    `INSERT INTO sweep_runs (started_at, finished_at, status, ${SWEEP_COUNT_KEYS.join(", ")}, note, thread_id, created_at)
     VALUES (:started_at, :finished_at, :status, ${SWEEP_COUNT_KEYS.map((k) => `:${k}`).join(", ")}, :note, :thread_id, :created_at)`,
  );

  function logSweepRun(body: unknown): { run: SweepRun; warnings?: string[] } {
    const o = asObject(body);
    const warnings = Object.keys(o)
      .filter(
        (k) => !["started_at", "finished_at", "status", "counts", "note", "thread_id"].includes(k),
      )
      .map((k) => `ignored unknown field: ${k}`);
    const t = now();
    const started = instant(o, "started_at");
    if (started === undefined) throw bad("started_at is required (ISO datetime)");
    const finished = instant(o, "finished_at") ?? t;
    if (finished < started) throw bad("finished_at is before started_at");
    const status = optEnum(o, "status", SWEEP_STATUSES);
    if (!status) throw bad(`status is required (one of ${SWEEP_STATUSES.join(", ")})`);

    const countsIn = asObject(o.counts, "counts");
    const counts = {} as SweepCounts;
    for (const k of SWEEP_COUNT_KEYS) {
      const v = countsIn[k];
      if (v === undefined || v === null) counts[k] = 0;
      else if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > MAX_COUNT)
        throw bad(`counts.${k} must be a whole number from 0 to ${MAX_COUNT}`);
      else counts[k] = v;
    }
    for (const k of Object.keys(countsIn))
      if (!(SWEEP_COUNT_KEYS as readonly string[]).includes(k))
        warnings.push(`ignored unknown count: ${k}`);

    const note = optString(o, "note", 4000);
    const threadId = optString(o, "thread_id", 300);
    const res = insert.run({
      started_at: isoNow(started),
      finished_at: isoNow(finished),
      status,
      ...counts,
      note: note?.trim() ?? null,
      thread_id: threadId?.trim() ?? null,
      created_at: isoNow(t),
    });
    const run = toRun(
      db.prepare("SELECT * FROM sweep_runs WHERE id = ?").get(res.lastInsertRowid) as Row,
    );
    emit("sweep.logged", { run });
    return { run, ...(warnings.length ? { warnings } : {}) };
  }

  /** Newest first (by started_at). */
  function listSweepRuns(q: { limit?: number } = {}): { runs: SweepRun[] } {
    const limit = Math.min(Math.max(q.limit ?? 20, 1), 200);
    const rows = db
      .prepare("SELECT * FROM sweep_runs ORDER BY started_at DESC, id DESC LIMIT ?")
      .all(limit) as Row[];
    return { runs: rows.map(toRun) };
  }

  return { logSweepRun, listSweepRuns };
}
