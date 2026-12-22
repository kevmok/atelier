// The whole day as one list: what to do today, then the agents, then the rest by when it is due.
// Each part is ordered by due date, then by who is asking. A time limit leaves out what takes
// longer than the user has right now.

import { profile } from "../profile";
import { addDays, centralDate, deadlineSortMs, profileParts } from "../queue/time.logic";
import { hasDraft } from "./cardMeta.logic";
import { deadlineGroup, type HomeGroupId } from "./groups.logic";
import type { HomeCardItem } from "./HomeView";
import { inView, priority, type CardSection, type Day } from "./plan.logic";
import type { Sweep } from "./sweep.logic";

/** Minutes the user has, or null for the whole day. */
export type TimeLimit = 15 | 60 | null;
export const TIME_LIMITS: readonly TimeLimit[] = [15, 60, null];

const DAY_ORDER: readonly HomeGroupId[] = ["today", "agents", "week", "later", "none"];
/** Reading a ready draft and sending it. */
const DRAFT_MINUTES = 5;

/** How long a card takes, or undefined when nobody has said. */
export function cardMinutes(item: HomeCardItem, sweep: Sweep): number | undefined {
  if (!item.queue) return undefined;
  return (
    sweep.minutes?.[item.key] ??
    sweep.guide?.find((step) => step.card === item.key)?.minutes ??
    (hasDraft(item.queue) ? DRAFT_MINUTES : undefined)
  );
}

function dayGroup(item: HomeCardItem, day: Day, now: number): HomeGroupId {
  if (item.kind === "thread") return "agents";
  if (day.pins.includes(item.key)) return "today";
  const dated = deadlineGroup(item.deadline, now);
  switch (priority(item, day, now)) {
    case "blocked":
    case "review":
    case "late":
    case "urgent":
    case "follow":
    case "today":
      return "today";
    // Asked twice with a date can wait for its date.
    case "repeat":
      return dated === "none" ? "today" : dated;
    default:
      return dated;
  }
}

function byDueThenWho(day: Day) {
  const due = ({ key, deadline }: HomeCardItem) =>
    day.overdue.has(key) && deadline === null ? 0 : deadlineSortMs(deadline);
  return (a: HomeCardItem, b: HomeCardItem) => {
    const [first, second] = [due(a), due(b)];
    // Two cards with no date are both at infinity, which does not subtract.
    if (first !== second) return first < second ? -1 : 1;
    return (
      Number(day.optional.has(a.key)) - Number(day.optional.has(b.key)) ||
      Number(!a.queue?.from_person) - Number(!b.queue?.from_person) ||
      (b.queue?.score ?? 0) - (a.queue?.score ?? 0)
    );
  };
}

/** The day's sections in order, and how many cards the time limit leaves out. */
export function dayList(
  items: readonly HomeCardItem[],
  day: Day,
  now: number,
  limit: TimeLimit,
): { readonly sections: readonly CardSection[]; readonly hidden: number } {
  const rows = items.filter((item) => inView("needs", day, item.key));
  // A card nobody has timed always shows, so the limit can never lose it.
  const fits = rows.filter(
    (item) => limit === null || (cardMinutes(item, day.sweep) ?? 0) <= limit,
  );
  const groupOf = new Map(fits.map((item) => [item.key, dayGroup(item, day, now)]));
  return {
    sections: DAY_ORDER.flatMap((id): CardSection[] => {
      const found = fits.filter((item) => groupOf.get(item.key) === id);
      if (!found.length) return [];
      return [{ key: id, id, items: id === "agents" ? found : found.toSorted(byDueThenWho(day)) }];
    }),
    hidden: rows.length - fits.length,
  };
}

export interface DateChoices {
  readonly soon: { readonly name: "today" | "tomorrow" | "next-workday"; readonly date: string };
  readonly week: { readonly name: "this-week" | "next-week"; readonly date: string };
}

type Hours = Pick<typeof profile, "workdays" | "workdayEnd">;

/** The two dates offered for a card with none: the next chance to do it, and the week's last day. */
export function dateChoices(now: number, { workdays, workdayEnd }: Hours = profile): DateChoices {
  const today = centralDate(now);
  const { weekday, hour, minute } = profileParts(now);
  const works = (offset: number) =>
    workdays.length === 0 || workdays.includes((weekday + offset) % 7);
  let first = works(0) && hour + minute / 60 < workdayEnd ? 0 : 1;
  while (!works(first)) first += 1;
  // Weeks end on Saturday, so what is left of this one is `6 - weekday` days.
  const lastWorkday = (from: number, to: number) => {
    for (let offset = to; offset > from; offset--) if (works(offset)) return offset;
    return null;
  };
  const end = 6 - weekday;
  const thisWeek = lastWorkday(first, end);
  const week = thisWeek ?? lastWorkday(first, end + 7) ?? first + 7;
  return {
    soon: {
      name: first === 0 ? "today" : first === 1 ? "tomorrow" : "next-workday",
      date: addDays(today, first),
    },
    week: { name: thisWeek === null ? "next-week" : "this-week", date: addDays(today, week) },
  };
}

/** The choice to offer first for a card with no date. */
export function suggestedChoice(item: HomeCardItem, day: Day): "soon" | "week" | "drop" {
  if (day.optional.has(item.key)) return "drop";
  const minutes = cardMinutes(item, day.sweep);
  return minutes !== undefined && minutes <= 15 ? "soon" : "week";
}
