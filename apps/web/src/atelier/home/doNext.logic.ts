import { profile } from "../profile";
import { centralDate, profileParts } from "../queue/time.logic";
import { hasDraft } from "./cardMeta.logic";
import type { HomeCardItem } from "./HomeView";
import type { Day } from "./plan.logic";
import type { GuideItem, Meeting } from "./sweep.logic";

export type NextTarget =
  | { readonly kind: "card"; readonly item: HomeCardItem; readonly draft: boolean }
  | { readonly kind: "meeting"; readonly event: Meeting }
  | { readonly kind: "none" };
export type NextStep = GuideItem & { readonly target: NextTarget };

const STALE_MS = 3 * 60 * 60_000;

/** Advice is for today only, and during work hours it goes off after three hours. */
export function isFresh(
  at: string | undefined,
  now: number,
  schedule: Pick<typeof profile, "workdays" | "workdayStart" | "workdayEnd"> = profile,
) {
  const written = at ? Date.parse(at) : Number.NaN;
  if (!Number.isFinite(written) || centralDate(written) !== centralDate(now)) return false;
  const { weekday, hour, minute } = profileParts(now);
  const time = hour + minute / 60;
  const working =
    schedule.workdays.includes(weekday) &&
    time >= schedule.workdayStart &&
    time < schedule.workdayEnd;
  return !working || now - written <= STALE_MS;
}

/** The items still worth doing: the card is open, the call has not ended, nobody else has it. */
export function openSteps(items: readonly HomeCardItem[], day: Day): readonly NextStep[] {
  // Put on hold, or handed to a person or an agent, after the advice was written.
  const passedOn = (key: string) =>
    day.held.has(key) ||
    day.asked.has(key) ||
    (day.pending.has(key) &&
      !day.needs.has(key) &&
      (day.handoffs.get(key) === "running" || day.people.some((w) => w.id === key)));
  return (day.sweep.guide ?? []).flatMap((entry): NextStep[] => {
    const event = day.meetings.find((m) => m.url !== undefined && m.url === entry.meeting);
    if (entry.meeting !== undefined && !event) return [];
    if (entry.card !== undefined) {
      const item = items.find((i) => i.key === entry.card);
      if (!item || passedOn(item.key)) return [];
      const draft = item.queue !== undefined && hasDraft(item.queue);
      return [{ ...entry, target: { kind: "card", item, draft } }];
    }
    return [{ ...entry, target: event ? { kind: "meeting", event } : { kind: "none" } }];
  });
}

/** What Home shows, best first. Empty means Home falls back to its own suggestion. */
export function nextSteps(
  items: readonly HomeCardItem[],
  day: Day,
  now: number,
  later: readonly string[],
): readonly NextStep[] {
  if (!isFresh(day.sweep.guideAt ?? day.sweep.at, now)) return [];
  return openSteps(items, day).filter((step) => !later.includes(step.id));
}
