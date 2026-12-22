import { profile } from "../profile";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import * as Schema from "effect/Schema";
import { classifySourceLink, normalizeThreadId } from "../queue/links.logic";
import { addDays, centralDate, deadlineSortMs, profileParts } from "../queue/time.logic";
import { deadlineGroup, groupHomeCards, type HomeGroup } from "./groups.logic";
import type { HomeCardItem } from "./HomeView";

import { isLive, leadMeeting, meetingList } from "./meetingPrep.logic";
import { emptySweep, matchedReplies, type Sweep } from "./sweep.logic";
const FollowUp = Schema.Struct({
  person: Schema.String,
  date: Schema.String,
  version: Schema.String,
  since: Schema.optional(Schema.String),
});
export const PlanSchema = Schema.Struct({
  date: Schema.String,
  /** Today's plan in order: card keys, and `build:<id>` for a piece of real work. */
  pins: Schema.Array(Schema.String),
  /** When each one starts, for those that got a time. */
  at: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
  next: Schema.optional(Schema.Struct({ date: Schema.String, pins: Schema.Array(Schema.String) })),
  followUps: Schema.Record(Schema.String, Schema.Array(FollowUp)),
  handoffs: Schema.Record(
    Schema.String,
    Schema.Struct({ thread: Schema.String, at: Schema.Number }),
  ),
});
export type Plan = typeof PlanSchema.Type;
export const emptyPlan: Plan = { date: "", pins: [], followUps: {}, handoffs: {} };
export const views = ["needs", "focus", "waiting", "all"] as const;
export type View = (typeof views)[number];

/** A build idea's key in the plan. Ideas are not cards. */
export const buildKey = (id: string) => `build:${id}`;

type SweepSchedule = Pick<
  typeof profile,
  "workdays" | "workdayStart" | "workdayEnd" | "sweepIntervalMinutes"
> & { readonly workflows?: readonly string[] };

// A zero interval is manual. Allow each scheduled sweep 30 minutes to finish.
// Compare local calendar slots so the UTC offset can change over the weekend.
export function sweepOverdue(last: string | null, now: number, schedule: SweepSchedule = profile) {
  const { workdays, workdayStart, workdayEnd, sweepIntervalMinutes: interval } = schedule;
  if (interval <= 0 || !workdays.length || schedule.workflows?.length === 0) return false;
  const cutoff = now - 30 * 60000;
  const { weekday, hour, minute } = profileParts(cutoff);
  const start = workdayStart * 60;
  const end = workdayEnd * 60;
  for (let back = 0; back <= 7; back++) {
    if (!workdays.includes((weekday + 7 - back) % 7)) continue;
    const limit = back ? end - 1 : Math.min(end - 1, hour * 60 + minute);
    if (limit < start) continue;
    if (!last || !Number.isFinite(Date.parse(last)) || Date.parse(last) > now + 60000) return true;
    const expectedDate = addDays(centralDate(cutoff), -back);
    const expectedMinute = start + Math.floor((limit - start) / interval) * interval;
    const checked = Date.parse(last);
    const checkedDate = centralDate(checked);
    if (checkedDate !== expectedDate) return checkedDate < expectedDate;
    const parts = profileParts(checked);
    return parts.hour * 60 + parts.minute < expectedMinute;
  }
  return false;
}

export function isEvening(now: number) {
  const { hour, weekday } = profileParts(now);
  return (
    profile.workdays.includes(weekday) && hour >= (profile.reviewHour ?? profile.workdayEnd - 1)
  );
}

export function handoffStatus(thread: EnvironmentThreadShell | undefined, at: number) {
  if (!thread || thread.archivedAt || thread.deletedAt) return "unknown";
  const status = resolveThreadListRowStatus(thread);
  if (["approval", "input", "request", "failed", "limited"].includes(status)) return "blocked";
  if (status === "working" || status === "preparing") return "running";
  if (thread.latestRun?.completedAt && Date.parse(thread.latestRun.completedAt) >= at) {
    return thread.latestRun.status === "completed" ? "review" : "blocked";
  }
  return "unknown";
}

export function buildDay(
  items: readonly HomeCardItem[],
  plan: Plan,
  threads: readonly EnvironmentThreadShell[],
  now: number,
  sweep: Sweep = emptySweep,
  hidden: readonly string[] = [],
) {
  const today = centralDate(now);
  const cards = new Map(items.map((item) => [item.key, item]));
  const builds = (sweep.build ?? []).filter(
    ({ card }) => card === undefined || cards.get(card)?.queue?.held_at === null,
  );
  const open = new Set([...cards.keys(), ...builds.map(({ id }) => buildKey(id))]);
  const active = (keys: readonly string[]) => keys.filter((key) => open.has(key));
  const pins = active(
    plan.date === today ? plan.pins : plan.next?.date === today ? plan.next.pins : [],
  );
  const at = plan.date === today ? (plan.at ?? {}) : {};
  const next = plan.next?.date === addDays(today, 1) ? active(plan.next.pins) : [];
  const people: { person: string; date: string; id: string; reply?: string | undefined }[] = [];
  const pending = new Set<string>();
  const needs = new Set<string>();
  const overdue = new Set<string>();
  const optional = new Set<string>();
  const held = new Set<string>();
  const asked = new Set<string>();
  const tomorrow = addDays(today, 1);
  const dueTomorrow: HomeCardItem[] = [];
  const signals = new Map(sweep.signals?.map((s) => [s.card, s.state]));

  const handoffs = new Map<string, ReturnType<typeof handoffStatus>>();
  const byThread = new Map<string, EnvironmentThreadShell | null>();
  for (const thread of threads) byThread.set(thread.id, byThread.has(thread.id) ? null : thread);
  const prep = items
    .filter(
      (item) =>
        item.queue?.action_kind === "prepare" &&
        item.deadline &&
        Number.isFinite(deadlineSortMs(item.deadline)) &&
        deadlineSortMs(item.deadline) >= now,
    )
    .toSorted((a, b) => deadlineSortMs(a.deadline) - deadlineSortMs(b.deadline));
  const { meetings, hiddenMeetings } = meetingList(sweep.meetings, prep, now, hidden);
  const risks = new Map<string, { name: string; count: number }>();
  for (const item of items) {
    const card = item.queue;
    const waits = plan.followUps[item.key] ?? [];
    const replies = matchedReplies(item, waits, sweep);
    for (const w of waits)
      people.push({
        person: w.person,
        date: w.date,
        id: item.key,
        reply: replies.find((r) => r.person === w.person)?.url,
      });
    // Not work yet: the user has not said they agreed to it.
    if (card?.confirm === "asked") {
      asked.add(item.key);
      continue;
    }
    // Put on hold by the user. A date going by or an agent's advice does not bring it back.
    if (card?.held_at) {
      held.add(item.key);
      pending.add(item.key);
      continue;
    }
    const changed =
      replies.length > 0 ||
      waits.some((w) => w.date <= today || (card && card.updated_at !== w.version));
    const handoff = plan.handoffs[item.key];
    const id = handoff?.thread ?? (card?.thread_id ? normalizeThreadId(card.thread_id) : null);
    const thread = id ? byThread.get(id) : null;
    const status = handoffStatus(thread ?? undefined, handoff?.at ?? Number.POSITIVE_INFINITY);
    if (handoff || (id && status === "running")) handoffs.set(item.key, status);
    // A sweep can flag a late status update even when Linear provides no calendar date.
    const signal =
      card && Date.parse(card.updated_at) <= Date.parse(sweep.signalsAt ?? sweep.at)
        ? signals.get(item.key)
        : undefined;
    const group = deadlineGroup(item.deadline, now);
    const late = group === "overdue" || (group === "none" && signal === "overdue");
    if (late) overdue.add(item.key);
    const due = late || group === "today";
    const dueMs = deadlineSortMs(item.deadline);
    if (Number.isFinite(dueMs) && centralDate(dueMs) === tomorrow) dueTomorrow.push(item);
    if (signal === "optional" && !due && !card?.asked_twice && card?.urgency !== "urgent")
      optional.add(item.key);
    const agentWaiting = handoff && status === "running";
    const bringBack = changed || (handoff && !agentWaiting);
    if (waits.length || agentWaiting || signal === "waiting") pending.add(item.key);

    if (
      item.kind === "thread" ||
      bringBack ||
      (!waits.length &&
        !agentWaiting &&
        (due ||
          card?.urgency === "urgent" ||
          card?.asked_twice ||
          (signal !== "waiting" &&
            !optional.has(item.key) &&
            (item.kind === "ask" ||
              item.kind === "unsent_draft" ||
              (!item.deadline && card?.urgency === "high")))))
    )
      needs.add(item.key);
    if (item.space && (late || status === "blocked" || changed)) {
      const key = item.space.id;
      risks.set(key, { name: item.space.name, count: (risks.get(key)?.count ?? 0) + 1 });
    }
  }
  people.sort((a, b) => Number(!!b.reply) - Number(!!a.reply) || a.date.localeCompare(b.date));
  dueTomorrow.sort((a, b) => deadlineSortMs(a.deadline) - deadlineSortMs(b.deadline));
  const firstTomorrow =
    items.find((item) => item.key === next[0]) ??
    dueTomorrow.find((item) => !pending.has(item.key) && !optional.has(item.key));
  return {
    today,
    pins,
    at,
    next,
    pending,
    needs,
    overdue,
    optional,
    held,
    asked,
    dueTomorrow,
    firstTomorrow,
    handoffs,
    risks,
    prep,
    people,
    meetings,
    hiddenMeetings,
    sweep,
  };
}
export type Day = ReturnType<typeof buildDay>;
export function inView(view: View, day: Day, key: string) {
  if (day.asked.has(key)) return view === "all";
  switch (view) {
    // The whole day: all but what waits on someone else.
    case "needs":
      return day.needs.has(key) || !day.pending.has(key);
    case "focus":
      return day.pins.includes(key);
    case "waiting":
      return day.pending.has(key);
    case "all":
      return true;
  }
}

// Keep each card independent. A common source is a reason to review together, never to resolve together.
export function groupRelated(items: readonly HomeCardItem[], outcomes: Sweep["outcomes"] = []) {
  const buckets = new Map<string, { label: string; items: HomeCardItem[] }>();
  for (const item of items) {
    const card = item.queue;
    if (!card) continue;
    const sources = new Map<string, string>();
    if (card.thread_id) sources.set("thread:" + normalizeThreadId(card.thread_id), item.title);
    for (const link of card.source_links) {
      const source = classifySourceLink(link);
      if (source.open.via === "thread") sources.set("thread:" + source.open.threadId, item.title);
      if (source.type === "linear" && source.label)
        sources.set("linear:" + source.label, source.label);
      if (source.type === "slack" && source.open.via === "external") {
        const url = new URL(source.open.url);
        const root =
          url.searchParams.get("thread_ts")?.replace(".", "") ??
          url.pathname.match(/\/p(\d+)$/)?.[1];
        if (root)
          sources.set(
            "slack:" + url.hostname + url.pathname.split("/p")[0] + ":" + root,
            item.title,
          );
      }
      if (source.open.via === "editor") sources.set("file:" + source.open.path, source.label);
    }
    for (const [key, label] of sources) {
      const bucket = buckets.get(key) ?? { label, items: [] };
      bucket.items.push(item);
      buckets.set(key, bucket);
    }
  }
  const used = new Set<string>();
  const result = [];
  for (const outcome of outcomes) {
    const rows = items
      .filter((i) => i.queue && outcome.cards.includes(i.key) && !used.has(i.key))
      .sort((a, b) => outcome.cards.indexOf(a.key) - outcome.cards.indexOf(b.key));
    if (rows.length < 2 || !outcome.title.trim()) continue;
    for (const row of rows) used.add(row.key);
    result.push({ key: "outcome:" + rows[0]!.key, label: outcome.title, items: rows });
  }
  for (const [key, bucket] of [...buckets].sort((a, b) => b[1].items.length - a[1].items.length)) {
    const rows = bucket.items.filter((i) => !used.has(i.key));
    if (rows.length < 2) continue;
    for (const row of rows) used.add(row.key);
    result.push({ key, label: bucket.label, items: rows });
  }
  return result;
}

export interface CardSection extends HomeGroup<HomeCardItem> {
  key: string;
  outcome?: { label: string; total: number; expanded: boolean };
}

// Only an explicit outcome can fold cards. A Space or a shared thread alone is a filter.
export function cardSections(
  rows: readonly HomeCardItem[],
  day: Day,
  now: number,
  outcomes: ReturnType<typeof groupRelated>,
  expanded: ReadonlySet<string>,
): CardSection[] {
  const groups = groupHomeCards(rows, now, day.overdue);
  const byCard = new Map<string, (typeof outcomes)[number]>();
  for (const group of outcomes) {
    if (!group.key.startsWith("outcome:")) continue;
    for (const item of group.items) byCard.set(item.key, group);
  }
  const result: CardSection[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    const standalone = group.items.filter((item) => !byCard.has(item.key));
    if (standalone.length) result.push({ key: group.id, id: group.id, items: standalone });
    for (const row of group.items) {
      const outcome = byCard.get(row.key);
      if (!outcome || seen.has(outcome.key)) continue;
      seen.add(outcome.key);
      const ordered = outcome.items.toSorted(
        (a, b) =>
          Number(day.needs.has(b.key)) - Number(day.needs.has(a.key)) ||
          Number(day.pending.has(a.key)) - Number(day.pending.has(b.key)) ||
          Number(day.optional.has(a.key)) - Number(day.optional.has(b.key)) ||
          Number(day.overdue.has(b.key)) - Number(day.overdue.has(a.key)) ||
          deadlineSortMs(a.deadline) - deadlineSortMs(b.deadline),
      );
      const open = expanded.has(outcome.key);
      result.push({
        key: outcome.key,
        id: group.id,
        outcome: { label: outcome.label, total: ordered.length, expanded: open },
        items: open ? ordered : ordered.slice(0, 1),
      });
    }
  }
  return result;
}

export const priorityOrder = [
  "blocked",
  "review",
  "late",
  "urgent",
  "follow",
  "today",
  "prep",
  "repeat",
  "high",
  "draft",
  "ask",
  "other",
] as const;
export type Reason = (typeof priorityOrder)[number];
/** Why a card matters now, strongest reason first. */
export function priority(item: HomeCardItem, day: Day, now: number): Reason {
  const status = day.handoffs.get(item.key);
  if (status === "blocked" || status === "review") return status;
  const group = deadlineGroup(item.deadline, now);
  if (day.overdue.has(item.key)) return "late";
  if (item.queue?.urgency === "urgent") return "urgent";
  if (day.people.some((w) => w.id === item.key && (w.reply || w.date <= day.today)))
    return "follow";
  if (group === "today") return "today";
  if (day.prep.includes(item)) return "prep";
  if (item.queue?.asked_twice) return "repeat";
  if (item.queue?.urgency === "high") return "high";
  if (item.kind === "unsent_draft") return "draft";
  if (item.kind === "ask") return "ask";
  return "other";
}

/** Every card that can go in the day's plan, strongest reason first. */
export function rankedCards(items: readonly HomeCardItem[], day: Day, now: number) {
  const rows = items
    .filter((item) => item.queue && !day.asked.has(item.key))
    .map((item) => {
      const waiting = day.pending.has(item.key) && !day.needs.has(item.key);
      return { item, waiting, reason: priority(item, day, now) };
    })
    .toSorted(
      (a, b) =>
        Number(a.waiting) - Number(b.waiting) ||
        priorityOrder.indexOf(a.reason) - priorityOrder.indexOf(b.reason) ||
        deadlineSortMs(a.item.deadline) - deadlineSortMs(b.item.deadline) ||
        (b.item.queue?.score ?? 0) - (a.item.queue?.score ?? 0),
    );
  return rows;
}

export function nextPrompt(items: readonly HomeCardItem[], day: Day, now: number) {
  const event = leadMeeting(day.meetings, now);
  if (event && Date.parse(event.start) - now <= 30 * 60000)
    return {
      kind: "meeting",
      event,
      live: isLive(event, now),
      minutes: Math.ceil((Date.parse(event.start) - now) / 60000),
    } as const;
  for (const kind of ["blocked", "review"] as const) {
    const item = items.find((i) => day.handoffs.get(i.key) === kind);
    if (item) return { kind, item };
  }
  const person = day.people.find((w) => w.reply || w.date <= day.today);
  const item = person && items.find((i) => i.key === person.id);
  if (person && item) return { kind: "follow", person, item } as const;
  if (isEvening(now)) return day.next.length ? null : ({ kind: "evening" } as const);
  if (day.pins.length) return { kind: "focus" } as const;
  if (items.some((i) => i.queue && day.needs.has(i.key)))
    return {
      kind: "plan",
      meetings: day.meetings.filter((m) => centralDate(Date.parse(m.start)) === day.today).length,
      overdue: day.overdue.size,
    } as const;
  return null;
}
