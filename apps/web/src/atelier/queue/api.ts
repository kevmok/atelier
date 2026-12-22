import { profile } from "../profile";
import * as Schema from "effect/Schema";

import { ATELIER_API } from "../config";
import { readCardList } from "./feed.logic";
import { parseQueueCard, type DismissReason, type QueueCard, type ReplyLogEntry } from "./model";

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
  readonly logReply: (id: string, entry: ReplyLogEntry) => Promise<void>;
}

/** One JSON call to the queue server. Spaces (../spaces/api.ts) share it. */
export async function request(
  path: string,
  init?: { method: "POST" | "PUT" | "PATCH" | "DELETE"; body: unknown },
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
  method: "POST" | "PATCH" = "POST",
): Promise<QueueCard> {
  const card = parseQueueCard(
    ((await request(path, { method, body })) as { card?: unknown } | null)?.card,
  );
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

export async function fetchOpenCards() {
  const list = readCardList(await request("/cards?status=open"));
  if (list === null) {
    throw new QueueRequestError({
      reachable: true,
      status: null,
      detail: "The queue sent back an unreadable list.",
    });
  }
  return list;
}

export const queueEventsUrl = `${ATELIER_API}/events`;

export const queueApi: QueueTransport = {
  resolve: (id) => cardWrite(cardPath(id, "resolve"), {}),
  snooze: (id, until) => cardWrite(cardPath(id, "snooze"), { until }),
  dismiss: (id, reason, note) =>
    cardWrite(cardPath(id, "dismiss"), note ? { reason, note } : { reason }),
  reopen: (id) => cardWrite(cardPath(id, "reopen"), {}),
  due: (id, deadline) => cardWrite(`/cards/${encodeURIComponent(id)}`, { deadline }, "PATCH"),
  logReply: async (id, entry) => {
    await request(cardPath(id, "reply-log"), { method: "POST", body: entry });
  },
};
