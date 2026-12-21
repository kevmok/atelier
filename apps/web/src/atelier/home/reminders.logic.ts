import { openSteps } from "./doNext.logic";
import type { HomeRequest } from "./homeRequest";
import type { HomeCardItem } from "./HomeView";
import { meetingKey } from "./meetingPrep.logic";
import type { Day } from "./plan.logic";

export interface Reminder {
  /** The item and its time, so a new time reminds again and the same one never does. */
  readonly key: string;
  readonly at: number;
  readonly title: string;
  readonly body?: string | undefined;
  /** A call's start, to say when it is if there is no prep. */
  readonly start?: string;
  readonly opens: HomeRequest;
}

const LEAD_MS = 10 * 60_000;
const LATE_MS = 15 * 60_000;

/** Reminders whose time has come and is not long past. */
export function dueReminders(
  items: readonly HomeCardItem[],
  day: Day,
  now: number,
  later: readonly string[],
): readonly Reminder[] {
  const steps = openSteps(items, day).flatMap((step) => {
    if (step.remindAt === undefined || later.includes(step.id)) return [];
    const at = Date.parse(step.remindAt);
    const { target } = step;
    const meeting = target.kind === "meeting" ? meetingKey(target.event) : undefined;
    const opens: HomeRequest =
      target.kind === "card" ? { card: target.item.key } : meeting ? { meeting } : {};
    return [
      { key: JSON.stringify(["step", step.id, at]), at, title: step.say, body: step.how, opens },
    ];
  });
  const calls = day.meetings.flatMap((event): Reminder[] => {
    if (event.choice?.go === false) return [];
    const meeting = meetingKey(event);
    const at = Date.parse(event.start) - LEAD_MS;
    // One call, one reminder: the written one says more.
    if (steps.some((s) => s.opens.meeting === meeting && Math.abs(s.at - at) <= LEAD_MS)) return [];
    const { title, prep: body, start } = event;
    return [
      { key: JSON.stringify(["call", meeting, at]), at, title, body, start, opens: { meeting } },
    ];
  });
  return [...steps, ...calls].filter(({ at }) => at <= now && now - at <= LATE_MS);
}
