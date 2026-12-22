import { profile } from "../profile";
import type { QueueCard } from "../queue/model";
import { addDays, centralDate, profileParts } from "../queue/time.logic";

/** The workday before today, so Monday still shows what closed on Friday. */
export function closedSince(now: number, workdays: readonly number[] = profile.workdays): string {
  const { weekday } = profileParts(now);
  for (let back = 1; back < 7; back++) {
    if (workdays.length === 0 || workdays.includes((weekday + 7 - back) % 7))
      return addDays(centralDate(now), -back);
  }
  return addDays(centralDate(now), -7);
}

/** Cards agents closed since then, newest first. */
export function recentlyClosed(
  closed: ReadonlyArray<QueueCard>,
  now: number,
  workdays?: readonly number[],
): ReadonlyArray<QueueCard> {
  const since = closedSince(now, workdays);
  return closed.filter(
    ({ resolved_at }) => resolved_at !== null && centralDate(Date.parse(resolved_at)) >= since,
  );
}
