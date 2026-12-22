import { expect, it } from "vite-plus/test";

import { fixtureQueueCards, QUEUE_FIXTURE_IDS, QUEUE_FIXTURE_THREAD_ID } from "../queue/fixtures";
import { cardForThread } from "./threadCard.logic";

const cards = fixtureQueueCards(Date.parse("2026-12-22T15:12:00Z"));

it("finds the card a thread works on, the one last sent to it first", () => {
  expect(cardForThread(cards, {}, QUEUE_FIXTURE_THREAD_ID)?.id).toBe(QUEUE_FIXTURE_IDS.agent);
  const sent = (at: number) => ({ thread: QUEUE_FIXTURE_THREAD_ID, at });
  const handoffs = { [QUEUE_FIXTURE_IDS.ask]: sent(1), [QUEUE_FIXTURE_IDS.draft]: sent(2) };
  expect(cardForThread(cards, handoffs, QUEUE_FIXTURE_THREAD_ID)?.id).toBe(QUEUE_FIXTURE_IDS.draft);
  const linked = cards.map((card) => ({ ...card, thread_id: null }));
  expect(cardForThread(linked, {}, QUEUE_FIXTURE_THREAD_ID)?.id).toBe(QUEUE_FIXTURE_IDS.agent);
  expect(cardForThread(cards, {}, "another-thread")).toBeNull();
});
