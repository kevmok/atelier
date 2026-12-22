import { parseQueueCard, type QueueCard } from "./model";
import { deadlineSortMs } from "./time.logic";

/** The server's rank order for open cards: score, then deadline, then oldest first. */
function compareCards(a: QueueCard, b: QueueCard): number {
  if (b.score !== a.score) return b.score - a.score;
  const byDeadline = deadlineSortMs(a.deadline) - deadlineSortMs(b.deadline);
  if (byDeadline !== 0 && !Number.isNaN(byDeadline)) return byDeadline;
  return a.created_at.localeCompare(b.created_at);
}

export function sortQueueCards(cards: ReadonlyArray<QueueCard>): ReadonlyArray<QueueCard> {
  return cards.filter((card) => card.status === "open").toSorted(compareCards);
}

/** One card's new state: an open card is added or replaced in rank; any other status leaves. */
export function applyQueueCard(
  cards: ReadonlyArray<QueueCard>,
  card: QueueCard,
): ReadonlyArray<QueueCard> {
  const index = cards.findIndex((existing) => existing.id === card.id);
  if (card.status !== "open") {
    return index === -1 ? cards : cards.filter((existing) => existing.id !== card.id);
  }
  const rest = index === -1 ? cards : cards.filter((existing) => existing.id !== card.id);
  return sortQueueCards([...rest, card]);
}

/** The cards agents closed, newest first: one with a note goes on top, any other change drops it. */
export function applyClosedCard(
  closed: ReadonlyArray<QueueCard>,
  card: QueueCard,
): ReadonlyArray<QueueCard> {
  const rest = closed.filter((existing) => existing.id !== card.id);
  if (card.status === "resolved" && card.resolution_note !== null) {
    return [card, ...rest].toSorted((a, b) =>
      (b.resolved_at ?? "").localeCompare(a.resolved_at ?? ""),
    );
  }
  return rest.length === closed.length ? closed : rest;
}

/**
 * A fresh `GET /cards` list plus the events that arrived while it loaded. Events written after
 * the server built the list (`updated_at >= generated_at`) are newer than it, so they win.
 */
export function mergeSnapshot(
  snapshot: ReadonlyArray<QueueCard>,
  generatedAt: string,
  arrivedDuringLoad: ReadonlyArray<QueueCard>,
): ReadonlyArray<QueueCard> {
  let cards = sortQueueCards(snapshot);
  for (const card of arrivedDuringLoad) {
    if (card.updated_at >= generatedAt) cards = applyQueueCard(cards, card);
  }
  return cards;
}

/** The cards in a `GET /cards` body, skipping any the client cannot read. */
export function readCardList(
  body: unknown,
): { cards: ReadonlyArray<QueueCard>; generatedAt: string } | null {
  if (typeof body !== "object" || body === null) return null;
  const { cards, generated_at: generatedAt } = body as Record<string, unknown>;
  if (!Array.isArray(cards) || typeof generatedAt !== "string") return null;
  return {
    cards: cards.flatMap((raw) => {
      const card = parseQueueCard(raw);
      return card === null ? [] : [card];
    }),
    generatedAt,
  };
}

export type QueueEvent =
  | { readonly type: "card"; readonly card: QueueCard }
  | { readonly type: "ready" }
  | { readonly type: "refetch" }
  | { readonly type: "ignore" };

/** One SSE message. `name` is the event field; the server's unnamed message is `ready`. */
export function readQueueEvent(name: string, data: string): QueueEvent {
  if (name === "heartbeat") return { type: "ignore" };
  // A Space's importance feeds every card's score, so a Space change can reorder the list.
  if (name === "space.updated") return { type: "refetch" };
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return { type: "ignore" };
  }
  if (name === "message") {
    const type = (payload as { type?: unknown } | null)?.type;
    return type === "ready" ? { type: "ready" } : { type: "ignore" };
  }
  if (name !== "card.upserted" && name !== "card.updated") return { type: "ignore" };
  const card = parseQueueCard((payload as { card?: unknown } | null)?.card);
  return card === null ? { type: "ignore" } : { type: "card", card };
}
