import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { ClosingAsk } from "./turns/closingAsk.logic";
import {
  isInPlay,
  openAsk,
  threadRef,
  type ThreadScope,
  type TurnRecords,
} from "./turns/turns.logic";

/** The statuses ThreadNotificationCoordinator announces as needing the user. */
const ATTENTION_STATUSES = ["approval", "input", "request", "failed", "limited"] as const;
/** "asked" is Atelier's own: the turn ended on a typed question, which T3 shows as finished. */
export type AttentionStatus = (typeof ATTENTION_STATUSES)[number] | "asked";

/** Live cards each hold their thread's detail stream open, so only this many mount. */
const LIVE_CARD_LIMIT = 8;

const STATUS_RANK: Record<AttentionStatus, number> = {
  approval: 0,
  input: 1,
  asked: 2,
  request: 3,
  failed: 4,
  limited: 5,
};

export interface NeedsYouEntry {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly thread: EnvironmentThreadShell;
  readonly status: AttentionStatus;
  /** When the thread started needing the user, for the card's age. */
  readonly since: string;
  /** Changes when the thread asks something new, so a sent receipt never hides a fresh ask. */
  readonly signature: string;
  /** It has a request a card can answer in place, so it is worth a detail subscription. */
  readonly answerable: boolean;
  /** The question a finished turn closed with, for status "asked". */
  readonly ask?: ClosingAsk;
}

function isAttentionStatus(
  status: ThreadListStatus,
): status is (typeof ATTENTION_STATUSES)[number] {
  return (ATTENTION_STATUSES as ReadonlyArray<string>).includes(status);
}

function attentionSince(thread: EnvironmentThreadShell, status: AttentionStatus): string {
  const request = thread.source.pendingRuntimeRequest;
  if (status === "approval" || status === "input") {
    if (request != null) return DateTime.formatIso(request.createdAt);
    if (thread.pendingUserInputAt) return thread.pendingUserInputAt;
  }
  if (status === "failed" || status === "limited") {
    return thread.latestRun?.completedAt ?? thread.runtime?.updatedAt ?? thread.updatedAt;
  }
  return thread.updatedAt;
}

/** Same key shape the notification coordinator uses: a request id when the thread has one. */
function attentionSignature(thread: EnvironmentThreadShell, status: AttentionStatus) {
  const requestId =
    status === "approval" || status === "input"
      ? (thread.source.pendingRuntimeRequest?.id ?? null)
      : null;
  return requestId !== null
    ? `${status}:${requestId}`
    : `${thread.latestRun?.runId ?? ""}:${status}`;
}

/**
 * Threads that need the user, most urgent first: approvals and questions before guest
 * requests, failures and limits, then the longest wait first. Hidden child threads raise
 * their asks on the parent, and archived, snoozed and settled threads stay out.
 */
export function selectNeedsYou(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: ThreadScope & { readonly turns?: TurnRecords },
): ReadonlyArray<NeedsYouEntry> {
  const entries: NeedsYouEntry[] = [];
  const nowMs = Date.parse(options.now);
  for (const thread of threads) {
    if (!isInPlay(thread, options)) continue;
    const ref = threadRef(thread);
    const status = resolveThreadListRowStatus(thread);
    if (!isAttentionStatus(status)) {
      const key = threadKey(ref);
      const open = openAsk(thread, options.turns?.[key], nowMs);
      if (open === null) continue;
      entries.push({
        key,
        ref,
        thread,
        status: "asked",
        since: open.at,
        signature: `${open.runId}:asked`,
        answerable: false,
        ask: open.ask,
      });
      continue;
    }
    entries.push({
      key: threadKey(ref),
      ref,
      thread,
      status,
      since: attentionSince(thread, status),
      signature: attentionSignature(thread, status),
      answerable:
        thread.hasPendingApprovals ||
        thread.hasPendingUserInput ||
        thread.pendingSubagentRequest != null,
    });
  }
  return entries.toSorted(
    (left, right) =>
      STATUS_RANK[left.status] - STATUS_RANK[right.status] ||
      left.since.localeCompare(right.since) ||
      left.key.localeCompare(right.key),
  );
}

/** Keys of the answerable entries that get a live card, in display order. */
export function selectLiveCardKeys(
  entries: ReadonlyArray<NeedsYouEntry>,
  limit: number = LIVE_CARD_LIMIT,
): ReadonlySet<string> {
  return new Set(
    entries
      .filter((entry) => entry.answerable)
      .slice(0, limit)
      .map((entry) => entry.key),
  );
}

/** A secret or link card: typed text must never go to the thread as an answer or a message. */
export function isUserOnlyRequest(thread: EnvironmentThreadShell): boolean {
  return thread.source.pendingRuntimeRequest?.userOnly === true;
}
