import { expect, it } from "vite-plus/test";

import { FIXTURE_NOW_MS } from "../fixtures";
import { applyClosedCard } from "../queue/feed.logic";
import { fixtureClosedCards } from "../queue/fixtures";
import { closedSince, recentlyClosed } from "./closed.logic";

const at = (iso: string) => Date.parse(iso);
const workdays = [1, 2, 3, 4, 5];

it("looks back to the last workday", () => {
  expect(closedSince(at("2026-12-22T15:00:00Z"), workdays)).toBe("2026-12-21");
  expect(closedSince(at("2026-12-21T15:00:00Z"), workdays)).toBe("2026-12-18");
  expect(closedSince(at("2026-12-20T15:00:00Z"), workdays)).toBe("2026-12-18");
  expect(closedSince(at("2026-12-21T15:00:00Z"), [])).toBe("2026-12-20");
  expect(closedSince(at("2026-12-21T15:00:00Z"), [1])).toBe("2026-12-14");
});

it("drops older cards", () => {
  const [card] = fixtureClosedCards(FIXTURE_NOW_MS);
  const now = at("2026-12-22T15:00:00Z");
  const closed = [
    { ...card!, id: "new", resolved_at: "2026-12-21T15:00:00.000Z" },
    { ...card!, id: "old", resolved_at: "2026-12-20T15:00:00.000Z" },
  ];
  expect(recentlyClosed(closed, now, workdays).map(({ id }) => id)).toEqual(["new"]);
});

it("keeps only what an agent closed, newest first, and lets a reopened card go", () => {
  const [first, second] = fixtureClosedCards(FIXTURE_NOW_MS);
  const list = applyClosedCard(applyClosedCard([], second!), first!);
  expect(list.map(({ id }) => id)).toEqual([first!.id, second!.id]);
  // The user's own Done has no note.
  expect(applyClosedCard(list, { ...first!, id: "mine", resolution_note: null })).toBe(list);
  expect(applyClosedCard(list, { ...first!, status: "open", resolution_note: null })).toEqual([
    second,
  ]);
});
