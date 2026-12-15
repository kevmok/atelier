// Atelier-wide settings: GET /settings and PATCH /settings. Each known key has
// a default and a check. A key that is unset has no row and reads as its
// default; setting it to null deletes the row. Unknown keys are refused, so a
// typo never lands as a silent no-op.

import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { isoNow } from "./time.ts";
import { HttpError, asObject, bad } from "./validate.ts";

export interface Settings {
  /** The user's always-on assistant thread ("Desk"): Home's Ask box and the sidebar button open it. */
  desk_thread_id: string | null;
}
type Key = keyof Settings;

const DEFAULTS: Settings = { desk_thread_id: null };
export const SETTING_KEYS = Object.keys(DEFAULTS) as Key[];
const MAX_THREAD_ID = 300;

/** The stored value for each key, or null to clear it. Throws 400 on a bad value. */
const CHECKS: { [K in Key]: (v: unknown) => Settings[K] } = {
  desk_thread_id: (v) => {
    if (v === null) return null;
    if (typeof v !== "string") throw bad("desk_thread_id must be a string, or null to clear");
    const t = v.trim();
    if (!t) throw bad("desk_thread_id cannot be empty; send null to clear");
    if (t.length > MAX_THREAD_ID)
      throw bad(`desk_thread_id is longer than ${MAX_THREAD_ID} characters`);
    return t;
  },
};

const isKey = (k: string): k is Key => (SETTING_KEYS as string[]).includes(k);

type Row = Record<string, SQLInputValue>;

export function createSettings(opts: {
  db: DatabaseSync;
  now: () => number;
  emit: (event: string, data: Record<string, unknown>) => void;
  tx: <T>(fn: () => T) => T;
}) {
  const { db, now, emit, tx } = opts;
  const upsert = db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  const remove = db.prepare("DELETE FROM settings WHERE key = ?");

  function read(): Settings {
    const out: Settings = { ...DEFAULTS };
    for (const r of db.prepare("SELECT key, value FROM settings").all() as Row[]) {
      const key = r.key as string;
      if (!isKey(key)) continue;
      try {
        out[key] = CHECKS[key](JSON.parse(r.value as string));
      } catch {
        // A row this version cannot read keeps the default.
      }
    }
    return out;
  }

  function getSettings(): { settings: Settings } {
    return { settings: read() };
  }

  /** Absent keys stay as they are; null clears. Returns the full settings, like GET. */
  function patchSettings(body: unknown): { settings: Settings } {
    const o = asObject(body);
    const unknown = Object.keys(o).filter((k) => !isKey(k));
    if (unknown.length)
      throw new HttpError(400, "bad_request", `unknown setting: ${unknown.join(", ")}`, {
        unknown,
        allowed: SETTING_KEYS,
      });
    const next: Partial<Settings> = {};
    for (const key of SETTING_KEYS) if (key in o) next[key] = CHECKS[key](o[key]);
    return tx(() => {
      const before = read();
      const t = isoNow(now());
      for (const [key, value] of Object.entries(next)) {
        if (value === null) remove.run(key);
        else upsert.run(key, JSON.stringify(value), t);
      }
      const settings = read();
      if (JSON.stringify(settings) !== JSON.stringify(before))
        emit("settings.updated", { settings });
      return { settings };
    });
  }

  return { getSettings, patchSettings };
}
