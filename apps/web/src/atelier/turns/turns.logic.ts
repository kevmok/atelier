// Which of three marks a thread carries: your turn, working or finished. The first two reach T3's
// own statuses; a turn that ended on a typed question is told apart by its last message.

import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef } from "@t3tools/contracts";

import type { ClosingAsk } from "./closingAsk.logic";

/** What the reader learned from the last message of one finished run. */
export interface TurnRecord {
  readonly runId: string;
  readonly ask: ClosingAsk | null;
  /** A scheduled task started the run, so nobody is waiting to hear how it went. */
  readonly routine: boolean;
  /** When the run ended. */
  readonly at: string;
}

export type TurnRecords = Readonly<Record<string, TurnRecord>>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** A question older than this has usually been settled somewhere else. */
export const ASK_TTL_MS = 7 * DAY_MS;
export const FINISHED_TTL_MS = 3 * DAY_MS;

export interface ThreadScope {
  readonly now: string;
  readonly delegatedUnderParent: ReadonlySet<string>;
}

export function threadRef(thread: EnvironmentThreadShell): ScopedThreadRef {
  return { environmentId: thread.environmentId, threadId: thread.id };
}

/** Top-level threads still in play: not archived, deleted, done, snoozed or a parent's child. */
export function isInPlay(thread: EnvironmentThreadShell, scope: ThreadScope): boolean {
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.settledOverride !== "settled" &&
    !isShownUnderParent(threadRef(thread), thread.lineage, scope.delegatedUnderParent) &&
    !effectiveSnoozed(thread, { now: scope.now })
  );
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);

/** The run that just ended well, while nothing newer from the user waits behind it. */
function endedRun(thread: EnvironmentThreadShell) {
  const run = thread.latestRun;
  if (run?.status !== "completed" || !run.completedAt) return null;
  if (resolveThreadListRowStatus(thread) !== "ready") return null;
  if (ms(thread.latestUserAuthoredMessageAt) > ms(run.completedAt)) return null;
  return { runId: run.runId as string, at: run.completedAt };
}

/** Threads whose last message still has to be read, the newest first. */
export function unreadTurns(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  records: TurnRecords,
  scope: ThreadScope,
): ReadonlyArray<{ key: string; ref: ScopedThreadRef; runId: string; at: string }> {
  const nowMs = Date.parse(scope.now);
  return threads
    .flatMap((thread) => {
      const run = endedRun(thread);
      const key = threadKey(threadRef(thread));
      if (run === null || records[key]?.runId === run.runId) return [];
      if (nowMs - ms(run.at) > ASK_TTL_MS || !isInPlay(thread, scope)) return [];
      return [{ key, ref: threadRef(thread), ...run }];
    })
    .toSorted((left, right) => right.at.localeCompare(left.at));
}

/** What the thread's finished run asks, or null when it asks nothing or the ask is stale. */
export function openAsk(
  thread: EnvironmentThreadShell,
  record: TurnRecord | undefined,
  nowMs: number,
): { readonly ask: ClosingAsk; readonly runId: string; readonly at: string } | null {
  const run = endedRun(thread);
  if (run === null || record?.runId !== run.runId || record.routine || record.ask === null) {
    return null;
  }
  return nowMs - ms(run.at) > ASK_TTL_MS ? null : { ask: record.ask, ...run };
}

export interface TurnRow {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly thread: EnvironmentThreadShell;
  readonly since: string;
}

/** Agents at work, then agents that finished something the user has not opened yet. */
export function selectTurnRows(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  records: TurnRecords,
  scope: ThreadScope,
): { readonly working: ReadonlyArray<TurnRow>; readonly finished: ReadonlyArray<TurnRow> } {
  const nowMs = Date.parse(scope.now);
  const working: TurnRow[] = [];
  const finished: TurnRow[] = [];
  for (const thread of threads) {
    if (!isInPlay(thread, scope)) continue;
    const ref = threadRef(thread);
    const key = threadKey(ref);
    const record = records[key];
    const status = resolveThreadListRowStatus(thread);
    if (
      status === "working" ||
      status === "preparing" ||
      // "waiting" is also an idle session; only a run blocked on another thread is still at work.
      (status === "waiting" && thread.runtime?.status === "running")
    ) {
      // A thread that schedules own stays quiet until the user writes in it again.
      if (record?.routine && !(ms(thread.latestUserAuthoredMessageAt) > ms(record.at))) continue;
      const since = thread.latestRun?.startedAt ?? thread.latestRun?.requestedAt;
      working.push({ key, ref, thread, since: since ?? thread.updatedAt });
      continue;
    }
    const run = endedRun(thread);
    if (run === null || record?.runId !== run.runId || record.routine || record.ask !== null) {
      continue;
    }
    // Null means never opened, which T3 treats as read; an agent's own thread starts that way.
    if (thread.lastVisitedAt !== null && !hasUnseenCompletion(thread)) continue;
    if (nowMs - ms(run.at) > FINISHED_TTL_MS) continue;
    finished.push({ key, ref, thread, since: run.at });
  }
  const newest = (left: TurnRow, right: TurnRow) => right.since.localeCompare(left.since);
  return { working: working.toSorted(newest), finished: finished.toSorted(newest) };
}
