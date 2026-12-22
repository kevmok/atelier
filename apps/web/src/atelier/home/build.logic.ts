// "Build today": one piece of real work at the top of Home, and the open time today it fits into.

import { profile } from "../profile";
import { centralDate, profileParts } from "../queue/time.logic";
import type { HomeCardItem } from "./HomeView";
import type { Day } from "./plan.logic";
import type { BuildIdea } from "./sweep.logic";

/** Real work does not go stale over a weekend, unlike advice about who to answer first. */
const KEEP_MS = 4 * 24 * 60 * 60_000;
/** Shorter than this is not time to build in. */
const MIN_GAP_MINUTES = 45;
/** A call with no recorded end. */
const CALL_MS = 60 * 60_000;

/** The ideas still open, the one the user is on first. */
export function buildIdeas(
  items: readonly HomeCardItem[],
  day: Day,
  now: number,
  startedId: string | null,
): readonly BuildIdea[] {
  const written = Date.parse(day.sweep.buildAt ?? "");
  if (!Number.isFinite(written) || now - written > KEEP_MS) return [];
  const open = (day.sweep.build ?? []).filter(
    ({ card }) =>
      card === undefined || (items.some((item) => item.key === card) && !day.held.has(card)),
  );
  return open.toSorted((a, b) => Number(b.id === startedId) - Number(a.id === startedId));
}

export interface FreeTime {
  readonly start: number;
  readonly minutes: number;
  /** Free already. */
  readonly now: boolean;
  /** Nothing else is planned after it. */
  readonly rest: boolean;
}

type Hours = Pick<typeof profile, "workdays" | "workdayStart" | "workdayEnd">;

/** Today's first gap between calls that fits the work, or the longest one when none does. */
export function freeTime(
  meetings: Day["meetings"],
  now: number,
  needed: number | undefined,
  { workdays, workdayStart, workdayEnd }: Hours = profile,
): FreeTime | null {
  const { weekday, hour, minute } = profileParts(now);
  if (!workdays.includes(weekday)) return null;
  const midnight = now - (hour * 60 + minute) * 60_000 - (now % 60_000);
  const start = Math.max(now, midnight + workdayStart * 60 * 60_000);
  const end = midnight + workdayEnd * 60 * 60_000;
  const today = centralDate(now);
  const calls = meetings
    .filter((m) => m.choice?.go !== false && centralDate(Date.parse(m.start)) === today)
    .map((m) => {
      const from = Date.parse(m.start);
      return { from, to: m.end ? Date.parse(m.end) : from + CALL_MS };
    })
    .toSorted((a, b) => a.from - b.from);
  const gaps: FreeTime[] = [];
  let at = start;
  for (const call of [...calls, { from: end, to: end }]) {
    const minutes = Math.floor((Math.min(call.from, end) - at) / 60_000);
    if (minutes >= MIN_GAP_MINUTES)
      gaps.push({ start: at, minutes, now: at === now, rest: call.from >= end });
    at = Math.max(at, call.to);
  }
  const fits = needed === undefined ? undefined : gaps.find((gap) => gap.minutes >= needed);
  return fits ?? gaps.toSorted((a, b) => b.minutes - a.minutes || a.start - b.start)[0] ?? null;
}
