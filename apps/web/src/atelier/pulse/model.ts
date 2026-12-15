// The queue server's `GET /pulse` (services/queue). The endpoint is newer than this page and comes
// from another process, so every field is read on its own and a missing one stays null (unknown).

const SWEEP_STATUSES = ["ok", "error", "skipped"] as const;
export type SweepStatus = (typeof SWEEP_STATUSES)[number];

export const SWEEP_COUNT_KEYS = [
  "created",
  "updated",
  "resolved",
  "suppressed",
  "rejected",
  "skipped_like_dismissed",
] as const;
export type SweepCountKey = (typeof SWEEP_COUNT_KEYS)[number];
export type SweepCounts = Readonly<Record<SweepCountKey, number | null>>;

export interface SweepRun {
  readonly id: string;
  readonly started_at: string | null;
  readonly finished_at: string | null;
  readonly status: SweepStatus | null;
  readonly counts: SweepCounts;
  readonly note: string | null;
  readonly thread_id: string | null;
}

export interface PulseService {
  readonly name: string;
  /** Null when the server did not say. */
  readonly ok: boolean | null;
  readonly latency_ms: number | null;
  readonly detail: string | null;
  readonly url: string | null;
}

export interface PulseSweep {
  /** Null when the sweep has never run. */
  readonly last_run: SweepRun | null;
  readonly recent: ReadonlyArray<SweepRun>;
}

export interface PulseQueue {
  readonly open: number | null;
  /** Open cards per kind, as the server listed them. */
  readonly by_kind: ReadonlyArray<{ readonly kind: string; readonly count: number }>;
  readonly resolved_today: number | null;
  readonly dismissed_today: number | null;
}

export interface PulseSnapshot {
  readonly generated_at: string | null;
  /** Null when the server sent no services list. */
  readonly services: ReadonlyArray<PulseService> | null;
  /** Null when the server sent no sweep section. */
  readonly sweep: PulseSweep | null;
  /** Null when the server sent no queue section. */
  readonly queue: PulseQueue | null;
}

type Raw = Record<string, unknown>;

function record(value: unknown): Raw | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Raw)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function isSweepStatus(value: unknown): value is SweepStatus {
  return typeof value === "string" && (SWEEP_STATUSES as ReadonlyArray<string>).includes(value);
}

function parseSweepRun(raw: unknown): SweepRun | null {
  const r = record(raw);
  if (r === null) return null;
  const startedAt = text(r.started_at);
  const id = text(r.id) ?? (typeof r.id === "number" ? String(r.id) : null) ?? startedAt;
  if (id === null) return null;
  const counts = record(r.counts);
  return {
    id,
    started_at: startedAt,
    finished_at: text(r.finished_at),
    status: isSweepStatus(r.status) ? r.status : null,
    counts: Object.fromEntries(
      SWEEP_COUNT_KEYS.map((key) => [key, counts === null ? null : count(counts[key])]),
    ) as Record<SweepCountKey, number | null>,
    note: text(r.note),
    thread_id: text(r.thread_id),
  };
}

function parseService(raw: unknown): PulseService | null {
  const r = record(raw);
  const name = r === null ? null : text(r.name);
  if (r === null || name === null) return null;
  // Older queue builds only flag the failed dependency in the detail.
  const degraded = name === "mcp" && /queue unreachable|\b0 tools\b/i.test(text(r.detail) ?? "");
  return {
    name,
    ok: degraded ? false : typeof r.ok === "boolean" ? r.ok : null,
    latency_ms: count(r.latency_ms),
    detail: text(r.detail),
    url: text(r.url),
  };
}

function startedMs(run: SweepRun): number {
  const ms = run.started_at === null ? Number.NaN : Date.parse(run.started_at);
  return Number.isNaN(ms) ? 0 : ms;
}

function parseSweep(raw: unknown): PulseSweep | null {
  const r = record(raw);
  if (r === null) return null;
  const recent = (
    Array.isArray(r.recent) ? r.recent.flatMap((run) => parseSweepRun(run) ?? []) : []
  )
    // Newest first, whatever order the server used; runs without a start time go last.
    .toSorted((a, b) => startedMs(b) - startedMs(a));
  return { last_run: parseSweepRun(r.last_run) ?? recent[0] ?? null, recent };
}

function parseQueue(raw: unknown): PulseQueue | null {
  const r = record(raw);
  if (r === null) return null;
  const byKind = record(r.by_kind);
  return {
    open: count(r.open),
    by_kind:
      byKind === null
        ? []
        : Object.entries(byKind).flatMap(([kind, value]) => {
            const n = count(value);
            return n === null ? [] : [{ kind, count: n }];
          }),
    resolved_today: count(r.resolved_today),
    dismissed_today: count(r.dismissed_today),
  };
}

/** Null only when the body is not an object at all; any part it lacks is null inside. */
export function parsePulse(raw: unknown): PulseSnapshot | null {
  const r = record(raw);
  if (r === null) return null;
  return {
    generated_at: text(r.generated_at),
    services: Array.isArray(r.services) ? r.services.flatMap((s) => parseService(s) ?? []) : null,
    sweep: parseSweep(r.sweep),
    queue: parseQueue(r.queue),
  };
}
