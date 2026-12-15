// Meeting recaps the sweep stores per Space in the queue server (`GET /spaces/:id/meetings`,
// `Meeting` in services/queue/src/store.ts). No React here.

import { profile } from "../../profile";
import { deadlineSortMs } from "../../queue/time.logic";

export interface SpaceMeeting {
  readonly id: number;
  readonly title: string;
  /** `YYYY-MM-DD`, an ISO datetime, or an offset-less datetime the queue reads in the profile time zone. */
  readonly date: string;
  readonly recap: string | null;
  readonly decisions: ReadonlyArray<string>;
  readonly link: string | null;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function readMeeting(raw: unknown): SpaceMeeting | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { id, title, date, recap, decisions, link } = raw as Record<string, unknown>;
  if (typeof id !== "number" || typeof title !== "string" || typeof date !== "string") return null;
  return {
    id,
    title,
    date,
    recap: typeof recap === "string" && recap.trim() !== "" ? recap : null,
    // Unique, so each decision can key its own row.
    decisions: Array.isArray(decisions)
      ? [
          ...new Set(
            decisions.filter(
              (item): item is string => typeof item === "string" && item.trim() !== "",
            ),
          ),
        ]
      : [],
    link: typeof link === "string" && link.trim() !== "" ? link : null,
  };
}

/** `{ meetings: [...] }` from the queue, newest first; null when the body is not that shape. */
export function readMeetingList(body: unknown): ReadonlyArray<SpaceMeeting> | null {
  const meetings = (body as { meetings?: unknown } | null)?.meetings;
  if (!Array.isArray(meetings)) return null;
  return sortMeetingsNewestFirst(
    meetings.flatMap((raw) => {
      const meeting = readMeeting(raw);
      return meeting === null ? [] : [meeting];
    }),
  );
}

/**
 * The queue sorts by the date string, which puts `2026-12-10` after `2026-12-10T09:00`; this
 * sorts by when the meeting happened. A date-only meeting counts as the end of its calendar day,
 * as the queue reads dates, and ties go to the one stored last.
 */
export function sortMeetingsNewestFirst(
  meetings: ReadonlyArray<SpaceMeeting>,
): ReadonlyArray<SpaceMeeting> {
  const at = (meeting: SpaceMeeting) => {
    const ms = deadlineSortMs(meeting.date);
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
  };
  return meetings.toSorted((left, right) => at(right) - at(left) || right.id - left.id);
}

function profileYear(ms: number): number {
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone: profile.timeZone, year: "numeric" }).format(ms),
  );
}

/**
 * When the meeting was, in the profile time zone:
 * "Thu, Dec 10, 2:30 PM CST", or "Thu, Dec 10" for a date-only meeting. The year shows only when
 * it is not this year. An unreadable date comes back as written.
 */
export function formatMeetingDate(date: string, nowMs: number, locale?: string): string {
  const value = date.trim();
  const thisYear = profileYear(nowMs);
  if (DATE_ONLY.test(value)) {
    const noonUtc = Date.parse(`${value}T12:00:00Z`);
    if (Number.isNaN(noonUtc)) return date;
    return new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      weekday: "short",
      month: "short",
      day: "numeric",
      ...(Number(value.slice(0, 4)) === thisYear ? {} : { year: "numeric" }),
    }).format(noonUtc);
  }
  const ms = deadlineSortMs(value);
  if (!Number.isFinite(ms)) return date;
  return new Intl.DateTimeFormat(locale, {
    timeZone: profile.timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(profileYear(ms) === thisYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(ms);
}

/** "notes.example.com" for a link's button; null when the link is not an http(s) URL. */
export function meetingLinkHost(link: string): string | null {
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export interface MeetingDecision {
  /** Who owns it, when the recap names one: "Alex: send the IT report" or "Send it (Alex)". */
  readonly person: string | null;
  readonly text: string;
}

// One to three capitalized words, like a first name or "Alex Doe".
const NAME = String.raw`\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2}`;
const OWNER_FIRST = new RegExp(String.raw`^(${NAME})\s*[:：]\s+(.+)$`, "u");
// An em or en dash before a trailing name, written as escapes.
const DASH = "[\\u2014\\u2013]";
const OWNER_LAST = new RegExp(
  String.raw`^(.+?)\s*(?:\((${NAME})\)|` + DASH + String.raw`\s*(${NAME}))$`,
  "u",
);
// Prefixes that read like a name but label the decision instead.
const NOT_PEOPLE = new Set([
  "Decision",
  "Decided",
  "Note",
  "Next",
  "Action",
  "Todo",
  "TODO",
  "Owner",
]);

/** A decision line split into its owner and what was decided. */
export function meetingDecision(line: string): MeetingDecision {
  const text = line.trim();
  const first = OWNER_FIRST.exec(text);
  if (first && !NOT_PEOPLE.has(first[1]!)) return { person: first[1]!, text: first[2]! };
  const last = OWNER_LAST.exec(text);
  const person = last?.[2] ?? last?.[3];
  if (last && person && !NOT_PEOPLE.has(person)) return { person, text: last[1]! };
  return { person: null, text };
}
