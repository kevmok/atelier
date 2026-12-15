import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/** The statuses ThreadNotificationCoordinator announces as needing the user. */
const ATTENTION_STATUSES = ["approval", "input", "request", "failed", "limited"] as const;
export type AttentionStatus = (typeof ATTENTION_STATUSES)[number];

/** Live cards each hold their thread's detail stream open, so only this many mount. */
const LIVE_CARD_LIMIT = 8;

const STATUS_RANK: Record<AttentionStatus, number> = {
  approval: 0,
  input: 1,
  request: 2,
  failed: 3,
  limited: 4,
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
}

function isAttentionStatus(status: ThreadListStatus): status is AttentionStatus {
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
  options: { readonly now: string; readonly delegatedUnderParent: ReadonlySet<string> },
): ReadonlyArray<NeedsYouEntry> {
  const entries: NeedsYouEntry[] = [];
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    const ref = { environmentId: thread.environmentId, threadId: thread.id };
    if (isShownUnderParent(ref, thread.lineage, options.delegatedUnderParent)) continue;
    if (thread.settledOverride === "settled") continue;
    if (effectiveSnoozed(thread, { now: options.now })) continue;
    const status = resolveThreadListRowStatus(thread);
    if (!isAttentionStatus(status)) continue;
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
