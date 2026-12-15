// Keep date-only and offset-less deadlines in the same time zone as the queue server.
import { profile } from "../profile";
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;
const LOCAL_DATETIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const partsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: profile.timeZone,
  hourCycle: "h23",
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

interface ProfileParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  /** 0 = Sunday. */
  readonly weekday: number;
}

export function profileParts(ms: number): ProfileParts {
  const out: Record<string, string> = {};
  for (const part of partsFormatter.formatToParts(new Date(ms))) {
    if (part.type !== "literal") out[part.type] = part.value;
  }
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour),
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: WEEKDAYS.indexOf(out.weekday as (typeof WEEKDAYS)[number]),
  };
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function centralDate(ms: number): string {
  const p = profileParts(ms);
  return isoDate(p.year, p.month, p.day);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** UTC instant of a profile wall-clock time; re-checks the offset so DST days land right. */
function wallToUtc(date: string, hour: number, minute = 0, second = 0): number {
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  const wallAsUtc = Date.UTC(y, mo - 1, d, hour, minute, second);
  let guess = wallAsUtc;
  for (let i = 0; i < 2; i++) {
    const p = profileParts(guess);
    guess += wallAsUtc - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  }
  return guess;
}

type Deadline = { kind: "date"; date: string } | { kind: "instant"; ms: number };

/** Date-only stays a date (due by the end of that day). Offset-less times use the profile time zone. */
function parseDeadline(value: string): Deadline | null {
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
  return {
    kind: "instant",
    ms: wallToUtc(`${y}-${mo}-${d}`, Number(h), Number(mi), s ? Number(s) : 0),
  };
}

/** The server's sort key: a date-only deadline counts as 23:59:59 in the profile time zone. */
export function deadlineSortMs(value: string | null): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const d = parseDeadline(value);
  if (!d) return Number.POSITIVE_INFINITY;
  return d.kind === "instant" ? d.ms : wallToUtc(d.date, 23, 59, 59);
}

/** "3pm", "9:30am": compact wall time. */
function compactTime(ms: number): string {
  const { hour, minute } = profileParts(ms);
  const suffix = hour < 12 ? "am" : "pm";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0 ? `${h12}${suffix}` : `${h12}:${String(minute).padStart(2, "0")}${suffix}`;
}

const shortDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});

export type DeadlineDay = "today" | "tomorrow" | "yesterday" | "weekday" | "date";

export interface DeadlineInfo {
  /** How to name the day, relative to today in the profile time zone. */
  readonly day: DeadlineDay;
  /** "Fri" for `weekday`, "Dec 18" for `date`; empty otherwise. */
  readonly dayName: string;
  /** Profile wall time for a datetime deadline; null for a date-only one. */
  readonly time: string | null;
  readonly overdue: boolean;
  /** Due within 3 hours, or today: worth a warning tone. */
  readonly soon: boolean;
}

/** What the deadline chip says, in the profile time zone. Null when there is no readable deadline. */
export function describeDeadline(value: string | null, nowMs: number): DeadlineInfo | null {
  if (!value) return null;
  const d = parseDeadline(value);
  if (!d) return null;
  const date = d.kind === "date" ? d.date : centralDate(d.ms);
  const dueMs = d.kind === "instant" ? d.ms : wallToUtc(d.date, 23, 59, 59);
  const offset = daysBetween(centralDate(nowMs), date);
  const day: DeadlineDay =
    offset === 0
      ? "today"
      : offset === 1
        ? "tomorrow"
        : offset === -1
          ? "yesterday"
          : Math.abs(offset) < 7
            ? "weekday"
            : "date";
  const dayName =
    day === "weekday"
      ? WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]!
      : day === "date"
        ? shortDateFormatter.format(new Date(`${date}T12:00:00Z`))
        : "";
  const overdue = dueMs < nowMs;
  return {
    day,
    dayName,
    time: d.kind === "instant" ? compactTime(d.ms) : null,
    overdue,
    soon: !overdue && (offset === 0 || dueMs - nowMs <= 3 * HOUR_MS),
  };
}

export interface SnoozeTargets {
  readonly inAnHour: string;
  /** Start of work tomorrow. */
  readonly tomorrowMorning: string;
  /** Start of work on the next Monday after today (a week out when today is Monday). */
  readonly nextMonday: string;
}

export const workdayStartLabel = `${profile.workdayStart % 12 || 12}${profile.workdayStart < 12 ? "am" : "pm"}`;

/** The snooze menu's `until` values, as ISO instants. */
export function snoozeTargets(nowMs: number): SnoozeTargets {
  const today = centralDate(nowMs);
  const weekday = profileParts(nowMs).weekday;
  const toMonday = (8 - weekday) % 7 || 7;
  return {
    inAnHour: new Date(nowMs + HOUR_MS).toISOString(),
    tomorrowMorning: new Date(wallToUtc(addDays(today, 1), profile.workdayStart)).toISOString(),
    nextMonday: new Date(wallToUtc(addDays(today, toMonday), profile.workdayStart)).toISOString(),
  };
}
