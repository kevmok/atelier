import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { normalizeThreadId } from "../queue/links.logic";
import type { QueueCard } from "../queue/model";

/**
 * Drops the queue's "answer this thread" cards the live marks already cover: the thread shows as
 * your turn, or the user wrote in it after the card was made. The sweep closes the card later.
 */
export function withoutCoveredAsks<C extends Pick<QueueCard, "kind" | "thread_id" | "updated_at">>(
  cards: ReadonlyArray<C>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  yourTurn: ReadonlySet<string>,
): ReadonlyArray<C> {
  const byId = new Map(threads.map((thread) => [thread.id as string, thread]));
  return cards.filter((card) => {
    if (card.kind !== "ask" || !card.thread_id) return true;
    const id = normalizeThreadId(card.thread_id);
    if (yourTurn.has(id)) return false;
    const repliedAt = byId.get(id)?.latestUserAuthoredMessageAt;
    return !repliedAt || Date.parse(repliedAt) <= Date.parse(card.updated_at);
  });
}
