import { afterEach, expect, it, vi } from "vite-plus/test";

import { QueueRequestError } from "../queue/api";
import { linkCardToThread, workQueueApi } from "./api";
import { captureCardBody } from "./work.logic";

const CARD = {
  id: "qc-1",
  kind: "action",
  action_kind: "prepare",
  title: "Draft the Q1 roadmap blurb",
  source_links: ["capture:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"],
  status: "open",
  created_at: "2026-12-10T12:00:00.000Z",
  updated_at: "2026-12-10T12:00:00.000Z",
};

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly contentType: string | null;
  readonly body: unknown;
}

// Every call goes to this fake, never to the live queue.
function stubFetch(reply: (sent: Sent) => { status: number; body: unknown }): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const request = {
      url,
      method: init.method ?? "GET",
      contentType: new Headers(init.headers).get("content-type"),
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    };
    sent.push(request);
    const { status, body } = reply(request);
    return new Response(JSON.stringify(body), { status });
  });
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("links a card: PATCH with the thread and its t3 link, then an instructed reply-log entry", async () => {
  const sent = stubFetch((request) =>
    request.method === "PATCH"
      ? {
          status: 200,
          body: { result: "updated", changed: true, card: { ...CARD, thread_id: "thread-42" } },
        }
      : { status: 201, body: { entry: { id: 1 } } },
  );
  const card = await linkCardToThread(workQueueApi, {
    cardId: "qc-1",
    threadId: "thread-42",
    text: "Help me with this",
    via: "new-thread",
  });
  expect(card.thread_id).toBe("thread-42");
  expect(sent).toEqual([
    {
      url: "http://127.0.0.1:4410/cards/qc-1",
      method: "PATCH",
      contentType: "application/json",
      body: { thread_id: "thread-42", add_source_links: ["t3:thread-42"] },
    },
    {
      url: "http://127.0.0.1:4410/cards/qc-1/reply-log",
      method: "POST",
      contentType: "application/json",
      body: {
        action: "instructed",
        text: "Help me with this",
        meta: { thread_id: "thread-42", via: "new-thread" },
      },
    },
  ]);
});

it("a failed link throws and skips the log; a failed log after a good link stays quiet", async () => {
  const refused = stubFetch(() => ({
    status: 404,
    body: { error: { code: "not_found", message: "no card qc-1" } },
  }));
  await expect(
    linkCardToThread(workQueueApi, {
      cardId: "qc-1",
      threadId: "t",
      text: "x",
      via: "existing-thread",
    }),
  ).rejects.toThrow("no card qc-1");
  expect(refused.map((request) => request.method)).toEqual(["PATCH"]);

  vi.unstubAllGlobals();
  const logDown = stubFetch((request) =>
    request.method === "PATCH"
      ? { status: 200, body: { card: { ...CARD, thread_id: "t" } } }
      : { status: 500, body: { error: { message: "disk full" } } },
  );
  const card = await linkCardToThread(workQueueApi, {
    cardId: "qc-1",
    threadId: "t",
    text: "x",
    via: "existing-thread",
  });
  expect(card.thread_id).toBe("t");
  expect(logDown.map((request) => request.method)).toEqual(["PATCH", "POST"]);
});

it("creates a captured card, and reads a rejection as the server's reason", async () => {
  const body = captureCardBody({
    text: "Draft the Q1 roadmap blurb",
    spaceId: "atlas",
    captureId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  });
  const sent = stubFetch(() => ({ status: 201, body: { result: "created", card: CARD } }));
  expect((await workQueueApi.createCard(body)).id).toBe("qc-1");
  expect(sent).toEqual([
    {
      url: "http://127.0.0.1:4410/cards",
      method: "POST",
      contentType: "application/json",
      body: {
        kind: "action",
        action_kind: "prepare",
        title: "Draft the Q1 roadmap blurb",
        source_links: ["capture:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"],
        confidence: 1,
        space_id: "atlas",
      },
    },
  ]);

  vi.unstubAllGlobals();
  stubFetch(() => ({ status: 200, body: { result: "suppressed", reason: "dismissed recently" } }));
  const error = await workQueueApi.createCard(body).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(QueueRequestError);
  expect((error as QueueRequestError).message).toBe("dismissed recently");
});
