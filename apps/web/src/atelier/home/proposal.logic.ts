// "Plan my day": what Home recommends for the time left today, and when each thing fits between calls.

import { profile } from "../profile";
import { openGaps, type Hours } from "./build.logic";
import { cardMinutes } from "./dayList.logic";
import { isFresh } from "./doNext.logic";
import type { HomeCardItem } from "./HomeView";
import { buildKey, priorityOrder, rankedCards, type Day, type Reason } from "./plan.logic";
import type { BuildIdea } from "./sweep.logic";

/** Something the plan can hold: a card, or a piece of real work. */
export interface PlanChoice {
  readonly key: string;
  readonly title: string;
  readonly minutes: number;
  /** The agent's words, when it said something about this one today. */
  readonly why: string | null;
  readonly reason: Reason | null;
  readonly item: HomeCardItem | null;
  readonly idea: BuildIdea | null;
}

/** A card nobody has timed. */
const UNTIMED_CARD = 15;
const UNTIMED_BUILD = 90;
/** Shorter than this is a break. */
const SHORTEST_GAP = 5;
/** Real work needs at least this much, even if it takes longer in all. */
const WORTH_STARTING = 45;
/** A longer plan than this is a list again. */
const RECOMMENDED = 6;

/** These can't wait for a better moment. */
const CANT_WAIT: ReadonlySet<Reason> = new Set([
  "blocked",
  "review",
  "late",
  "urgent",
  "follow",
  "today",
]);
const cantWait = ({ reason }: PlanChoice) => reason !== null && CANT_WAIT.has(reason);

/** What could go in the plan, best first: what can't wait, the real work, then the rest. */
export function planChoices(
  items: readonly HomeCardItem[],
  day: Day,
  now: number,
  ideas: readonly BuildIdea[],
): readonly PlanChoice[] {
  const guide = isFresh(day.sweep.guideAt ?? day.sweep.at, now) ? (day.sweep.guide ?? []) : [];
  const advised = (key: string) => {
    const index = guide.findIndex(({ card }) => card === key);
    return index === -1 ? guide.length : index;
  };
  const builds = ideas.map((idea): PlanChoice => ({
    key: buildKey(idea.id),
    title: idea.title,
    minutes: idea.minutes ?? UNTIMED_BUILD,
    why: idea.why,
    reason: null,
    item: null,
    idea,
  }));
  const cards = rankedCards(items, day, now)
    .filter(
      ({ item, waiting }) =>
        (!waiting || day.pins.includes(item.key)) && !ideas.some(({ card }) => card === item.key),
    )
    .map(({ item, reason }): PlanChoice => ({
      key: item.key,
      title: item.title,
      minutes: cardMinutes(item, day.sweep) ?? UNTIMED_CARD,
      why: guide.find(({ card }) => card === item.key)?.say ?? null,
      reason,
      item,
      idea: null,
    }))
    .toSorted(
      (a, b) =>
        Number(cantWait(b)) - Number(cantWait(a)) ||
        advised(a.key) - advised(b.key) ||
        priorityOrder.indexOf(a.reason!) - priorityOrder.indexOf(b.reason!),
    );
  return [...cards.filter(cantWait), ...builds, ...cards.filter((card) => !cantWait(card))];
}

const gapsToday = (meetings: Day["meetings"], now: number, hours: Hours) =>
  openGaps(meetings, now, SHORTEST_GAP, hours);

export function freeMinutes(meetings: Day["meetings"], now: number, hours: Hours = profile) {
  return gapsToday(meetings, now, hours).reduce((sum, { minutes }) => sum + minutes, 0);
}

export interface PlanSlot {
  readonly choice: PlanChoice;
  /** Null when no gap is left for it. */
  readonly start: number | null;
  readonly minutes: number;
}

const FIVE_MINUTES = 5 * 60_000;
/** Long work is followed by a short break. */
const LONG_WORK = 60;
const BREAK_MINUTES = 15;

/** Puts each choice in the first gap that holds it. Long work takes the longest gap there is. */
export function schedule(
  picks: readonly PlanChoice[],
  meetings: Day["meetings"],
  now: number,
  hours: Hours = profile,
): readonly PlanSlot[] {
  const gaps = gapsToday(meetings, now, hours).map(({ start, minutes }) => ({
    at: Math.ceil(start / FIVE_MINUTES) * FIVE_MINUTES,
    end: start + minutes * 60_000,
  }));
  const room = (gap: (typeof gaps)[number]) => Math.floor((gap.end - gap.at) / 60_000);
  return picks
    .map((choice): PlanSlot => {
      const longest = gaps.toSorted((a, b) => room(b) - room(a))[0];
      const gap =
        gaps.find((each) => room(each) >= choice.minutes) ??
        (longest && choice.minutes > WORTH_STARTING && room(longest) >= WORTH_STARTING
          ? longest
          : undefined);
      if (!gap) return { choice, start: null, minutes: choice.minutes };
      const start = gap.at;
      const minutes = Math.min(choice.minutes, room(gap));
      const rest = minutes >= LONG_WORK ? BREAK_MINUTES : 0;
      gap.at = Math.ceil((start + (minutes + rest) * 60_000) / FIVE_MINUTES) * FIVE_MINUTES;
      return { choice, start, minutes };
    })
    .toSorted((a, b) => (a.start ?? Number.MAX_VALUE) - (b.start ?? Number.MAX_VALUE));
}

/** The keys to start from: what can't wait, one piece of real work, and what fits around them. */
export function recommend(
  choices: readonly PlanChoice[],
  meetings: Day["meetings"],
  now: number,
  hours: Hours = profile,
): readonly string[] {
  const fits = (choice: PlanChoice, after: readonly PlanChoice[]) =>
    schedule([...after, choice], meetings, now, hours).some(
      (slot) => slot.choice === choice && slot.start !== null,
    );
  const picks: PlanChoice[] = [];
  let building = false;
  // Keeps a place for the real work, however many small things are late.
  const small = choices.some((choice) => choice.idea && fits(choice, []))
    ? RECOMMENDED - 1
    : RECOMMENDED;
  for (const choice of choices) {
    const full = choice.idea ? building : picks.filter(({ idea }) => !idea).length >= small;
    if (full || (!cantWait(choice) && !fits(choice, picks))) continue;
    building ||= choice.idea !== null;
    picks.push(choice);
  }
  return picks.map(({ key }) => key);
}

/** What takes a pick's place: the same kind of work, never seen before what was passed over. */
export function swapFor(
  pick: PlanChoice,
  choices: readonly PlanChoice[],
  picks: readonly string[],
  passed: readonly string[],
): PlanChoice | null {
  const free = choices.filter(({ key }) => !picks.includes(key));
  const alike = free.filter(({ idea }) => (idea === null) === (pick.idea === null));
  const pool = alike.length > 0 ? alike : free;
  return pool.toSorted((a, b) => passed.indexOf(a.key) - passed.indexOf(b.key))[0] ?? null;
}

export interface PlanEntry {
  readonly key: string;
  readonly title: string;
  /** Null when it was added without a time. */
  readonly start: number | null;
  readonly item: HomeCardItem | null;
  readonly idea: BuildIdea | null;
}

/** Today's plan as the user saved it, without what is done since. */
export function planEntries(
  items: readonly HomeCardItem[],
  day: Day,
  ideas: readonly BuildIdea[],
): readonly PlanEntry[] {
  return day.pins.flatMap((key): PlanEntry[] => {
    const start = day.at[key] ?? null;
    const item = items.find((entry) => entry.key === key);
    if (item) return [{ key, title: item.title, start, item, idea: null }];
    const idea = ideas.find(({ id }) => buildKey(id) === key);
    return idea ? [{ key, title: idea.title, start, item: null, idea }] : [];
  });
}
