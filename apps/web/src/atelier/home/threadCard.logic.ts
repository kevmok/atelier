import { classifySourceLink, normalizeThreadId } from "../queue/links.logic";
import type { QueueCard } from "../queue/model";
import type { Plan } from "./plan.logic";

/** The open card a thread works on: the one last sent to it, else one that names the thread. */
export function cardForThread(
  cards: readonly QueueCard[],
  handoffs: Plan["handoffs"],
  threadId: string,
): QueueCard | null {
  const sent = cards
    .filter(({ id }) => handoffs[id]?.thread === threadId)
    .toSorted((a, b) => handoffs[b.id]!.at - handoffs[a.id]!.at)[0];
  if (sent) return sent;
  const named = cards.find(
    (card) => card.thread_id !== null && normalizeThreadId(card.thread_id) === threadId,
  );
  if (named) return named;
  return (
    cards.find((card) =>
      card.source_links.some((link) => {
        const { open } = classifySourceLink(link);
        return open.via === "thread" && open.threadId === threadId;
      }),
    ) ?? null
  );
}
