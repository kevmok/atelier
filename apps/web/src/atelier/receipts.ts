import { minuteTick } from "@t3tools/client-runtime/clock";
import { useSyncExternalStore } from "react";
import { create } from "zustand";

import type { AttentionStatus } from "./needsYou.logic";

export type SentKind = "approval" | "answer" | "message";

export interface SentReceipt {
  /** The entry's attention signature when it was sent; a new ask no longer matches. */
  readonly signature: string;
  readonly kind: SentKind;
  /** The request the send answered, so a different pending request still shows. */
  readonly requestId: string | null;
  readonly text: string | null;
  readonly at: number;
}

const RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;

/** By thread key. Module scope, so a receipt survives leaving Home and coming back. */
export const useSentReceipts = create<Record<string, SentReceipt>>(() => ({}));

export function isReceiptFresh(receipt: SentReceipt, nowMs: number): boolean {
  return nowMs - receipt.at < RECEIPT_TTL_MS;
}

export function recordSentReceipt(key: string, receipt: Omit<SentReceipt, "at">): void {
  const at = Date.now();
  useSentReceipts.setState((existing) => {
    const kept = Object.entries(existing).filter(
      ([entryKey, entry]) => entryKey !== key && isReceiptFresh(entry, at),
    );
    return Object.fromEntries([...kept, [key, { ...receipt, at }]]);
  }, true);
}

const readMinuteMs = () => Date.parse(`${minuteTick.getSnapshot()}:00.000Z`);

/**
 * The thread's receipt while it is under a day old, checked on read. The check runs on the shared
 * minute clock, so a card re-renders only when its receipt expires, not every minute.
 */
export function useSentReceipt(key: string): SentReceipt | undefined {
  const receipt = useSentReceipts((state) => state[key]);
  const readFresh = () => receipt === undefined || isReceiptFresh(receipt, readMinuteMs());
  const fresh = useSyncExternalStore(minuteTick.subscribe, readFresh, readFresh);
  return fresh ? receipt : undefined;
}

/**
 * The receipt that still applies: same ask, and no pending request other than the one it
 * answered. A queued message never hides requests that are still waiting.
 */
export function activeReceipt(
  receipt: SentReceipt | undefined,
  signature: string,
  pendingRequestIds: ReadonlyArray<string>,
): SentReceipt | null {
  if (receipt === undefined || receipt.signature !== signature) return null;
  if (receipt.kind === "message") return receipt;
  return pendingRequestIds.every((id) => id === receipt.requestId) ? receipt : null;
}

/**
 * A receipt that replaces the card. A queued message shows as a note instead while a request
 * waits, and while one may: a card that can't see its requests (past the live-card limit, or
 * still loading them) keeps an approval or question card open.
 */
export function receiptCollapsesCard(
  receipt: SentReceipt,
  /** Null when the card can't see its requests. */
  pendingRequestIds: ReadonlyArray<string> | null,
  status: AttentionStatus,
): boolean {
  if (receipt.kind !== "message") return true;
  if (pendingRequestIds === null) return status !== "approval" && status !== "input";
  return pendingRequestIds.length === 0;
}
