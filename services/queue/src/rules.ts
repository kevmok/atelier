// Keep/reject thresholds and the identity match decision. Plain functions,
// no I/O, so the tests can pin every rule.

import { DAY_MS } from "./time.ts";

export const CARD_KINDS = ["unsent_draft", "ask", "action", "meeting_followup"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

/** What the user would do. "Specific" means one of these; anything vaguer is rejected. */
export const ACTION_KINDS = [
  "reply",
  "send",
  "decide",
  "approve",
  "review",
  "prepare",
  "attend",
  "update",
  "follow_up",
  "write",
  "schedule",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export const CARD_STATUSES = ["open", "resolved", "snoozed", "dismissed"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export const DISMISS_REASONS = [
  "already_handled",
  "stale",
  "not_relevant",
  "wrong_context",
] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number];

export const URGENCIES = ["low", "normal", "high", "urgent"] as const;
export type Urgency = (typeof URGENCIES)[number];

/** Tunable keep thresholds, compared with the agent's confidence (0..1). */
export const THRESHOLDS = {
  unsentDraft: 0.65,
  unsentDraftWithText: 0.45,
  actionRequired: 0.55,
  /** Asks whose thread already has later replies are re-checked; the re-check must reach this. */
  askWithLaterReplies: 0.45,
} as const;

/** A resolved or dismissed identity stops blocking reposts after this long. */
export const SUPPRESSION_WINDOW_MS = 7 * DAY_MS;

export interface ThresholdInput {
  kind: CardKind;
  action_kind: ActionKind | null;
  confidence: number;
  draft: string | null;
  has_later_replies: boolean;
  recheck_score: number | null;
}

export type ThresholdResult =
  | { keep: true; threshold: number }
  | { keep: false; threshold: number; reason: string };

export function checkThreshold(c: ThresholdInput): ThresholdResult {
  let threshold: number;
  let label: string;
  if (c.kind === "unsent_draft") {
    const hasText = !!c.draft && c.draft.trim().length > 0;
    threshold = hasText ? THRESHOLDS.unsentDraftWithText : THRESHOLDS.unsentDraft;
    label = hasText ? "unsent draft with draft text" : "unsent draft without draft text";
  } else {
    if (!c.action_kind) {
      return {
        keep: false,
        threshold: THRESHOLDS.actionRequired,
        reason: `${c.kind} cards need a specific action_kind (one of ${ACTION_KINDS.join(", ")})`,
      };
    }
    threshold = THRESHOLDS.actionRequired;
    label = `${c.kind} for the user`;
  }
  if (c.confidence < threshold) {
    return {
      keep: false,
      threshold,
      reason: `confidence ${c.confidence} is below ${threshold} for ${label}`,
    };
  }
  if (c.has_later_replies) {
    const recheck = c.recheck_score ?? c.confidence;
    if (recheck < THRESHOLDS.askWithLaterReplies) {
      return {
        keep: false,
        threshold: THRESHOLDS.askWithLaterReplies,
        reason: `re-check score ${recheck} is below ${THRESHOLDS.askWithLaterReplies} for an ask that already has later replies`,
      };
    }
  }
  return { keep: true, threshold };
}

export interface MatchCandidate {
  id: string;
  status: CardStatus;
  snoozed_until: string | null;
  resolved_at: string | null;
  updated_at: string;
}

export type MatchDecision<T extends MatchCandidate> =
  | { action: "create" }
  | { action: "update"; card: T }
  | { action: "suppress"; card: T; reason: string; blocked_until: string };

/** Status as of `now`: a snooze that has run out counts as open. */
export function effectiveStatus(
  c: Pick<MatchCandidate, "status" | "snoozed_until">,
  now: number,
): CardStatus {
  if (c.status === "snoozed" && c.snoozed_until && Date.parse(c.snoozed_until) <= now)
    return "open";
  return c.status;
}

/**
 * Decide what a posted card does, given the existing cards whose identity
 * keys overlap it:
 *  - an open match (or a snooze that ran out) is updated in place;
 *  - otherwise a match resolved or dismissed in the last 7 days, or snoozed
 *    until a future time, suppresses the post;
 *  - otherwise a new card is created.
 */
export function decideMatch<T extends MatchCandidate>(
  matches: readonly T[],
  now: number,
): MatchDecision<T> {
  const open = matches
    .filter((m) => effectiveStatus(m, now) === "open")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  if (open.length > 0) return { action: "update", card: open[0] };

  let best: { card: T; until: number; reason: string } | null = null;
  for (const m of matches) {
    let until = 0;
    let reason = "";
    if ((m.status === "resolved" || m.status === "dismissed") && m.resolved_at) {
      until = Date.parse(m.resolved_at) + SUPPRESSION_WINDOW_MS;
      reason = `matches card ${m.id}, ${m.status} at ${m.resolved_at}; reposts are suppressed for 7 days after that`;
    } else if (m.status === "snoozed" && m.snoozed_until) {
      until = Date.parse(m.snoozed_until);
      reason = `matches card ${m.id}, snoozed until ${m.snoozed_until}`;
    }
    if (until > now && (!best || until > best.until)) best = { card: m, until, reason };
  }
  if (best)
    return {
      action: "suppress",
      card: best.card,
      reason: best.reason,
      blocked_until: new Date(best.until).toISOString(),
    };
  return { action: "create" };
}

/**
 * The weak fallback, used only when no card shares a strong key with the
 * post: cards that share just a thread-root key (a reply and its thread's
 * root message). The most recently updated open one is updated in place.
 * A thread match never suppresses: a closed or snoozed card in the same
 * thread does not hide a new message, so otherwise a new card is created.
 */
export function decideThreadMatch<T extends MatchCandidate>(
  matches: readonly T[],
  now: number,
): { action: "create" } | { action: "update"; card: T } {
  const open = matches
    .filter((m) => effectiveStatus(m, now) === "open")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return open.length > 0 ? { action: "update", card: open[0] } : { action: "create" };
}
