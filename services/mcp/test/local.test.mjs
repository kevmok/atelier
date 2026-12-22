// Exercise the real MCP tools and queue HTTP handlers without opening sockets.
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createQueueServer } from "../../queue/src/server.ts";

process.env.QUEUE_URL = "http://queue:4410";
process.env.MCP_ALLOWED_HOSTS = "mcp:4411,127.0.0.1:4411,127.0.0.1:4511,localhost:4511";
const { buildServer, http } = await import("../src/server.ts");

function request(server, url, options = {}) {
  const { host, pathname, search } = new URL(url);
  const req = Readable.from(options.body ? [Buffer.from(options.body)] : []);
  req.method = options.method ?? "GET";
  req.url = pathname + search;
  req.headers = { host, ...options.headers };
  return new Promise((resolve) => {
    server.emit("request", req, {
      writeHead(status, headers) {
        this.init = { status, headers };
        return this;
      },
      end(body) {
        resolve(new Response(body, this.init));
      },
    });
  });
}

async function services(t) {
  const queue = createQueueServer({
    dbPath: ":memory:",
    allowedHosts: ["queue:4410", "127.0.0.1:4410", "127.0.0.1:4510", "localhost:4510"],
  });
  t.after(() => queue.close());
  t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(new URL(url).host, "queue:4410");
    assert.equal(options.redirect, "error");
    return request(queue.server, url, options);
  });

  const server = buildServer();
  const client = new Client({ name: "atelier-test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0]?.text);
    return JSON.parse(result.content[0].text);
  };
  return { queue, client, call };
}

test("mapped loopback ports, MCP health and a complete decision on a private queue", async (t) => {
  const { queue, call } = await services(t);
  for (const [server, port] of [
    [queue.server, 4510],
    [http, 4511],
  ]) {
    for (const host of ["127.0.0.1", "localhost"]) {
      const response = await request(server, `http://${host}:${port}/health`);
      assert.equal(response.status, 200);
      const health = await response.json();
      assert.equal(health.ok, true);
      if (server === http) {
        assert.equal(health.queue, "ok");
        assert.equal(health.tools, 15);
      }
    }
    assert.equal((await request(server, `http://example.invalid:${port}/health`)).status, 403);
    assert.equal((await request(server, `http://127.0.0.1:${port + 10}/health`)).status, 403);
  }

  const card = {
    kind: "ask",
    action_kind: "reply",
    title: "Confirm the venue",
    source_links: ["https://calendar.example.com/events/venue"],
    confidence: 0.9,
  };
  const created = await call("post_decision", card);
  assert.equal(created.result, "created");
  const changed = await call("post_decision", { ...card, title: "Confirm the new venue" });
  assert.equal(changed.result, "updated");
  assert.equal(changed.card_id, created.card_id);
  assert.equal((await call("list_decisions")).count, 1);
  const done = await call("resolve_decision", { card_id: created.card_id });
  assert.equal(done.result, "resolved");
  assert.equal((await call("post_decision", card)).result, "suppressed");
  assert.equal((await call("list_decisions")).count, 0);
});

test("Home can save waits and the MCP update tool can only write briefing sections", async (t) => {
  const { queue, client, call } = await services(t);
  const uri = "http://127.0.0.1:4510/briefing";
  const patch = (body) =>
    request(queue.server, uri, {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: "t3code://app" },
      body: JSON.stringify(body),
    });
  const read = () => call("get_home_brief");
  const first = await request(queue.server, uri);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), {
    at: "",
    meetings: [],
    outcomes: [],
    replies: [],
    waiting: [],
  });
  const waiting = [
    { card: "queue:1", person: "Kit", date: "2030-01-09", since: "2030-01-07T14:00:00Z" },
  ];
  const saved = await patch({ waiting });
  assert.equal(saved.status, 200);
  const initial = await read();
  assert.deepEqual(initial, await saved.json());
  assert.equal(initial.at, "");
  assert.deepEqual(initial.waiting, waiting);

  const updates = [];
  queue.hub.add(
    {
      writeHead() {},
      on() {},
      write(chunk) {
        if (chunk.includes("event: briefing.updated")) updates.push(chunk);
      },
      end() {},
    },
    {},
  );
  const meetings = [
    {
      title: "Seed library",
      start: "2030-01-08T14:00:00Z",
      end: "2030-01-08T14:30:00Z",
      prep: "Check the bin count",
      cardIds: ["queue:1"],
      talkingPoints: ["Which seeds need labels?"],
      url: "https://calendar.google.com/calendar/event?eid=example",
      choice: { go: true, why: "You keep the seed list." },
      background: [{ text: "Kit counted the bins.", url: "https://example.com/notes/bins" }],
    },
  ];
  const guide = [
    {
      id: "labels",
      card: "queue:1",
      say: "Send Kit the labels.",
      how: "Use the draft.",
      minutes: 5,
    },
    { id: "prep", meeting: meetings[0].url, say: "Get ready.", remindAt: "2030-01-08T13:30:00Z" },
  ];
  const build = [
    {
      id: "map",
      title: "Draw the seed map",
      why: "Every bin question needs it.",
      minutes: 90,
      thread: "sample-seeds",
      brief: "Help me draw the seed map.",
    },
  ];
  const outcomes = [{ title: "Label the bins", cards: ["queue:1"] }];
  const signals = [{ card: "queue:1", state: "waiting" }];
  const unavailable = ["Inbox"];
  const chats = [{ thread_id: "sample-seeds", project_id: "orchard" }];
  const settle = [{ thread_id: "sample-map", at: "2030-01-08T08:00:00Z", why: "It is done." }];
  const published = await call("update_home_brief", {
    guide,
    build,
    signals,
    unavailable,
    chats,
    settle,
    meetings,
    outcomes,
    calendarUnavailable: false,
  });
  assert.equal(published.result, "updated");
  assert.ok(Number.isFinite(Date.parse(published.at)));
  assert.equal(updates.length, 1);
  assert.deepEqual(JSON.parse(updates[0].split("data: ")[1]), { type: "briefing.updated" });
  const brief = await read();
  assert.deepEqual(brief, {
    ...initial,
    at: published.at,
    guide,
    guideAt: published.at,
    build,
    buildAt: published.at,
    signalsAt: published.at,
    signals,
    unavailable,
    chats,
    settle,
    meetings,
    outcomes,
    calendarUnavailable: false,
  });

  for (const args of [
    {},
    { meetings: [], waiting: [] },
    { signals: [{ card: "queue:1", state: "done" }] },
    { signalsAt: published.at },
    { guideAt: published.at },
    { guide: [{ ...guide[0], meeting: meetings[0].url }] },
    { guide: [{ ...guide[0], done: true }] },
    { build: [{ ...build[0], done: true }] },
    { build: [{ id: "map", title: "Draw the seed map" }] },
    { meetings: [{ ...meetings[0], choice: { go: true } }] },
    { chats: [{ thread_id: "sample-seeds" }] },
    { chats: [chats[0], chats[0]] },
    { settle: [{ thread_id: "sample-map" }] },
    { settle: [{ ...settle[0], at: "yesterday" }] },
    { settle: [{ ...settle[0], archive: true }] },
    { outcomes: [], at: "2030-01-08T00:00:00Z" },
    { calendarUnavailable: true, unexpected: 1 },
    { meetings: [{ ...meetings[0], sampleNotes: "private" }] },
    { replies: [{ card: "queue:1", person: "Kit", url: "not a link" }] },
  ]) {
    const rejected = await client.callTool({ name: "update_home_brief", arguments: args });
    assert.equal(rejected.isError, true, JSON.stringify(args));
  }
  assert.equal((await patch({ waiting: [], at: "forged" })).status, 400);
  assert.deepEqual(await read(), brief);
  assert.equal(updates.length, 1);

  const cleared = await patch({ waiting: [] });
  assert.deepEqual(await cleared.json(), { ...brief, waiting: [] });
  assert.equal(updates.length, 1);
  const replies = [
    {
      card: "queue:1",
      person: "Kit",
      url: "https://example.slack.com/archives/C0FAKE0001/p1900000000000500",
    },
  ];
  const last = await call("update_home_brief", { replies });
  assert.deepEqual(await read(), { ...brief, at: last.at, waiting: [], replies });
  assert.equal(updates.length, 2);
});

test("an agent cannot close a card the user reopened without newer evidence", async (t) => {
  const { queue, call } = await services(t);
  const { card_id } = await call("post_decision", {
    kind: "ask",
    action_kind: "decide",
    title: "Pick a venue",
    source_links: ["DEMO-9"],
    confidence: 0.9,
  });
  assert.equal((await call("resolve_decision", { card_id })).result, "resolved");
  assert.match(queue.store.getCard(card_id).resolution_note, /no reason given/);
  queue.store.reopenCard(card_id);
  const kept = await call("resolve_decision", { card_id, note: "looks done" });
  assert.equal(kept.result, "kept_open");
  assert.match(kept.reason, /reopened/);
  const [listed] = (await call("list_decisions")).cards;
  assert.ok(listed.reopened_at);
  const evidence_at = new Date(Date.now() + 1000).toISOString();
  assert.equal(
    (await call("resolve_decision", { card_id, note: "sent", evidence_at })).result,
    "resolved",
  );
});

test("a draft keeps the Slack conversation it goes to", async (t) => {
  const { call } = await services(t);
  const send_to = "https://example.slack.com/archives/D0FAKE0001";
  const { card_id } = await call("post_decision", {
    kind: "meeting_followup",
    action_kind: "follow_up",
    title: "Send Sam the notes",
    draft: "hi Sam, here are the notes",
    source_links: ["https://notes.example.com/launch-review"],
    confidence: 0.9,
    send_to,
  });
  const listed = async () => (await call("list_decisions")).cards.find((c) => c.id === card_id);
  assert.equal((await listed()).send_to, send_to);
  await call("update_decision", { card_id, title: "Send Sam the launch notes" });
  assert.equal((await listed()).send_to, send_to);
});

test("what the user says becomes their own change, and a promise waits for their yes", async (t) => {
  const { queue, client, call } = await services(t);
  const post = (key, over = {}) =>
    call("post_decision", {
      kind: "meeting_followup",
      action_kind: "send",
      title: `Send Kit the ${key} list`,
      confidence: 0.8,
      source_links: [`https://notes.example.com/${key}`],
      ...over,
    });
  const seeds = await post("seed");
  const bins = await post("bin", { confirm: true });
  assert.equal(
    (await call("list_decisions")).cards.find((c) => c.id === bins.card_id).confirm,
    "asked",
  );
  const said = "leave the seeds for now, and yes I did promise the bins";
  const out = await call("change_cards", {
    said,
    changes: [
      { card: seeds.card_id, what: "hold" },
      { card: bins.card_id, what: "agree" },
    ],
  });
  assert.deepEqual(
    out.changes.map((c) => [c.what, c.title]),
    [
      ["hold", "Send Kit the seed list"],
      ["agree", "Send Kit the bin list"],
    ],
  );
  const { cards } = await call("list_decisions");
  assert.ok(cards.find((c) => c.id === seeds.card_id).held_at);
  assert.equal(cards.find((c) => c.id === bins.card_id).confirm, "agreed");
  const listed = await call("list_card_changes");
  assert.deepEqual(
    listed.changes.map((c) => [c.what, c.said]),
    [
      ["agree", said],
      ["hold", said],
    ],
  );
  const undone = await request(
    queue.server,
    `http://127.0.0.1:4510/card-changes/${out.changes[0].id}/undo`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  );
  assert.equal(undone.status, 200);
  assert.equal(queue.store.getCard(seeds.card_id).held_at, null);

  for (const args of [
    { changes: [{ card: seeds.card_id, what: "hold" }] },
    { said, changes: [{ card: seeds.card_id, what: "send" }] },
    { said, changes: [{ card: "gone", what: "hold" }] },
    { said, changes: [{ card: seeds.card_id, what: "date", date: "soon" }] },
  ]) {
    const rejected = await client.callTool({ name: "change_cards", arguments: args });
    assert.equal(rejected.isError, true, JSON.stringify(args));
  }
  assert.equal(queue.store.getCard(seeds.card_id).held_at, null);
});

test("projects: list, update around what the user set, suggest once", async (t) => {
  const { queue, call } = await services(t);
  const http = async (method, path, body) => {
    const response = await request(queue.server, `http://queue:4410${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.json();
  };
  await http("POST", "/spaces", { name: "Orchard", goal: "Three orchards" });
  await http("POST", "/spaces", { name: "Old barn", status: "done" });
  const BOARD = "https://linear.app/example/project/orchard-0a1b";

  const updated = await call("update_project", {
    project_id: "orchard",
    goal: "Two orchards",
    role: "helping",
    led_by: "Robin",
    next_step: "Pick the first orchard",
    next_who: null,
    add_links: [{ url: BOARD, label: "Orchard in Linear" }],
    notes: [{ text: "Created DEMO-12: Pick the first orchard" }],
  });
  assert.equal(updated.result, "updated");
  assert.deepEqual(updated.kept, ["goal"]);
  assert.equal((await call("update_project", { project_id: "orchard" })).result, "unchanged");

  const { projects } = await call("list_projects");
  assert.deepEqual(
    projects.map((p) => [p.id, p.goal, p.next_step, p.set_by_user, p.links.length]),
    [["orchard", "Three orchards", "Pick the first orchard", ["goal", "name"], 1]],
  );
  assert.ok(projects[0].checked_at);
  assert.equal((await call("list_projects", { all: true })).projects.length, 2);

  const suggestion = { name: "Harvest plan", catchup: "Robin asked you to help on Tuesday." };
  assert.deepEqual(await call("suggest_project", suggestion), {
    result: "suggested",
    project_id: "harvest-plan",
  });
  const again = await call("suggest_project", {
    ...suggestion,
    name: "Fruit",
    add_links: [{ url: `${BOARD}/` }],
  });
  assert.equal(again.result, "conflict");
  assert.equal(again.project_id, "orchard");

  // Status is the user's to change, so the tool needs their words for it.
  const done = { project_id: "orchard", status: "done", goal: "One orchard" };
  assert.equal((await call("update_project", done)).result, "error");
  const told = await call("update_project", { ...done, user_said: "orchard is done, just one" });
  assert.deepEqual(told.kept, []);
  const response = await request(queue.server, "http://queue:4410/spaces/orchard");
  const { space } = await response.json();
  assert.deepEqual([space.status, space.goal], ["done", "One orchard"]);
  assert.ok(space.log.some((line) => line.by === "user" && line.text.includes("just one")));
});
