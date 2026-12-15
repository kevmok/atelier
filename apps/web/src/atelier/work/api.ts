import { recordHandoff } from "../home/DayPlan";
import { QueueRequestError, request } from "../queue/api";
import { parseQueueCard, type QueueCard } from "../queue/model";
import { captureCardBody, cardLinkPatch, instructedLogEntry, type WorkVia } from "./work.logic";

/** The queue writes "Work on this" and quick capture make. Fixtures stand in for it in tests. */
export interface WorkQueue {
  /** `PATCH /cards/:id` with the thread id and its `t3:` link. */
  readonly link: (cardId: string, threadId: string) => Promise<QueueCard>;
  /** `POST /cards/:id/reply-log` with `instructed`. */
  readonly logInstructed: (
    cardId: string,
    text: string,
    threadId: string,
    via: WorkVia,
  ) => Promise<void>;
  /** `POST /cards` for a captured task. */
  readonly createCard: (body: ReturnType<typeof captureCardBody>) => Promise<QueueCard>;
}

function readCard(body: unknown): QueueCard {
  const card = parseQueueCard((body as { card?: unknown } | null)?.card);
  if (card !== null) return card;
  const result = (body as { result?: unknown; reason?: unknown } | null)?.result;
  const reason = (body as { reason?: unknown } | null)?.reason;
  throw new QueueRequestError({
    reachable: true,
    status: null,
    detail:
      typeof reason === "string"
        ? reason
        : `The queue sent back no card${typeof result === "string" ? ` (${result})` : ""}.`,
  });
}

const cardPath = (id: string, action?: string) =>
  `/cards/${encodeURIComponent(id)}${action ? `/${action}` : ""}`;

export const workQueueApi: WorkQueue = {
  link: async (cardId, threadId) =>
    readCard(await request(cardPath(cardId), { method: "PATCH", body: cardLinkPatch(threadId) })),
  logInstructed: async (cardId, text, threadId, via) => {
    await request(cardPath(cardId, "reply-log"), {
      method: "POST",
      body: instructedLogEntry(text, threadId, via),
    });
  },
  createCard: async (body) => readCard(await request("/cards", { method: "POST", body })),
};

/**
 * Links a card to the thread now working on it. The link must land; the learning-log entry
 * after it helps ranking only, so its failure stays quiet, as on the card's own buttons.
 */
export async function linkCardToThread(
  queue: WorkQueue,
  input: {
    readonly cardId: string;
    readonly threadId: string;
    readonly text: string;
    readonly via: WorkVia;
  },
): Promise<QueueCard> {
  if (queue === workQueueApi) recordHandoff(input.cardId, input.threadId, Date.now());
  const card = await queue.link(input.cardId, input.threadId);
  await queue.logInstructed(input.cardId, input.text, input.threadId, input.via).catch(() => {});
  return card;
}
