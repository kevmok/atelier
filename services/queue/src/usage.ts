// What the user opens and clicks in Atelier: written by the app (POST /usage), read when someone
// asks how Home is used (GET /usage). Names and card ids only. A name or detail with spaces is
// refused, so a title, a message or a file name can never end up in here.

import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { instant } from "./sweeps.ts";
import { DAY_MS, isoNow, sinceMs } from "./time.ts";
import { asObject, bad, optNumber, optString } from "./validate.ts";

export interface UsageEvent {
  at: string;
  name: string;
  card_id: string | null;
  detail: string | null;
  /** How long it lasted, for a view that closed. */
  ms: number | null;
}

type Row = Record<string, SQLInputValue>;

const NAME = /^[a-z][a-z0-9_.-]{0,59}$/;
const DETAIL = /^[\w.-]{1,60}$/;
const MAX_EVENTS = 200;

export function createUsageLog(opts: { db: DatabaseSync; now: () => number }) {
  const { db, now } = opts;
  const insert = db.prepare(
    "INSERT INTO usage_log (at, name, card_id, detail, ms) VALUES (:at, :name, :card_id, :detail, :ms)",
  );

  function logUsage(body: unknown): { stored: number } {
    const { events } = asObject(body);
    if (!Array.isArray(events)) throw bad("events must be an array");
    if (events.length > MAX_EVENTS) throw bad(`events has more than ${MAX_EVENTS} items`);
    const t = now();
    // All checked before any is stored, so a refused batch leaves nothing behind.
    const rows = events.map((raw) => {
      const o = asObject(raw, "event");
      const name = optString(o, "name", 60);
      if (!name || !NAME.test(name)) throw bad("name must be lowercase letters, digits, . _ or -");
      const detail = optString(o, "detail", 60) ?? null;
      if (detail !== null && !DETAIL.test(detail))
        throw bad("detail must be letters, digits, . _ or -, without spaces");
      const cardId = optString(o, "card_id", 300) ?? null;
      if (cardId !== null && /\s/.test(cardId)) throw bad("card_id must not have spaces");
      return {
        // A wrong clock must not put an event in the future.
        at: isoNow(Math.min(instant(o, "at") ?? t, t)),
        name,
        card_id: cardId,
        detail,
        ms: optNumber(o, "ms", 0, DAY_MS) ?? null,
      };
    });
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows)
        insert.run({ ...row, ms: row.ms === null ? null : Math.round(row.ms) });
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return { stored: rows.length };
  }

  /** Counts by name and detail, most used first, then the newest events. Default: 14 days. */
  function getUsage(q: { since?: string | null; limit?: number }) {
    const since = q.since ? sinceMs(q.since) : now() - 14 * DAY_MS;
    if (since === null) throw bad("since must be YYYY-MM-DD or an ISO datetime");
    const from = isoNow(since);
    const limit = Math.min(Math.max(q.limit ?? 100, 1), 1000);
    const counts = db
      .prepare(
        `SELECT name, detail, COUNT(*) AS count, SUM(ms) AS ms, MAX(at) AS last_at
         FROM usage_log WHERE at >= ? GROUP BY name, detail ORDER BY count DESC, name, detail`,
      )
      .all(from) as Row[];
    const events = db
      .prepare(
        "SELECT at, name, card_id, detail, ms FROM usage_log WHERE at >= ? ORDER BY at DESC, id DESC LIMIT ?",
      )
      .all(from, limit) as Row[];
    return {
      since: from,
      counts: counts.map((r) => ({ ...r })),
      events: events.map((r) => ({ ...r }) as unknown as UsageEvent),
    };
  }

  return { logUsage, getUsage };
}
