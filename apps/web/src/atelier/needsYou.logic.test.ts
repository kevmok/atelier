import { describe, expect, it } from "vite-plus/test";

import { FIXTURE_KEYS, FIXTURE_NOW_MS, fixtureThreadShells } from "./fixtures";
import { selectLiveCardKeys, selectNeedsYou } from "./needsYou.logic";
import { activeReceipt, isReceiptFresh, receiptCollapsesCard, type SentReceipt } from "./receipts";

const now = new Date(FIXTURE_NOW_MS).toISOString();
const entries = selectNeedsYou(fixtureThreadShells(FIXTURE_NOW_MS, { includeQuiet: true }), {
  now,
  delegatedUnderParent: new Set(),
});

describe("selectNeedsYou", () => {
  it("keeps only threads that need the user, approvals and questions first, oldest wait first", () => {
    expect(entries.map((entry) => [entry.thread.id, entry.status])).toEqual([
      ["fx-parent", "approval"],
      ["fx-approval", "approval"],
      ["fx-secret", "input"],
      ["fx-multi", "input"],
      ["fx-question", "input"],
      ["fx-guest", "request"],
      ["fx-failed", "failed"],
      ["fx-limited", "limited"],
    ]);
  });

  it("leaves out working, done, archived, settled, snoozed and child threads", () => {
    const ids = new Set(entries.map((entry) => entry.thread.id));
    for (const id of ["fx-working", "fx-done", "fx-archived", "fx-settled", "fx-snoozed"]) {
      expect(ids.has(id as never)).toBe(false);
    }
    // The child's approval surfaces on its parent instead.
    expect(ids.has("fx-child" as never)).toBe(false);
  });

  it("wakes a snoozed thread once its snooze ends", () => {
    const later = new Date(FIXTURE_NOW_MS + 2 * 60 * 60 * 1000).toISOString();
    const woken = selectNeedsYou(fixtureThreadShells(FIXTURE_NOW_MS, { includeQuiet: true }), {
      now: later,
      delegatedUnderParent: new Set(),
    });
    expect(woken.some((entry) => entry.thread.id === "fx-snoozed")).toBe(true);
  });

  it("keys a request by its id so a new ask gets a new signature", () => {
    const approval = entries.find((entry) => entry.key === FIXTURE_KEYS.approval)!;
    expect(approval.signature).toBe("approval:fx-approval-req");
    const failed = entries.find((entry) => entry.key === FIXTURE_KEYS.failed)!;
    expect(failed.signature).toBe("fx-failed-run:failed");
  });

  it("mounts live cards only for answerable threads, up to the limit", () => {
    const keys = selectLiveCardKeys(entries, 3);
    expect([...keys]).toEqual([FIXTURE_KEYS.parent, FIXTURE_KEYS.approval, FIXTURE_KEYS.secret]);
    expect(selectLiveCardKeys(entries).has(FIXTURE_KEYS.failed)).toBe(false);
  });
});

describe("receipts", () => {
  const answered: SentReceipt = {
    signature: "input:req-1",
    kind: "answer",
    requestId: "req-1",
    text: "Stacked bars",
    at: 0,
  };
  const queued: SentReceipt = {
    signature: "approval:req-2",
    kind: "message",
    requestId: null,
    text: "go ahead",
    at: 0,
  };

  it("applies until the thread asks something new", () => {
    expect(activeReceipt(answered, "input:req-1", ["req-1"])).toBe(answered);
    expect(activeReceipt(answered, "input:req-1", [])).toBe(answered);
    expect(activeReceipt(answered, "input:req-3", ["req-3"])).toBeNull();
    expect(activeReceipt(answered, "input:req-1", ["req-1", "req-3"])).toBeNull();
  });

  it("never hides a pending approval behind a queued message", () => {
    const receipt = activeReceipt(queued, "approval:req-2", ["req-2"]);
    expect(receipt).toBe(queued);
    expect(receiptCollapsesCard(queued, ["req-2"], "approval")).toBe(false);
    expect(receiptCollapsesCard(queued, [], "approval")).toBe(true);
  });

  it("keeps an approval or question card open when it can't see its requests", () => {
    expect(receiptCollapsesCard(queued, null, "approval")).toBe(false);
    expect(receiptCollapsesCard(queued, null, "input")).toBe(false);
    expect(receiptCollapsesCard(queued, null, "failed")).toBe(true);
    expect(receiptCollapsesCard(answered, null, "input")).toBe(true);
  });

  it("lasts a day", () => {
    const day = 24 * 60 * 60 * 1000;
    expect(isReceiptFresh({ ...queued, at: 1_000 }, 1_000 + day - 1)).toBe(true);
    expect(isReceiptFresh({ ...queued, at: 1_000 }, 1_000 + day)).toBe(false);
  });
});
