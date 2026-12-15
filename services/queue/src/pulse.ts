// GET /pulse: one call for the Pulse page. Service checks (the MCP server and
// any configured uptime targets) run in parallel with short timeouts and are
// cached for about 30 s, so the page can poll cheaply. Queue counts and the
// sweep log are read fresh on every call.

import { readFileSync } from "node:fs";
import type { Store } from "./store.ts";
import type { SweepRun } from "./sweeps.ts";
import { isoNow } from "./time.ts";

export interface ServiceCheck {
  name: string;
  ok: boolean;
  latency_ms: number;
  detail: string;
  url?: string;
}

export interface PulseTarget {
  name: string;
  url: string;
  timeout_ms?: number;
}

export interface PulseOptions {
  /** Base URL of the MCP server (http://mcp:4411 in compose). null skips the check. */
  mcpUrl?: string | null;
  /** Extra uptime targets (PULSE_TARGETS, a JSON array). */
  targets?: PulseTarget[];
  /** JSON file with more targets (PULSE_TARGETS_FILE). Re-read on every refresh. */
  targetsFile?: string | null;
  /** How long service checks are reused. Default 30 s. */
  cacheMs?: number;
  /** Per-check timeout. Default 2500 ms (MCP: 1500 ms). */
  timeoutMs?: number;
}

export interface Pulse {
  generated_at: string;
  services: ServiceCheck[];
  sweep: { last_run: SweepRun | null; recent: SweepRun[] };
  queue: ReturnType<Store["queueStats"]>;
}

const RECENT_RUNS = 10;

/** Parse targets from JSON text: an array, or {"targets": [...]}. Throws with a reason. */
export function parseTargets(text: string): PulseTarget[] {
  const raw = JSON.parse(text) as unknown;
  const list = Array.isArray(raw) ? raw : (raw as { targets?: unknown })?.targets;
  if (!Array.isArray(list)) throw new Error("expected a JSON array of {name, url}");
  return list.map((t, i) => {
    const o = t as Record<string, unknown>;
    if (typeof o?.name !== "string" || !o.name.trim()) throw new Error(`target ${i}: name missing`);
    if (typeof o.url !== "string" || !/^https?:\/\//.test(o.url))
      throw new Error(`target ${i}: url must be http(s)`);
    const timeout = typeof o.timeout_ms === "number" ? o.timeout_ms : undefined;
    return { name: o.name.trim(), url: o.url, ...(timeout ? { timeout_ms: timeout } : {}) };
  });
}

function failDetail(err: unknown, timeoutMs: number): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string } };
  if (e?.name === "TimeoutError" || e?.name === "AbortError")
    return `timed out after ${timeoutMs} ms`;
  return `unreachable (${e?.cause?.code ?? e?.message ?? "error"})`;
}

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t0 = performance.now();
  const out = await fn();
  return [out, Math.round(performance.now() - t0)];
}

async function checkMcp(base: string, timeoutMs: number): Promise<ServiceCheck> {
  const t0 = performance.now();
  try {
    const [res, ms] = await timed(() =>
      fetch(`${base.replace(/\/+$/, "")}/health`, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      }),
    );
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      tools?: number;
      queue?: string;
    };
    const ok =
      res.ok &&
      body.ok === true &&
      body.queue === "ok" &&
      typeof body.tools === "number" &&
      Number.isInteger(body.tools) &&
      body.tools > 0;
    const parts: string[] = [];
    if (!res.ok) parts.push(`HTTP ${res.status}`);
    if (typeof body.tools === "number") parts.push(`${body.tools} tools`);
    if (body.queue !== "ok") parts.push(`queue ${body.queue ?? "unknown"}`);
    if (typeof body.tools !== "number") parts.push("tool count missing");
    return {
      name: "mcp",
      ok,
      latency_ms: ms,
      detail: parts.join(", ") || (ok ? "ok" : "unhealthy"),
    };
  } catch (err) {
    return {
      name: "mcp",
      ok: false,
      latency_ms: Math.round(performance.now() - t0),
      detail: failDetail(err, timeoutMs),
    };
  }
}

/** Up = any HTTP answer below 500 (a sign-in page or 401 still means the site is up). */
async function checkTarget(t: PulseTarget, timeoutMs: number): Promise<ServiceCheck> {
  const limit = t.timeout_ms ?? timeoutMs;
  const t0 = performance.now();
  try {
    const [res, ms] = await timed(() =>
      fetch(t.url, { redirect: "manual", signal: AbortSignal.timeout(limit) }),
    );
    await res.body?.cancel().catch(() => {});
    return {
      name: t.name,
      ok: res.status < 500,
      latency_ms: ms,
      detail: `HTTP ${res.status}`,
      url: t.url,
    };
  } catch (err) {
    return {
      name: t.name,
      ok: false,
      latency_ms: Math.round(performance.now() - t0),
      detail: failDetail(err, limit),
      url: t.url,
    };
  }
}

export function createPulse(store: Store, opts: PulseOptions, now: () => number) {
  const cacheMs = opts.cacheMs ?? 30_000;
  const timeoutMs = opts.timeoutMs ?? 2500;
  let cache: { at: number; checks: ServiceCheck[] } | null = null;
  let inflight: Promise<ServiceCheck[]> | null = null;

  function targets(): { list: PulseTarget[]; errors: ServiceCheck[] } {
    const list = [...(opts.targets ?? [])];
    const errors: ServiceCheck[] = [];
    if (opts.targetsFile) {
      try {
        list.push(...parseTargets(readFileSync(opts.targetsFile, "utf8")));
      } catch (err) {
        // A fresh install has no private targets file. Surface malformed or unreadable files.
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return { list, errors };
        errors.push({
          name: "pulse-targets",
          ok: false,
          latency_ms: 0,
          detail: `could not read ${opts.targetsFile}: ${(err as Error).message}`,
        });
      }
    }
    return { list, errors };
  }

  async function runChecks(): Promise<ServiceCheck[]> {
    const { list, errors } = targets();
    const checks = await Promise.all([
      ...(opts.mcpUrl ? [checkMcp(opts.mcpUrl, Math.min(timeoutMs, 1500))] : []),
      ...list.map((t) => checkTarget(t, timeoutMs)),
    ]);
    return [...checks, ...errors];
  }

  /** Cached for cacheMs; concurrent callers share one refresh. */
  function remoteChecks(): Promise<ServiceCheck[]> {
    if (cache && Date.now() - cache.at < cacheMs) return Promise.resolve(cache.checks);
    inflight ??= runChecks()
      .then((checks) => {
        cache = { at: Date.now(), checks };
        return checks;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  async function get(): Promise<Pulse> {
    const remote = remoteChecks();
    let queue: Pulse["queue"];
    let self: ServiceCheck;
    const t0 = performance.now();
    try {
      queue = store.queueStats();
      self = {
        name: "queue",
        ok: true,
        latency_ms: Math.round(performance.now() - t0),
        detail: `${queue.open} open card${queue.open === 1 ? "" : "s"}`,
      };
    } catch (err) {
      queue = {
        open: 0,
        by_kind: {} as Pulse["queue"]["by_kind"],
        resolved_today: 0,
        dismissed_today: 0,
      };
      self = {
        name: "queue",
        ok: false,
        latency_ms: Math.round(performance.now() - t0),
        detail: `database error: ${(err as Error).message}`,
      };
    }
    const recent = store.listSweepRuns({ limit: RECENT_RUNS }).runs;
    return {
      generated_at: isoNow(now()),
      services: [self, ...(await remote)],
      sweep: { last_run: recent[0] ?? null, recent },
      queue,
    };
  }

  return { get };
}
