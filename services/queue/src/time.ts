// All queue dates use the profile zone, regardless of the Docker host clock.
export const TIME_ZONE = process.env.ATELIER_TIME_ZONE?.trim() || "UTC";
export const DAY_MS = 24 * 60 * 60 * 1000;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;
const LOCAL_DATETIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

const partsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function localParts(ms: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of partsFormatter.formatToParts(new Date(ms))) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return out;
}

/** Local calendar date (YYYY-MM-DD) of an instant. */
export function localDate(ms: number): string {
  const p = localParts(ms);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** UTC instant of 00:00 in the configured zone on the local calendar day of `ms` ("today" for counts). */
export function localDayStartMs(ms: number): number {
  const [y, m, d] = localDate(ms).split("-").map(Number);
  return localWallToUtc(y, m, d, 0, 0);
}

/** Shift a YYYY-MM-DD date by whole days. */
export function addDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + days * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

/** UTC instant for a local wall-clock time (handles DST by re-checking the offset). */
export function localWallToUtc(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s = 0,
): number {
  const wallAsUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  let guess = wallAsUtc;
  for (let i = 0; i < 2; i++) {
    const p = localParts(guess);
    const seen = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += wallAsUtc - seen;
  }
  return guess;
}

export type Deadline = { kind: "date"; date: string } | { kind: "instant"; ms: number };

/**
 * Parse a deadline. Date-only values stay dates (due by end of that local
 * day). Datetimes without an offset are read as local wall time.
 */
export function parseDeadline(value: string): Deadline | null {
  const v = value.trim();
  if (DATE_ONLY.test(v)) {
    return Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? null : { kind: "date", date: v };
  }
  if (HAS_OFFSET.test(v)) {
    const ms = Date.parse(v);
    return Number.isNaN(ms) ? null : { kind: "instant", ms };
  }
  const m = LOCAL_DATETIME.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  return { kind: "instant", ms: localWallToUtc(+y, +mo, +d, +h, +mi, s ? +s : 0) };
}

/** Start of a "since" filter: the instant given, or 00:00 on a date in the configured zone. */
export function sinceMs(value: string): number | null {
  const d = parseDeadline(value);
  if (!d) return null;
  if (d.kind === "instant") return d.ms;
  const [y, mo, day] = d.date.split("-").map(Number);
  return localWallToUtc(y, mo, day, 0, 0);
}

/** Storage form: date-only stays as given, instants become ISO UTC. */
export function normalizeDeadline(value: string): string | null {
  const d = parseDeadline(value);
  if (!d) return null;
  return d.kind === "date" ? d.date : new Date(d.ms).toISOString();
}

/** Sort key in ms: a date-only deadline counts as the end of that local day. */
export function deadlineSortMs(value: string | null): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const d = parseDeadline(value);
  if (!d) return Number.POSITIVE_INFINITY;
  if (d.kind === "instant") return d.ms;
  const [y, mo, day] = d.date.split("-").map(Number);
  return localWallToUtc(y, mo, day, 23, 59, 59);
}

export function isoNow(ms: number): string {
  return new Date(ms).toISOString();
}
