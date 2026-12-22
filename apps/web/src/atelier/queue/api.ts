import { profile } from "../profile";
import * as Schema from "effect/Schema";

import { ATELIER_API } from "../config";
import { readCardList } from "./feed.logic";
import {
  parseCardChanges,
  parseQueueCard,
  type CardChange,
  type CardChangeInput,
  type DismissReason,
  type QueueCard,
  type ReplyLogEntry,
} from "./model";

/** The queue could not be reached, said no (`status`), or sent something unreadable. */
export class QueueRequestError extends Schema.TaggedError<QueueRequestError>()(
  "QueueRequestError",
  {
    reachable: Schema.Boolean,
    status: Schema.NullOr(Schema.Number),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

/** The writes a card makes. Fixtures implement it in memory; the live one is `queueApi`. */
export interface QueueTransport {
  readonly resolve: (id: string) => Promise<QueueCard>;
  readonly snooze: (id: string, until: string) => Promise<QueueCard>;
  readonly dismiss: (id: string, reason: DismissReason, note: string | null) => Promise<QueueCard>;
  readonly reopen: (id: string) => Promise<QueueCard>;
  /** A date (YYYY-MM-DD) or null for none. */
  readonly due: (id: string, deadline: string | null) => Promise<QueueCard>;
  /** Keeps the user's edit of a draft and what it started from; null goes back to the agent's. */
  readonly saveDraft: (id: string, text: string | null, base: string | null) => Promise<QueueCard>;
  /** Applies the user's own changes, all or none. Each one can be undone. */
  readonly change: (changes: ReadonlyArray<CardChangeInput>) => Promise<{
    readonly cards: ReadonlyArray<QueueCard>;
    readonly changes: ReadonlyArray<CardChange>;
  }>;
  readonly undoChange: (id: number) => Promise<QueueCard>;
  /** What changed since then, newest first. */
  readonly changes: (since: string) => Promise<ReadonlyArray<CardChange>>;
  /** Cards agents closed lately, newest first. */
  readonly closed: () => Promise<ReadonlyArray<QueueCard>>;
  readonly logReply: (id: string, entry: ReplyLogEntry) => Promise<void>;
}

/** One JSON call to the queue server. Spaces (../spaces/api.ts) share it. */
export async function request(
  path: string,
  init?: {
    method: "POST" | "PUT" | "PATCH" | "DELETE";
    body: unknown;
    /** Finishes even when the window reloads meanwhile. For small bodies only. */
    keepalive?: boolean;
  },
): Promise<unknown> {
  if (profile.demo) {
    throw new QueueRequestError({
      reachable: false,
      status: null,
      detail: "Atelier demo uses sample data only.",
    });
  }
  let response: Response;
  try {
    response = await fetch(`${ATELIER_API}${path}`, {
      method: init?.method ?? "GET",
      // The queue rejects writes without this header (415), so every write sends it.
      ...(init
        ? {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(init.body),
            keepalive: init.keepalive === true,
          }
        : {}),
    });
  } catch (cause) {
    throw new QueueRequestError({
      reachable: false,
      status: null,
      detail: cause instanceof Error ? cause.message : String(cause),
    });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
    throw new QueueRequestError({
      reachable: true,
      status: response.status,
      detail: typeof message === "string" ? message : `HTTP ${response.status}`,
    });
  }
  return body;
}

async function cardWrite(
  path: string,
  body: unknown,
  method: "POST" | "PATCH" | "PUT" = "POST",
): Promise<QueueCard> {
  const init = { method, body, keepalive: method === "PUT" };
  const card = parseQueueCard(((await request(path, init)) as { card?: unknown } | null)?.card);
  if (card === null) {
    throw new QueueRequestError({
      reachable: true,
      status: null,
      detail: "The queue sent back an unreadable card.",
    });
  }
  return card;
}

const cardPath = (id: string, action: string) => `/cards/${encodeURIComponent(id)}/${action}`;

async function fetchCards(query: string) {
  const list = readCardList(await request(`/cards?${query}`));
  if (list === null) {
    throw new QueueRequestError({
      reachable: true,
      status: null,
      detail: "The queue sent back an unreadable list.",
    });
  }
  return list;
}

export const fetchOpenCards = () => fetchCards("status=open");

export const queueEventsUrl = `${ATELIER_API}/events`;

export const queueApi: QueueTransport = {
  resolve: (id) => cardWrite(cardPath(id, "resolve"), {}),
  snooze: (id, until) => cardWrite(cardPath(id, "snooze"), { until }),
  dismiss: (id, reason, note) =>
    cardWrite(cardPath(id, "dismiss"), note ? { reason, note } : { reason }),
  reopen: (id) => cardWrite(cardPath(id, "reopen"), {}),
  due: (id, deadline) => cardWrite(`/cards/${encodeURIComponent(id)}`, { deadline }, "PATCH"),
  saveDraft: (id, text, base) => cardWrite(cardPath(id, "draft"), { text, base }, "PUT"),
  change: async (changes) => {
    const body = await request("/card-changes", { method: "POST", body: { changes } });
    const cards = (body as { cards?: unknown } | null)?.cards;
    return {
      cards: (Array.isArray(cards) ? cards : []).flatMap((raw) => parseQueueCard(raw) ?? []),
      changes: parseCardChanges(body),
    };
  },
  undoChange: (id) => cardWrite(`/card-changes/${id}/undo`, {}),
  changes: async (since) =>
    parseCardChanges(await request(`/card-changes?since=${encodeURIComponent(since)}`)),
  closed: async () =>
    (await fetchCards("status=resolved&limit=100")).cards.filter(
      (card) => card.resolution_note !== null,
    ),
  logReply: async (id, entry) => {
    await request(cardPath(id, "reply-log"), { method: "POST", body: entry });
  },
};
