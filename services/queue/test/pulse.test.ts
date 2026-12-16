import "./helpers/test-profile.ts";
// Sweep run log, GET /pulse, Space open_cards, and the additive migration.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, beforeEach, describe, it } from "node:test";
import { createPulse } from "../src/pulse.ts";
import { openDb } from "../src/db.ts";
import { createQueueServer, type QueueServer } from "../src/server.ts";
import { createStore, type Store } from "../src/store.ts";

const post = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("sweep run log (store)", () => {
  let clock: number;
  let store: Store;
  let events: string[];
  beforeEach(() => {
    clock = Date.parse("2026-12-10T21:00:00Z");
    events = [];
    store = createStore({ db: openDb(":memory:"), now: () => clock, emit: (e) => events.push(e) });
  });

  it("stores a run with counts; missing counts are 0 and finished_at defaults to now", () => {
    const { run, warnings } = store.logSweepRun({
      started_at: "2026-12-10T14:55:00-06:00",
      status: "ok",
      counts: { created: 2, updated: 1, resolved: 3, bogus: 1 },
      note: "top new card: Reply to Rob",
      thread_id: "mcp:abc",
    });
    assert.deepEqual(run, {
      id: 1,
      started_at: "2026-12-10T20:55:00.000Z",
      finished_at: "2026-12-10T21:00:00.000Z",
      status: "ok",
      counts: {
        created: 2,
        updated: 1,
        suppressed: 0,
        rejected: 0,
        resolved: 3,
        skipped_like_dismissed: 0,
      },
      note: "top new card: Reply to Rob",
      thread_id: "mcp:abc",
    });
    assert.deepEqual(warnings, ["ignored unknown count: bogus"]);
    assert.deepEqual(events, ["sweep.logged"]);
  });

  it("omits thread_id when absent; note is null", () => {
    const { run } = store.logSweepRun({ started_at: "2026-12-10T08:00", status: "skipped" });
    assert.equal("thread_id" in run, false);
    assert.equal(run.note, null);
    assert.equal(run.started_at, "2026-12-10T14:00:00.000Z", "no offset = US Central");
  });

  it("validates status, times and counts", () => {
    const base = { started_at: "2026-12-10T20:00:00Z", status: "ok" };
    assert.throws(() => store.logSweepRun({ ...base, status: "done" }), /status must be one of/);
    assert.throws(() => store.logSweepRun({ status: "ok" }), /started_at is required/);
    assert.throws(() => store.logSweepRun({ ...base, started_at: "2026-12-10" }), /ISO datetime/);
    assert.throws(
      () => store.logSweepRun({ ...base, finished_at: "2026-12-10T19:00:00Z" }),
      /before started_at/,
    );
    assert.throws(
      () => store.logSweepRun({ ...base, counts: { created: -1 } }),
      /counts.created must be a whole number/,
    );
    assert.throws(
      () => store.logSweepRun({ ...base, counts: [1] }),
      /counts must be a JSON object/,
    );
  });

  it("lists newest first, with a limit", () => {
    for (const h of ["09", "11", "10"])
      store.logSweepRun({ started_at: `2026-12-10T${h}:00:00-06:00`, status: "ok" });
    const all = store.listSweepRuns().runs.map((r) => r.started_at);
    assert.deepEqual(all, [
      "2026-12-10T17:00:00.000Z",
      "2026-12-10T16:00:00.000Z",
      "2026-12-10T15:00:00.000Z",
    ]);
    assert.equal(store.listSweepRuns({ limit: 1 }).runs.length, 1);
  });
});

describe("GET /pulse", () => {
  const hits = { up: 0, down: 0 };
  const fakes: Server[] = [];
  let q: QueueServer;
  let base: string;
  let clock: number;
  let targets: { up: string; down: string; slow: string; mcp: string };

  before(async () => {
    const mcp = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "mcp", queue: "ok", tools: 10 }));
    });
    const up = createServer((_req, res) => {
      hits.up++;
      res.writeHead(401).end("sign in");
    });
    const down = createServer((_req, res) => {
      hits.down++;
      res.writeHead(503).end();
    });
    const slow = createServer(() => {}); // never answers
    fakes.push(mcp, up, down, slow);
    targets = {
      mcp: await listen(mcp),
      up: await listen(up),
      down: await listen(down),
      slow: await listen(slow),
    };
    clock = Date.parse("2026-12-10T05:30:00Z"); // 23:30 CT on 12-09
    q = createQueueServer({
      dbPath: ":memory:",
      now: () => clock,
      pulse: {
        mcpUrl: targets.mcp,
        targets: [
          { name: "report", url: targets.up },
          { name: "broken", url: targets.down },
          { name: "slow", url: targets.slow },
        ],
        cacheMs: 60_000,
        timeoutMs: 300,
      },
    });
    base = await listen(q.server);
  });
  after(async () => {
    await q.close();
    for (const s of fakes) (s.closeAllConnections(), s.close());
  });

  it("returns exactly the agreed shape, with service checks and queue counts", async () => {
    const make = (n: number, kind: string, extra: Record<string, unknown> = {}) =>
      fetch(
        `${base}/cards`,
        post({
          kind,
          action_kind: "reply",
          title: `card ${n}`,
          confidence: 0.9,
          source_links: [`DEMO-${n}`],
          ...extra,
        }),
      ).then((r) => r.json());
    const late = await make(1, "ask");
    await make(2, "ask");
    await make(3, "action");
    const dismissMe = await make(4, "unsent_draft", { draft: "ok" });
    // Resolved at 23:30 CT on 12-09: not "today" once the clock passes midnight Central.
    await fetch(`${base}/cards/${late.card.id}/resolve`, post({}));
    clock = Date.parse("2026-12-10T06:30:00Z"); // 00:30 CT on 12-10
    await fetch(`${base}/cards/${dismissMe.card.id}/dismiss`, post({ reason: "stale" }));
    await fetch(
      `${base}/sweep-runs`,
      post({ started_at: "2026-12-10T00:20:00-06:00", status: "ok", counts: { created: 4 } }),
    );

    const p = await (await fetch(`${base}/pulse`)).json();
    assert.deepEqual(Object.keys(p), ["generated_at", "services", "sweep", "queue"]);
    assert.equal(p.generated_at, "2026-12-10T06:30:00.000Z");
    assert.deepEqual(p.queue, {
      open: 2,
      by_kind: { unsent_draft: 0, ask: 1, action: 1, meeting_followup: 0 },
      resolved_today: 0,
      dismissed_today: 1,
    });
    const byName = Object.fromEntries(
      p.services.map((s: { name: string }) => [s.name, s]),
    ) as Record<string, { ok: boolean; latency_ms: number; detail: string; url?: string }>;
    assert.deepEqual(
      p.services.map((s: { name: string }) => s.name),
      ["queue", "mcp", "report", "broken", "slow"],
    );
    assert.equal(byName.queue.ok, true);
    assert.equal(byName.queue.detail, "2 open cards");
    assert.equal(typeof byName.queue.latency_ms, "number");
    assert.deepEqual(
      { ok: byName.mcp.ok, detail: byName.mcp.detail },
      { ok: true, detail: "10 tools" },
    );
    assert.deepEqual(
      { ok: byName.report.ok, detail: byName.report.detail, url: byName.report.url },
      { ok: true, detail: "HTTP 401", url: targets.up },
    );
    assert.deepEqual(
      { ok: byName.broken.ok, detail: byName.broken.detail },
      { ok: false, detail: "HTTP 503" },
    );
    assert.deepEqual(
      { ok: byName.slow.ok, detail: byName.slow.detail },
      { ok: false, detail: "timed out after 300 ms" },
    );
    for (const s of p.services)
      assert.deepEqual(
        Object.keys(s).filter((k) => !["name", "ok", "latency_ms", "detail", "url"].includes(k)),
        [],
      );
    assert.equal(p.sweep.last_run.counts.created, 4);
    assert.deepEqual(p.sweep.recent, [p.sweep.last_run]);
  });

  it("caches service checks: a second call within the window makes no new requests", async () => {
    const before = { ...hits };
    const [a, b] = await Promise.all([
      fetch(`${base}/pulse`).then((r) => r.json()),
      fetch(`${base}/pulse`).then((r) => r.json()),
    ]);
    assert.deepEqual(hits, before);
    assert.equal(a.services.length, 5);
    assert.equal(b.services.length, 5);
  });

  it("GET /sweep-runs lists runs; POST validates", async () => {
    const r = await fetch(
      `${base}/sweep-runs`,
      post({ started_at: "2026-12-10T06:00:00Z", status: "error", note: "Slack search failed" }),
    );
    assert.equal(r.status, 201);
    const created = (await r.json()).run;
    assert.equal(created.status, "error");
    const list = await (await fetch(`${base}/sweep-runs?limit=1`)).json();
    assert.equal(list.runs.length, 1);
    assert.equal((await fetch(`${base}/sweep-runs`, post({ status: "ok" }))).status, 400);
    assert.equal((await fetch(`${base}/sweep-runs?limit=x`)).status, 400);
  });
});

describe("pulse targets file", () => {
  it("keeps a fresh profile local when the private targets file is absent", async (t) => {
    const db = openDb(":memory:");
    t.after(() => db.close());
    const store = createStore({ db });
    const fetch = t.mock.method(globalThis, "fetch", async () => Response.error());
    const pulse = createPulse(
      store,
      { targetsFile: join(tmpdir(), `missing-${crypto.randomUUID()}.json`) },
      Date.now,
    );
    assert.deepEqual(
      (await pulse.get()).services.map((check) => check.name),
      ["queue"],
    );
    assert.equal(fetch.mock.callCount(), 0);
  });

  it("is read on each refresh, and a bad file shows up as a failed entry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pulse-"));
    const file = join(dir, "targets.json");
    const site = createServer((_req, res) => res.writeHead(302, { location: "/login" }).end());
    const siteUrl = await listen(site);
    writeFileSync(file, JSON.stringify([{ name: "site", url: siteUrl }]));
    const q = createQueueServer({
      dbPath: ":memory:",
      pulse: { mcpUrl: null, targetsFile: file, cacheMs: 0 },
    });
    const base = await listen(q.server);
    try {
      let p = await (await fetch(`${base}/pulse`)).json();
      assert.deepEqual(
        p.services.map((s: { name: string; ok: boolean; detail: string }) => [
          s.name,
          s.ok,
          s.detail,
        ]),
        [
          ["queue", true, "0 open cards"],
          ["site", true, "HTTP 302"],
        ],
      );
      writeFileSync(file, "{not json");
      p = await (await fetch(`${base}/pulse`)).json();
      assert.equal(p.services[1].name, "pulse-targets");
      assert.equal(p.services[1].ok, false);
    } finally {
      await q.close();
      site.close();
    }
  });
});

describe("GET /spaces open_cards", () => {
  it("counts open cards per Space in the list and on one Space", async () => {
    const q = createQueueServer({ dbPath: ":memory:", pulse: { mcpUrl: null } });
    const base = await listen(q.server);
    try {
      await fetch(`${base}/spaces`, post({ id: "orchard", name: "Orchard" }));
      await fetch(`${base}/spaces`, post({ id: "quiet", name: "Quiet" }));
      const mk = (n: number) =>
        fetch(
          `${base}/cards`,
          post({
            kind: "ask",
            action_kind: "reply",
            title: `c${n}`,
            confidence: 0.9,
            source_links: [`DEMO-${n}`],
            space_id: "orchard",
          }),
        ).then((r) => r.json());
      await mk(1);
      const b = await mk(2);
      await fetch(`${base}/cards/${b.card.id}/resolve`, post({}));
      const { spaces } = await (await fetch(`${base}/spaces`)).json();
      assert.deepEqual(
        spaces.map((s: { id: string; open_cards: number }) => [s.id, s.open_cards]),
        [
          ["orchard", 1],
          ["quiet", 0],
        ],
      );
      const one = await (await fetch(`${base}/spaces/orchard`)).json();
      assert.equal(one.space.open_cards, 1);
    } finally {
      await q.close();
    }
  });
});

describe("additive migration", () => {
  it("adds sweep_runs, item_key and weak_keys to an existing DB without touching its rows", () => {
    const file = join(mkdtempSync(join(tmpdir(), "queue-db-")), "queue.db");
    let db = openDb(file);
    // Turn it back into a pre-change database that already holds a card.
    db.exec(
      "DROP TABLE sweep_runs; ALTER TABLE cards DROP COLUMN item_key; ALTER TABLE cards DROP COLUMN weak_keys;",
    );
    db.prepare(
      `INSERT INTO cards (id, kind, action_kind, title, source_links, identity_keys, confidence, created_at, updated_at)
       VALUES ('old-1', 'ask', 'reply', 'Old card', '["DEMO-1"]', '["linear:DEMO-1"]', 0.9, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    ).run();
    db.close();

    db = openDb(file);
    db.close();
    db = openDb(file); // idempotent
    const store = createStore({ db });
    const old = store.getCard("old-1");
    assert.equal(old.title, "Old card");
    assert.equal(old.updated_at, "2026-12-01T00:00:00.000Z");
    assert.equal(old.item_key, null);
    assert.deepEqual(old.weak_keys, []);
    assert.equal(store.logSweepRun({ started_at: "2026-12-10T20:00:00Z", status: "ok" }).run.id, 1);
    const raw = new DatabaseSync(file);
    assert.equal((raw.prepare("SELECT COUNT(*) AS n FROM cards").get() as { n: number }).n, 1);
    raw.close();
    db.close();
  });
});

it("reports a live MCP with a broken queue or no tools as down", async (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  const store = createStore({ db, now: Date.now, emit: () => {} });
  for (const health of [
    { queue: "unreachable", tools: 10 },
    { queue: "ok", tools: 0 },
    { queue: "ok", tools: 10 },
  ]) {
    const request = t.mock.method(globalThis, "fetch", async () =>
      Response.json({ ok: true, ...health }),
    );
    const pulse = createPulse(store, { mcpUrl: "http://mcp:4411" }, Date.now);
    const check = (await pulse.get()).services.find((s) => s.name === "mcp");
    assert.equal(check?.ok, health.queue === "ok" && health.tools > 0);
    assert.equal(request.mock.calls[0].arguments[0], "http://mcp:4411/health");
    assert.equal(request.mock.calls[0].arguments[1]?.redirect, "manual");
    request.mock.restore();
  }
});
