import { afterEach, expect, it, vi } from "vite-plus/test";

import { QueueRequestError } from "../queue/api";
import { spacesApi } from "./api";

const SPACE = {
  id: "atlas",
  name: "Atlas",
  group_id: "grp-atlas",
  lead_thread_id: "thread-1",
  folders: ["/tmp/atlas"],
  importance: 0.75,
  catchup: null,
  catchup_at: null,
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
function stubFetch(status: number, reply: unknown): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    sent.push({
      url,
      method: init.method ?? "GET",
      contentType: headers.get("content-type"),
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    });
    return new Response(JSON.stringify(reply), { status });
  });
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("lists Spaces with open card counts when the server sends them", async () => {
  const sent = stubFetch(200, { spaces: [{ ...SPACE, open_cards: 3 }, SPACE] });
  const spaces = await spacesApi.list();
  expect(sent).toEqual([
    { url: "http://127.0.0.1:4410/spaces", method: "GET", contentType: null, body: null },
  ]);
  expect(spaces.map((space) => space.open_cards)).toEqual([3, null]);
});

it("creates, patches and deletes with JSON bodies", async () => {
  const sent = stubFetch(200, { space: SPACE });
  await spacesApi.create({
    name: "Atlas",
    group_id: "grp-atlas",
    lead_thread_id: null,
    folders: [],
    importance: 0.5,
  });
  await spacesApi.patch("atlas/x", { lead_thread_id: "thread-2" });
  await spacesApi.remove("atlas");
  expect(sent).toEqual([
    {
      url: "http://127.0.0.1:4410/spaces",
      method: "POST",
      contentType: "application/json",
      body: {
        name: "Atlas",
        group_id: "grp-atlas",
        lead_thread_id: null,
        folders: [],
        importance: 0.5,
      },
    },
    {
      url: "http://127.0.0.1:4410/spaces/atlas%2Fx",
      method: "PATCH",
      contentType: "application/json",
      body: { lead_thread_id: "thread-2" },
    },
    {
      url: "http://127.0.0.1:4410/spaces/atlas",
      method: "DELETE",
      contentType: "application/json",
      body: {},
    },
  ]);
});

it("turns a conflict into a QueueRequestError with the server's message", async () => {
  stubFetch(409, { error: { message: "A Project named Atlas exists." } });
  const error = await spacesApi
    .create({
      name: "Atlas",
      group_id: "grp-atlas",
      lead_thread_id: null,
      folders: [],
      importance: 0.5,
    })
    .catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(QueueRequestError);
  expect(error).toMatchObject({
    status: 409,
    reachable: true,
    detail: "A Project named Atlas exists.",
  });
});

it("rejects a reply that is not a Space", async () => {
  stubFetch(200, { space: { id: 4 } });
  await expect(spacesApi.patch("atlas", { name: "Atlas" })).rejects.toMatchObject({
    detail: "The queue sent back an unreadable project.",
  });
});
