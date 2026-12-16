// What Home's left column says: the greeting, the one-line summary, when the sweep last checked,
// and which Spaces have something running or waiting. Pure, so the copy rules are tested here.

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { Space } from "../spaces/model";
import type { QueueCard } from "../queue/model";
import { spaceForCard } from "./cardMeta.logic";
import { spaceMembers, threadActivity } from "../spaces/spaces.logic";

export type DayPart = "morning" | "afternoon" | "evening";
export const SHOW_NEEDS = "atelier:show-needs";

/** Local hour (0 to 23) to the greeting's part of the day. Late night still reads as evening. */
export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  return "evening";
}

const COUNT_WORDS = [
  "Zero",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
];

/** A count that opens a sentence: a word up to nine, digits after (in prose). */
export function countWord(count: number): string {
  return COUNT_WORDS[count] ?? String(count);
}

export interface SummaryCopy {
  readonly none: string;
  readonly one: (word: string) => string;
  readonly other: (word: string) => string;
}

/** "Six things are ready for you." The words come in translated; the rule lives here. */
export function readySummaryText(count: number, copy: SummaryCopy): string {
  if (count <= 0) return copy.none;
  const word = countWord(count);
  return count === 1 ? copy.one(word) : copy.other(word);
}

/**
 * When the queue sweep last finished a check, from `GET /sweep-runs` (newest first). Only an `ok`
 * run counts: a failed or skipped sweep checked nothing, so Home claims nothing for it.
 */
export function lastSweepCheck(body: unknown): string | null {
  const runs = (body as { runs?: unknown } | null)?.runs;
  if (!Array.isArray(runs)) return null;
  let best: { at: string; ms: number } | null = null;
  for (const raw of runs) {
    if (typeof raw !== "object" || raw === null) continue;
    const run = raw as Record<string, unknown>;
    if (run.status !== "ok") continue;
    const at =
      typeof run.finished_at === "string"
        ? run.finished_at
        : typeof run.started_at === "string"
          ? run.started_at
          : null;
    const ms = at === null ? Number.NaN : Date.parse(at);
    if (at === null || !Number.isFinite(ms)) continue;
    if (best === null || ms > best.ms) best = { at, ms };
  }
  return best?.at ?? null;
}

export interface ActiveSpaceRow {
  readonly space: Space;
  readonly running: number;
  readonly waiting: number;
  /** The most recent update among the running and waiting threads, for the right-hand age. */
  readonly since: string;
}

/**
 * Spaces with a thread running or waiting on the user: waiting first, then running, then the most
 * recent. Snoozed and settled asks count as idle, as they do in the sidebar.
 */
export function activeSpaceRows(
  spaces: ReadonlyArray<Space>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  now: string,
): ReadonlyArray<ActiveSpaceRow> {
  const rows: ActiveSpaceRow[] = [];
  for (const space of spaces) {
    let running = 0;
    let waiting = 0;
    let since = "";
    for (const thread of spaceMembers(space, threads).members) {
      const activity = threadActivity(thread, now);
      if (activity === "idle") continue;
      if (activity === "running") running += 1;
      else waiting += 1;
      if (thread.updatedAt > since) since = thread.updatedAt;
    }
    if (running + waiting > 0) rows.push({ space, running, waiting, since });
  }
  return rows.toSorted(
    (left, right) =>
      Number(right.waiting > 0) - Number(left.waiting > 0) ||
      Number(right.running > 0) - Number(left.running > 0) ||
      right.since.localeCompare(left.since),
  );
}

/** The DOM id Home's index scrolls to; ids from the wire are made safe for a selector. */
export function cardAnchorId(key: string): string {
  return `atelier-card-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

export function queueItem(card: QueueCard, spaces: readonly Space[]) {
  return {
    key: card.id,
    queue: card,
    anchorId: cardAnchorId(card.id),
    title: card.title,
    kind: card.kind,
    deadline: card.deadline,
    space: spaceForCard(card, spaces),
    icon: null,
    card: null,
  };
}
