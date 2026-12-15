// Ranking in plain code. Score = weighted parts, times per-kind and per-Space
// multipliers that recent dismissals (down) and resolutions (up) nudge within
// a fixed range.

import type { ActionKind, CardKind, DismissReason, Urgency } from "./rules.ts";
import { addDays, localDate, DAY_MS, parseDeadline } from "./time.ts";

export const RANKING = {
  weights: { actionKind: 0.25, deadline: 0.25, urgency: 0.15, space: 0.15, confidence: 0.1 },
  boosts: { vip: 0.15, askedTwice: 0.1, draftReady: 0.05 },
  /** People whose asks get the VIP boost (matched against from_person, any word, case-insensitive). */
  vipPeople: (process.env.ATELIER_VIP_PEOPLE ?? "")
    .split(",")
    .map((person) => person.trim().toLowerCase())
    .filter(Boolean),
  actionKind: {
    decide: 1.0,
    approve: 0.9,
    reply: 0.9,
    send: 0.9,
    review: 0.7,
    prepare: 0.7,
    attend: 0.6,
    follow_up: 0.6,
    write: 0.6,
    update: 0.5,
    schedule: 0.4,
  } satisfies Record<ActionKind, number>,
  urgency: { low: 0, normal: 0.3, high: 0.7, urgent: 1 } satisfies Record<Urgency, number>,
  /** Deadline proximity, by local calendar day. */
  deadline: {
    overdue: 1,
    within3h: 0.95,
    today: 0.8,
    tomorrow: 0.5,
    thisWeek: 0.25,
    later: 0.1,
    none: 0,
  },
  /** Importance used when a card has no Space or the Space is unknown. */
  defaultSpaceImportance: 0.5,
  /** Nudges per event, applied to the card's kind and Space multipliers. */
  nudges: {
    not_relevant: { kind: -0.05, space: -0.05 },
    wrong_context: { kind: 0, space: -0.05 },
    stale: { kind: -0.02, space: 0 },
    already_handled: { kind: 0, space: 0 },
    resolved: { kind: 0.02, space: 0.02 },
  } satisfies Record<DismissReason | "resolved", { kind: number; space: number }>,
  multiplierRange: [0.6, 1.4] as const,
  /** Only dismissals and resolutions this recent move the multipliers. */
  nudgeWindowDays: 30,
} as const;

export interface RankInput {
  kind: CardKind;
  action_kind: ActionKind | null;
  deadline: string | null;
  urgency: Urgency;
  confidence: number;
  from_person: string | null;
  asked_twice: boolean;
  draft: string | null;
  space_id: string | null;
}

export interface Multipliers {
  kind: Record<string, number>;
  space: Record<string, number>;
}

export interface ScoreParts {
  action_kind: number;
  deadline: number;
  deadline_label: keyof typeof RANKING.deadline;
  urgency: number;
  space: number;
  confidence: number;
  boosts: number;
  kind_multiplier: number;
  space_multiplier: number;
}

export function deadlineProximity(
  deadline: string | null,
  now: number,
): keyof typeof RANKING.deadline {
  if (!deadline) return "none";
  const d = parseDeadline(deadline);
  if (!d) return "none";
  const today = localDate(now);
  let dueDate: string;
  if (d.kind === "instant") {
    if (d.ms <= now) return "overdue";
    if (d.ms - now <= 3 * 60 * 60 * 1000) return "within3h";
    dueDate = localDate(d.ms);
  } else {
    dueDate = d.date;
    if (dueDate < today) return "overdue";
  }
  if (dueDate === today) return "today";
  if (dueDate === addDays(today, 1)) return "tomorrow";
  if (dueDate <= addDays(today, 7)) return "thisWeek";
  return "later";
}

export function isVip(fromPerson: string | null): boolean {
  if (!fromPerson) return false;
  const person = fromPerson.trim().toLowerCase();
  const words = person.split(/[^\p{L}\p{N}]+/u);
  return RANKING.vipPeople.some((v) => person === v || words.includes(v));
}

const round = (n: number) => Math.round(n * 10000) / 10000;

export function scoreCard(
  c: RankInput,
  ctx: { now: number; spaceImportance: Record<string, number>; multipliers: Multipliers },
): { score: number; parts: ScoreParts } {
  const w = RANKING.weights;
  const label = deadlineProximity(c.deadline, ctx.now);
  const importance =
    (c.space_id ? ctx.spaceImportance[c.space_id] : undefined) ?? RANKING.defaultSpaceImportance;
  const actionKind = c.action_kind ? RANKING.actionKind[c.action_kind] : RANKING.actionKind.send;
  let boosts = 0;
  if (isVip(c.from_person)) boosts += RANKING.boosts.vip;
  if (c.asked_twice) boosts += RANKING.boosts.askedTwice;
  if (c.draft && c.draft.trim()) boosts += RANKING.boosts.draftReady;
  const parts = {
    action_kind: round(w.actionKind * actionKind),
    deadline: round(w.deadline * RANKING.deadline[label]),
    urgency: round(w.urgency * RANKING.urgency[c.urgency]),
    space: round(w.space * importance),
    confidence: round(w.confidence * c.confidence),
    boosts: round(boosts),
  };
  const kindMult = ctx.multipliers.kind[c.kind] ?? 1;
  const spaceMult = (c.space_id && ctx.multipliers.space[c.space_id]) || 1;
  const base =
    parts.action_kind +
    parts.deadline +
    parts.urgency +
    parts.space +
    parts.confidence +
    parts.boosts;
  return {
    score: round(base * kindMult * spaceMult),
    parts: {
      ...parts,
      deadline_label: label,
      kind_multiplier: kindMult,
      space_multiplier: spaceMult,
    },
  };
}

export interface FeedbackEvent {
  /** A dismiss reason, or "resolved" when the user acted on the card. */
  type: DismissReason | "resolved";
  kind: string;
  space_id: string | null;
  at: string;
}

const clamp = (n: number) =>
  Math.min(RANKING.multiplierRange[1], Math.max(RANKING.multiplierRange[0], n));

/** Per-kind and per-Space multipliers from recent feedback. Starts at 1, clamped. */
export function computeMultipliers(events: readonly FeedbackEvent[], now: number): Multipliers {
  const since = now - RANKING.nudgeWindowDays * DAY_MS;
  const kind: Record<string, number> = {};
  const space: Record<string, number> = {};
  for (const e of events) {
    if (Date.parse(e.at) < since) continue;
    const nudge = RANKING.nudges[e.type];
    if (!nudge) continue;
    kind[e.kind] = (kind[e.kind] ?? 1) + nudge.kind;
    if (e.space_id) space[e.space_id] = (space[e.space_id] ?? 1) + nudge.space;
  }
  for (const k of Object.keys(kind)) kind[k] = round(clamp(kind[k]));
  for (const k of Object.keys(space)) space[k] = round(clamp(space[k]));
  return { kind, space };
}
