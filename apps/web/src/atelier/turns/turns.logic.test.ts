import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { FIXTURE_NOW_MS, fixtureThreadShells } from "../fixtures";
import { selectNeedsYou } from "../needsYou.logic";
import { readClosingAsk } from "./closingAsk.logic";
import { withoutCoveredAsks } from "./coveredCards.logic";
import { readTurn } from "./TurnReader";
import { selectTurnRows, threadRef, unreadTurns, type TurnRecords } from "./turns.logic";

const HOUR = 60 * 60 * 1000;
const iso = (hoursAgo: number) => new Date(FIXTURE_NOW_MS - hoursAgo * HOUR).toISOString();
const scope = { now: iso(0), delegatedUnderParent: new Set<string>() };
const base = fixtureThreadShells(FIXTURE_NOW_MS, { includeQuiet: true }).find(
  (thread) => thread.id === "fx-done",
)!;

/** A thread whose last run ended `hoursAgo`, which the user last opened before that. */
function ended(hoursAgo: number, extra: Partial<EnvironmentThreadShell> = {}) {
  return {
    ...base,
    runtime: { ...base.runtime!, status: "completed" },
    latestRun: { ...base.latestRun!, status: "completed", completedAt: iso(hoursAgo) },
    latestUserAuthoredMessageAt: iso(hoursAgo + 1),
    lastVisitedAt: iso(hoursAgo + 1),
    ...extra,
  } satisfies EnvironmentThreadShell;
}
const key = threadKey(threadRef(base));
const runId = base.latestRun!.runId;
const record = (extra: Partial<TurnRecords[string]> = {}): TurnRecords => ({
  [key]: { runId, at: iso(1), ask: null, routine: false, ...extra },
});
const ask = { text: "Should I send it?", count: 1 };

describe("readClosingAsk", () => {
  it("finds a question in the closing lines, even with a note after it", () => {
    expect(
      readClosingAsk("The draft is ready.\n\nShould I post it in Maya's thread?\n\nLint is clean."),
    ).toEqual({ text: "Should I post it in Maya's thread?", count: 1 });
  });

  it("shows the first of a list of questions and counts the rest", () => {
    expect(
      readClosingAsk(
        "Three things to settle:\n\n1. Does the **Atlas** demo go first?\n2. One repo? Or one per demo?\n3. Who reviews it?",
      ),
    ).toEqual({ text: "Does the Atlas demo go first?", count: 3 });
  });

  it("hears an agent that holds its work without a question mark", () => {
    for (const text of [
      "I have not changed anything. Tell me which you want.",
      "The post is still waiting on your go-ahead.",
      "Reply OK and I'll write all four pages.",
      "Once you approve the plan, I'll start.",
    ]) {
      expect(readClosingAsk(text)?.count, text).toBe(1);
    }
  });

  it("ignores questions that belong to someone else or to the middle of the message", () => {
    expect(
      readClosingAsk("Sent to Sam:\n\n> can you check the dates?\n\nThe link works."),
    ).toBeNull();
    expect(readClosingAsk("```\nwhat is this?\n```\nThat command lists the files.")).toBeNull();
    expect(
      readClosingAsk('Home should answer "What do I start with?" and nothing else.'),
    ).toBeNull();
    expect(
      readClosingAsk(`Why did it fail? The token had expired. ${"It works now. ".repeat(60)}`),
    ).toBeNull();
  });

  it("does not wait on an optional extra", () => {
    expect(
      readClosingAsk("The report is sent. If you'd rather keep it short, tell me what to cut."),
    ).toBeNull();
    expect(readClosingAsk("I fixed the link and checked that it opens.")).toBeNull();
  });
});

describe("marks", () => {
  const selected = (thread: EnvironmentThreadShell, turns: TurnRecords) => ({
    yours: selectNeedsYou([thread], { ...scope, turns }).map((entry) => entry.status),
    working: selectTurnRows([thread], turns, scope).working.length,
    finished: selectTurnRows([thread], turns, scope).finished.length,
  });

  it("puts a finished run under your turn when it closed with a question", () => {
    expect(selected(ended(1), record({ ask }))).toEqual({
      yours: ["asked"],
      working: 0,
      finished: 0,
    });
  });

  it("keeps a question after the user opens the thread, until they reply", () => {
    const opened = ended(1, { lastVisitedAt: iso(0.5) });
    expect(selected(opened, record({ ask })).yours).toEqual(["asked"]);
    const replied = ended(1, { latestUserAuthoredMessageAt: iso(0.5) });
    expect(selected(replied, record({ ask })).yours).toEqual([]);
  });

  it("clears finished work once the user opens it", () => {
    expect(selected(ended(1), record()).finished).toBe(1);
    expect(selected(ended(1, { lastVisitedAt: null }), record()).finished).toBe(1);
    expect(selected(ended(1, { lastVisitedAt: iso(0.5) }), record()).finished).toBe(0);
  });

  it("lets old questions and old results go quiet", () => {
    expect(selected(ended(8 * 24), record({ ask })).yours).toEqual([]);
    expect(selected(ended(4 * 24), record()).finished).toBe(0);
  });

  it("stays quiet about scheduled runs until the user writes in that thread", () => {
    expect(selected(ended(1), record({ ask, routine: true }))).toEqual({
      yours: [],
      working: 0,
      finished: 0,
    });
    const running = fixtureThreadShells(FIXTURE_NOW_MS, { includeQuiet: true }).find(
      (thread) => thread.id === "fx-working",
    )!;
    const id = threadKey(threadRef(running));
    const routine = { [id]: { runId: "old", at: iso(2), ask: null, routine: true } };
    expect(selectTurnRows([running], routine, scope).working).toHaveLength(0);
    const joined = { ...running, latestUserAuthoredMessageAt: iso(1) };
    expect(selectTurnRows([joined], routine, scope).working).toHaveLength(1);
  });

  it("reads each finished run once, and never one that is archived, done or too old", () => {
    expect(unreadTurns([ended(1)], {}, scope)).toHaveLength(1);
    expect(unreadTurns([ended(1)], record(), scope)).toHaveLength(0);
    expect(unreadTurns([ended(1)], record({ runId: "older-run" }), scope)).toHaveLength(1);
    expect(unreadTurns([ended(1, { archivedAt: iso(0) })], {}, scope)).toHaveLength(0);
    expect(unreadTurns([ended(1, { settledOverride: "settled" })], {}, scope)).toHaveLength(0);
    expect(unreadTurns([ended(8 * 24)], {}, scope)).toHaveLength(0);
  });
});

describe("readTurn", () => {
  const run = { id: "run-2", status: "completed" };
  const message = (role: string, text: string, extra: object = {}) => ({
    role,
    text,
    runId: "run-2",
    streaming: false,
    ...extra,
  });
  const read = (messages: object[], runs: object[] = [run]) =>
    readTurn({ messages, runs } as unknown as Parameters<typeof readTurn>[0], "run-2", iso(1));

  it("waits for the run and its last message to arrive", () => {
    expect(read([], [])).toBeNull();
    expect(
      read([message("user", "go"), message("assistant", "Wor", { streaming: true })]),
    ).toBeNull();
  });

  it("keeps the closing question and spots a scheduled prompt", () => {
    expect(read([message("user", "go"), message("assistant", "Ready. Send it?")])).toMatchObject({
      ask: { text: "Send it?" },
      routine: false,
    });
    const scheduled = message("user", "sweep", { scheduledTaskId: "task-1" });
    expect(read([scheduled, message("assistant", "2 cards.")])).toMatchObject({
      ask: null,
      routine: true,
    });
  });
});

describe("withoutCoveredAsks", () => {
  const card = { kind: "ask", thread_id: `t3:${base.id}`, updated_at: iso(1) } as const;

  it("drops a card for a thread that already shows, or that the user has answered since", () => {
    expect(withoutCoveredAsks([card], [ended(2)], new Set([base.id as string]))).toEqual([]);
    const answered = ended(2, { latestUserAuthoredMessageAt: iso(0.5) });
    expect(withoutCoveredAsks([card], [answered], new Set())).toEqual([]);
  });

  it("keeps everything else", () => {
    const kept = [card, { ...card, kind: "action" as const }, { ...card, thread_id: null }];
    expect(withoutCoveredAsks(kept, [ended(3)], new Set())).toEqual(kept);
  });
});
