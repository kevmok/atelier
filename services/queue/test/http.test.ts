import assert from "node:assert/strict";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createQueueServer, type QueueServer } from "../src/server.ts";

let q: QueueServer;
let base: string;

before(async () => {
  q = createQueueServer({ dbPath: ":memory:", heartbeatMs: 50 });
  await new Promise<void>((resolve) => q.server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(q.server.address() as AddressInfo).port}`;
});
after(() => q.close());

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});
const card = {
  kind: "ask",
  action_kind: "reply",
  title: "HTTP test card",
  confidence: 0.9,
  source_links: ["https://example.slack.com/archives/C0HTTP0001/p1900000003000003"],
};

describe("CORS", () => {
  it("requests without an Origin get the desktop allow-origin", async () => {
    const r = await fetch(`${base}/health`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), "t3code://app");
    assert.equal(r.headers.get("access-control-allow-private-network"), "true");
    assert.equal(r.headers.get("vary"), "Origin");
  });

  it("preflight answers 204 with methods and headers", async () => {
    const r = await fetch(`${base}/cards`, {
      method: "OPTIONS",
      headers: {
        origin: "t3code://app",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get("access-control-allow-origin"), "t3code://app");
    assert.match(r.headers.get("access-control-allow-methods") ?? "", /POST/);
    assert.equal(r.headers.get("access-control-allow-headers"), "content-type");
  });

  it("echoes the dev origin", async () => {
    const r = await fetch(`${base}/health`, { headers: { origin: "t3code-dev://app" } });
    assert.equal(r.headers.get("access-control-allow-origin"), "t3code-dev://app");
  });

  it("rejects any other Origin with 403", async () => {
    for (const method of ["GET", "OPTIONS"]) {
      const r = await fetch(`${base}/cards`, {
        method,
        headers: { origin: "https://evil.example" },
      });
      assert.equal(r.status, 403, method);
      assert.equal(r.headers.get("access-control-allow-origin"), null);
    }
  });

  it("writes without JSON content-type get 415", async () => {
    const r = await fetch(`${base}/cards`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify(card),
    });
    assert.equal(r.status, 415);
    const form = await fetch(`${base}/health`, {
      method: "POST",
      body: new URLSearchParams({ a: "1" }),
    });
    assert.equal(form.status, 415);
  });
});

/** A raw request, so the test controls the Host header and sends the path as written. */
function raw(
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  const { port } = q.server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("Host header (DNS rebinding)", () => {
  it("answers 403 to any other host, before CORS or routing", async () => {
    const { port } = q.server.address() as AddressInfo;
    for (const host of [`attacker.example:${port}`, "127.0.0.1", `127.0.0.1:${port + 1}`]) {
      const r = await raw("/cards", { host });
      assert.equal(r.status, 403, host);
      assert.equal(JSON.parse(r.body).error.code, "forbidden_host");
    }
  });

  it("answers the published port, localhost and the compose name", async () => {
    const { port } = q.server.address() as AddressInfo;
    for (const host of [
      `127.0.0.1:${port}`,
      `localhost:${port}`,
      `queue:${port}`,
      `LOCALHOST:${port}`,
    ])
      assert.equal((await raw("/cards", { host })).status, 200, host);
  });

  it("an explicit allowedHosts list replaces the default", async () => {
    const other = createQueueServer({ dbPath: ":memory:", allowedHosts: ["queue:4410"] });
    await new Promise<void>((resolve) => other.server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(other.server.address() as AddressInfo).port}/health`;
    assert.equal((await fetch(url)).status, 403);
    await other.close();
  });
});

describe("bad request URLs", () => {
  it("answer 400 and the server keeps running", async () => {
    const r = await raw("//");
    assert.equal(r.status, 400);
    assert.equal(JSON.parse(r.body).error.code, "bad_request");
    assert.equal((await raw("//", { origin: "t3code://app" })).status, 400);
    assert.equal((await fetch(`${base}/health`)).status, 200);
  });
});

describe("API", () => {
  it("POST /health echoes the body", async () => {
    const r = await fetch(`${base}/health`, json({ from: "test" }));
    assert.deepEqual((await r.json()).received, { from: "test" });
  });

  it("bad JSON is 400, unknown route 404, wrong method 405", async () => {
    assert.equal(
      (
        await fetch(`${base}/cards`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{",
        })
      ).status,
      400,
    );
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal(
      (
        await fetch(`${base}/cards`, {
          method: "DELETE",
          headers: { "content-type": "application/json" },
        })
      ).status,
      405,
    );
  });

  it("upsert -> 201, repost -> 200 updated, resolve, repost -> suppressed, rejected -> 422", async () => {
    const c = await (await fetch(`${base}/cards`, json(card))).json();
    assert.equal(c.result, "created");
    const u = await fetch(`${base}/cards`, json({ ...card, title: "HTTP test card, reworded" }));
    assert.equal(u.status, 200);
    const ub = await u.json();
    assert.equal(ub.result, "updated");
    assert.equal(ub.card.id, c.card.id);
    const res = await fetch(`${base}/cards/${c.card.id}/resolve`, json({}));
    assert.equal((await res.json()).card.status, "resolved");
    const s = await (await fetch(`${base}/cards`, json(card))).json();
    assert.equal(s.result, "suppressed");
    assert.equal(s.matched_card_id, c.card.id);
    const low = await fetch(
      `${base}/cards`,
      json({ ...card, source_links: ["DEMO-9"], confidence: 0.1 }),
    );
    assert.equal(low.status, 422);
  });

  it("dismiss records the reason; GET /dismissals returns it", async () => {
    const c = await (
      await fetch(`${base}/cards`, json({ ...card, source_links: ["DEMO-500"] }))
    ).json();
    const d = await fetch(
      `${base}/cards/${c.card.id}/dismiss`,
      json({ reason: "stale", note: "old thread" }),
    );
    assert.equal((await d.json()).card.status, "dismissed");
    const list = await (await fetch(`${base}/dismissals?since=2000-01-01`)).json();
    assert.ok(
      list.dismissals.some(
        (x: { card_id: string; reason: string }) => x.card_id === c.card.id && x.reason === "stale",
      ),
    );
    assert.equal(
      (await fetch(`${base}/cards/${c.card.id}/dismiss`, json({ reason: "nah" }))).status,
      400,
    );
  });

  it("spaces CRUD and catch-up over HTTP", async () => {
    const s = await fetch(`${base}/spaces`, json({ id: "demo", name: "Demo", importance: 0.7 }));
    assert.equal(s.status, 201);
    const p = await fetch(`${base}/spaces/demo`, { ...json({ group_id: "g1" }), method: "PATCH" });
    assert.equal((await p.json()).space.group_id, "g1");
    const c = await fetch(`${base}/spaces/demo/catchup`, {
      ...json({ catchup: "All quiet." }),
      method: "PUT",
    });
    assert.equal((await c.json()).space.catchup, "All quiet.");
    const m = await fetch(
      `${base}/spaces/demo/meetings`,
      json({ title: "Sync", date: "2026-12-09", decisions: "Ship it" }),
    );
    assert.equal(m.status, 201);
    const g = await (await fetch(`${base}/spaces/demo`)).json();
    assert.deepEqual(g.space.meetings[0].decisions, ["Ship it"]);
    const del = await fetch(`${base}/spaces/demo`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
    });
    assert.equal(del.status, 200);
  });
});

describe("space emoji and section over HTTP", () => {
  const patch = (body: unknown) => ({ ...json(body), method: "PATCH" });

  it("create, list, get, patch, clear and catch-up all carry both fields", async () => {
    const c = await fetch(
      `${base}/spaces`,
      json({ id: "emo", name: "Emo", emoji: "🛠️", section: "work" }),
    );
    assert.equal(c.status, 201);
    const created = (await c.json()).space;
    assert.equal(created.emoji, "🛠️");
    assert.equal(created.section, "work");

    const list = await (await fetch(`${base}/spaces`)).json();
    const listed = list.spaces.find((x: { id: string }) => x.id === "emo");
    assert.equal(listed.emoji, "🛠️");
    assert.equal(listed.section, "work");
    for (const x of list.spaces) {
      assert.ok("emoji" in x && "section" in x, x.id);
    }

    const kept = await (await fetch(`${base}/spaces/emo`, patch({ name: "Emo 2" }))).json();
    assert.equal(kept.space.emoji, "🛠️");
    assert.equal(kept.space.section, "work");

    const p = await (
      await fetch(`${base}/spaces/emo`, patch({ emoji: "⚔️", section: "personal" }))
    ).json();
    assert.equal(p.space.emoji, "⚔️");
    assert.equal(p.space.section, "personal");

    const one = await (await fetch(`${base}/spaces/emo`)).json();
    assert.equal(one.space.emoji, "⚔️");
    assert.equal(one.space.section, "personal");

    const cu = await (
      await fetch(`${base}/spaces/emo/catchup`, { ...json({ catchup: "ok" }), method: "PUT" })
    ).json();
    assert.equal(cu.space.emoji, "⚔️");

    const cleared = await (
      await fetch(`${base}/spaces/emo`, patch({ emoji: null, section: null }))
    ).json();
    assert.equal(cleared.space.emoji, null);
    assert.equal(cleared.space.section, null);
  });

  it("bad emoji or section is a 400 with a message", async () => {
    await fetch(`${base}/spaces`, json({ id: "emo-bad", name: "Emo bad" }));
    for (const [body, re] of [
      [{ emoji: "x".repeat(17) }, /emoji is longer than 16/],
      [{ emoji: 1 }, /emoji must be a string/],
      [{ section: "home" }, /section must be one of: work, personal/],
    ] as const) {
      const r = await fetch(`${base}/spaces/emo-bad`, patch(body));
      assert.equal(r.status, 400, JSON.stringify(body));
      const e = (await r.json()).error;
      assert.equal(e.code, "bad_request");
      assert.match(e.message, re);
    }
    const r = await fetch(`${base}/spaces`, json({ name: "Nope", section: "Work" }));
    assert.equal(r.status, 400);
  });
});

describe("settings over HTTP", () => {
  const patch = (body: unknown, headers: Record<string, string> = {}) => ({
    ...json(body, headers),
    method: "PATCH",
  });

  it("GET defaults to null; PATCH sets and clears and returns the GET shape", async () => {
    const g = await fetch(`${base}/settings`);
    assert.equal(g.status, 200);
    assert.equal(g.headers.get("access-control-allow-origin"), "t3code://app");
    assert.deepEqual(await g.json(), { settings: { desk_thread_id: null } });

    const set = await fetch(`${base}/settings`, patch({ desk_thread_id: "thread-abc" }));
    assert.equal(set.status, 200);
    assert.deepEqual(await set.json(), { settings: { desk_thread_id: "thread-abc" } });
    assert.deepEqual(await (await fetch(`${base}/settings`)).json(), {
      settings: { desk_thread_id: "thread-abc" },
    });

    const clear = await fetch(`${base}/settings`, patch({ desk_thread_id: null }));
    assert.deepEqual(await clear.json(), { settings: { desk_thread_id: null } });
  });

  it("unknown keys and wrong types are 400s", async () => {
    for (const [body, re] of [
      [{ theme: "dark" }, /unknown setting: theme/],
      [{ desk_thread_id: 7 }, /desk_thread_id must be a string/],
      [{ desk_thread_id: "" }, /cannot be empty/],
      ["desk", /body must be a JSON object/],
    ] as const) {
      const r = await fetch(`${base}/settings`, patch(body));
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match((await r.json()).error.message, re);
    }
    const u = await (await fetch(`${base}/settings`, patch({ theme: "dark" }))).json();
    assert.deepEqual(u.error.unknown, ["theme"]);
    assert.deepEqual(u.error.allowed, ["desk_thread_id"]);
  });

  it("keeps the CORS, Origin and content-type rules", async () => {
    const pre = await fetch(`${base}/settings`, {
      method: "OPTIONS",
      headers: {
        origin: "t3code://app",
        "access-control-request-method": "PATCH",
        "access-control-request-headers": "content-type",
      },
    });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get("access-control-allow-methods") ?? "", /PATCH/);
    assert.equal(pre.headers.get("access-control-allow-headers"), "content-type");

    const evil = await fetch(
      `${base}/settings`,
      patch({ desk_thread_id: "x" }, { origin: "https://evil.example" }),
    );
    assert.equal(evil.status, 403);
    const plain = await fetch(`${base}/settings`, {
      method: "PATCH",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ desk_thread_id: "x" }),
    });
    assert.equal(plain.status, 415);
    const post = await fetch(`${base}/settings`, json({ desk_thread_id: "x" }));
    assert.equal(post.status, 405);
    assert.deepEqual(await (await fetch(`${base}/settings`)).json(), {
      settings: { desk_thread_id: null },
    });
  });
});

describe("SSE", () => {
  it("streams ready, heartbeat and card events on writes", async () => {
    const ac = new AbortController();
    const r = await fetch(`${base}/events`, { signal: ac.signal });
    assert.equal(r.headers.get("content-type"), "text/event-stream; charset=utf-8");
    assert.equal(r.headers.get("access-control-allow-origin"), "t3code://app");
    const reader = r.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const until = async (re: RegExp) => {
      const deadline = Date.now() + 3000;
      while (!re.test(text)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${re}; got:\n${text}`);
        const { value } = await reader.read();
        text += decoder.decode(value, { stream: true });
      }
    };
    await until(/"type":"ready"/);
    await until(/event: heartbeat/);
    const c = await (
      await fetch(`${base}/cards`, json({ ...card, source_links: ["DEMO-600"] }))
    ).json();
    await until(/event: card\.upserted\n/);
    await fetch(
      `${base}/cards/${c.card.id}/snooze`,
      json({ until: new Date(Date.now() + 3600_000).toISOString() }),
    );
    await until(/event: card\.updated\n/);
    await fetch(`${base}/spaces`, json({ id: "sse", name: "SSE" }));
    await until(/event: space\.updated\n/);
    await fetch(`${base}/settings`, { ...json({ desk_thread_id: "sse-desk" }), method: "PATCH" });
    await until(/event: settings\.updated\n/);
    assert.match(text, /"desk_thread_id":"sse-desk"/);
    await fetch(`${base}/settings`, { ...json({ desk_thread_id: null }), method: "PATCH" });
    assert.match(text, /"result":"created"/);
    assert.match(text, /"change":"snoozed"/);
    ac.abort();
  });
});
