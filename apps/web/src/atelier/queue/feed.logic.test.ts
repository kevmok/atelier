import { describe, expect, it } from "vite-plus/test";

import { FIXTURE_NOW_MS } from "../fixtures";
import {
  applyQueueCard,
  mergeSnapshot,
  readCardList,
  readQueueEvent,
  sortQueueCards,
} from "./feed.logic";
import { fixtureQueueCards, QUEUE_FIXTURE_IDS } from "./fixtures";
import { parseQueueCard, type QueueCard } from "./model";

const cards = sortQueueCards(fixtureQueueCards(FIXTURE_NOW_MS));
const ids = (list: ReadonlyArray<QueueCard>) => list.map((card) => card.id);
const byId = (id: string) => cards.find((card) => card.id === id)!;

describe("applyQueueCard", () => {
  it("adds a new open card in rank order", () => {
    const fresh = { ...byId(QUEUE_FIXTURE_IDS.ask), id: "qc-new", score: 0.9 };
    expect(ids(applyQueueCard(cards, fresh))[0]).toBe("qc-new");
  });

  it("replaces an updated card and re-ranks it", () => {
    const bumped = { ...byId(QUEUE_FIXTURE_IDS.overdue), score: 0.95, title: "Now urgent" };
    const next = applyQueueCard(cards, bumped);
    expect(next).toHaveLength(cards.length);
    expect(next[0]).toEqual(bumped);
  });

  it("removes a card whose status leaves open, and ignores unknown closed cards", () => {
    for (const status of ["resolved", "snoozed", "dismissed"] as const) {
      const closed = { ...byId(QUEUE_FIXTURE_IDS.draft), status };
      expect(ids(applyQueueCard(cards, closed))).not.toContain(QUEUE_FIXTURE_IDS.draft);
    }
    const stranger = {
      ...byId(QUEUE_FIXTURE_IDS.draft),
      id: "qc-gone",
      status: "resolved" as const,
    };
    expect(applyQueueCard(cards, stranger)).toBe(cards);
  });

  it("puts a reopened card back", () => {
    const without = applyQueueCard(cards, { ...byId(QUEUE_FIXTURE_IDS.ask), status: "resolved" });
    expect(ids(applyQueueCard(without, byId(QUEUE_FIXTURE_IDS.ask)))).toEqual(ids(cards));
  });
});

describe("sortQueueCards", () => {
  it("ranks by score, then the earlier deadline, then the older card", () => {
    const base = byId(QUEUE_FIXTURE_IDS.ask);
    const list = sortQueueCards([
      { ...base, id: "c", score: 0.5, deadline: null, created_at: "2026-12-01T00:00:00.000Z" },
      {
        ...base,
        id: "b",
        score: 0.5,
        deadline: "2026-12-11",
        created_at: "2026-12-05T00:00:00.000Z",
      },
      {
        ...base,
        id: "a",
        score: 0.5,
        deadline: "2026-12-10T15:00:00Z",
        created_at: "2026-12-09T00:00:00.000Z",
      },
      { ...base, id: "top", score: 0.7 },
      { ...base, id: "d", score: 0.5, deadline: null, created_at: "2026-12-02T00:00:00.000Z" },
    ]);
    expect(ids(list)).toEqual(["top", "a", "b", "c", "d"]);
  });
});

describe("mergeSnapshot", () => {
  const generatedAt = "2026-12-10T18:00:00.000Z";

  it("keeps changes written after the list was built and drops older ones", () => {
    const snapshot = cards.filter((card) => card.id !== QUEUE_FIXTURE_IDS.ask);
    const newer = { ...byId(QUEUE_FIXTURE_IDS.ask), updated_at: "2026-12-10T18:00:01.000Z" };
    const older = {
      ...byId(QUEUE_FIXTURE_IDS.draft),
      status: "resolved" as const,
      updated_at: "2026-12-10T17:59:59.000Z",
    };
    const merged = mergeSnapshot(snapshot, generatedAt, [newer, older]);
    expect(ids(merged)).toContain(QUEUE_FIXTURE_IDS.ask);
    expect(ids(merged)).toContain(QUEUE_FIXTURE_IDS.draft);
  });

  it("applies a close that landed while the list loaded", () => {
    const closed = {
      ...byId(QUEUE_FIXTURE_IDS.draft),
      status: "dismissed" as const,
      updated_at: "2026-12-10T18:00:00.500Z",
    };
    expect(ids(mergeSnapshot(cards, generatedAt, [closed]))).not.toContain(QUEUE_FIXTURE_IDS.draft);
  });
});

describe("readQueueEvent", () => {
  const card = byId(QUEUE_FIXTURE_IDS.agent);

  it("reads card events, the ready message, and Space changes", () => {
    expect(
      readQueueEvent(
        "card.upserted",
        JSON.stringify({ type: "card.upserted", result: "created", card }),
      ),
    ).toEqual({ type: "card", card });
    expect(readQueueEvent("card.updated", JSON.stringify({ change: "resolved", card }))).toEqual({
      type: "card",
      card,
    });
    expect(readQueueEvent("message", JSON.stringify({ type: "ready" }))).toEqual({ type: "ready" });
    expect(readQueueEvent("space.updated", "{}")).toEqual({ type: "refetch" });
  });

  it("ignores heartbeats, bad JSON and unreadable cards", () => {
    expect(readQueueEvent("heartbeat", "{}")).toEqual({ type: "ignore" });
    expect(readQueueEvent("card.updated", "{nope")).toEqual({ type: "ignore" });
    expect(readQueueEvent("card.updated", JSON.stringify({ card: { id: "x" } }))).toEqual({
      type: "ignore",
    });
    expect(readQueueEvent("message", JSON.stringify({ type: "hello" }))).toEqual({
      type: "ignore",
    });
  });
});

describe("parseQueueCard and readCardList", () => {
  it("fills defaults for optional fields and rejects cards missing required ones", () => {
    const parsed = parseQueueCard({
      id: "x",
      kind: "ask",
      title: "T",
      status: "open",
      created_at: "a",
      updated_at: "b",
      urgency: "whatever",
      source_links: ["https://example.com", 3],
      score_parts: { deadline: 1 },
    });
    expect(parsed).toMatchObject({
      urgency: "normal",
      score: 0,
      source_links: ["https://example.com"],
      draft: null,
      asked_twice: false,
    });
    expect(parseQueueCard({ id: "x", kind: "memo", title: "T", status: "open" })).toBeNull();
  });

  it("skips unreadable cards in a list body", () => {
    const list = readCardList({ cards: [cards[0], { id: 1 }], generated_at: "now" });
    expect(list?.cards).toHaveLength(1);
    expect(readCardList({ cards: "nope" })).toBeNull();
  });
});
