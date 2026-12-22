import "./helpers/test-profile.ts";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, it } from "node:test";
import { openDb } from "../src/db.ts";
import { linkKey } from "../src/projects.ts";
import { createStore, type Store } from "../src/store.ts";

const BOARD = "https://linear.app/example/project/orchard-0a1b";
const PLAN = "https://www.notion.so/example/Orchard-plan-1234";

let clock: number;
let store: Store;
let events: Record<string, unknown>[];
let id: string;

beforeEach(() => {
  clock = Date.parse("2026-12-10T15:00:00Z");
  events = [];
  store = createStore({
    db: openDb(":memory:"),
    now: () => clock,
    emit: (_event, data) => events.push(data),
  });
  id = store.createSpace({ name: "Orchard" }).id;
});

const agent = (body: Record<string, unknown>) => store.patchSpace(id, { by: "agent", ...body });
const user = (body: Record<string, unknown>) => store.patchSpace(id, body);
const log = () => store.getSpace(id).log.map((e) => [e.by, e.what, e.text]);

describe("what a project knows", () => {
  it("starts as an active project with nothing filled in", () => {
    const s = store.getSpace(id);
    assert.deepEqual(
      [s.status, s.role, s.led_by, s.goal, s.next_step, s.next_who, s.due, s.due_what],
      ["active", null, null, null, null, null, null, null],
    );
    assert.deepEqual([s.links, s.words, s.log, s.checked_at], [[], [], [], null]);
    assert.deepEqual(s.user_set, ["name"]);
  });

  it("keeps an agent's reading of it, and says what changed", () => {
    const out = agent({
      role: "helping",
      led_by: "Robin",
      goal: "Two orchards live by March",
      next_step: "Pick the first orchard",
      due: "2027-01-08",
      due_what: "Robin needs the pick",
      words: ["Robin", " Robin ", "", "orchard"],
      catchup: "The plan is written.",
      at: "2026-12-10T14:00:00Z",
    });
    assert.deepEqual(out.changed.sort(), [
      "catchup",
      "catchup_at",
      "due",
      "due_what",
      "goal",
      "led_by",
      "next_step",
      "role",
      "words",
    ]);
    assert.deepEqual(out.kept, []);
    const s = store.listSpaces()[0];
    assert.equal(s.next_step, "Pick the first orchard");
    assert.equal(s.catchup_at, "2026-12-10T14:00:00.000Z");
    assert.deepEqual(s.words, ["Robin", "orchard"]);
    assert.equal(s.checked_at, "2026-12-10T15:00:00.000Z");
    assert.deepEqual(log(), [
      ["agent", "goal", "Two orchards live by March"],
      ["agent", "date", "2027-01-08: Robin needs the pick"],
      ["agent", "next", "Pick the first orchard"],
    ]);
  });

  it("a check that finds nothing new moves only the check time and stays quiet", () => {
    agent({ goal: "Two orchards" });
    const before = store.getSpace(id);
    const sent = events.length;
    clock += 60_000;
    const out = agent({ goal: "Two orchards" });
    assert.deepEqual(out.changed, []);
    assert.equal(out.space.updated_at, before.updated_at);
    assert.equal(out.space.checked_at, "2026-12-10T15:01:00.000Z");
    assert.equal(events.length, sent);
  });

  it("refuses dates and links that are not real", () => {
    for (const due of ["2027-02-30", "Jan 8", "2027-1-8"])
      assert.throws(() => agent({ due }), /due/, due);
    for (const url of ["http://example.com", "C0123", "https://me:pw@example.com/"])
      assert.throws(() => agent({ add_links: [url] }), /link/, url);
    assert.throws(() => user({ status: null }), /status/);
    assert.throws(() => user({ status: "finished" }), /status/);
  });
});

describe("what the user sets stays", () => {
  it("an agent can't write over it, and is told so", () => {
    user({ goal: "Three orchards", next_step: "Call Robin" });
    const out = agent({ goal: "Two orchards", next_step: "Email Robin", led_by: "Robin" });
    assert.deepEqual(out.kept.sort(), ["goal", "next_step"]);
    assert.deepEqual(out.changed, ["led_by"]);
    assert.equal(out.space.goal, "Three orchards");
    assert.equal(out.space.next_step, "Call Robin");
  });

  it("clearing a field hands it back", () => {
    user({ goal: "Three orchards" });
    user({ goal: "" });
    assert.equal(agent({ goal: "Two orchards" }).space.goal, "Two orchards");
  });

  it("saving a form without a change takes nothing over", () => {
    agent({ goal: "Two orchards", role: "helping" });
    user({ goal: "Two orchards", role: "helping", led_by: "Robin" });
    assert.deepEqual(store.getSpace(id).user_set, ["led_by", "name"]);
  });

  it("proof that the user's step is done lets an agent write the next one", () => {
    user({ next_step: "Call Robin", due: "2026-12-11", goal: "Three orchards" });
    const out = agent({
      finished: "https://notes.example.com/m/1",
      next_step: "Send Robin the map",
      goal: "Two orchards",
    });
    assert.equal(out.space.next_step, "Send Robin the map");
    assert.equal(out.space.due, null);
    assert.deepEqual(out.kept, ["goal"]);
    assert.deepEqual(store.getSpace(id).user_set, ["goal", "name"]);
    assert.deepEqual(log().slice(0, 2), [
      ["agent", "next", "Send Robin the map"],
      ["agent", "done", "Call Robin"],
    ]);
    assert.equal(store.getSpace(id).log[1].url, "https://notes.example.com/m/1");
  });

  it("the user can mark the step done, and the next one is the agents' to find", () => {
    agent({ next_step: "Call Robin", next_who: "Sam", due: "2026-12-11", due_what: "Before noon" });
    const s = user({ finished: "user" }).space;
    assert.deepEqual([s.next_step, s.next_who, s.due, s.due_what], [null, null, null, null]);
    assert.deepEqual(s.user_set, ["name"]);
    assert.deepEqual(log()[0], ["user", "done", "Call Robin"]);
  });

  it("only the user changes the status", () => {
    assert.throws(() => agent({ status: "done" }), /only the user/);
    assert.equal(user({ status: "paused" }).space.status, "paused");
    assert.deepEqual(log()[0], ["user", "status", "paused"]);
  });
});

describe("links", () => {
  it("one page is one link, however it is written", () => {
    agent({ add_links: [{ url: PLAN, label: "Plan" }, BOARD] });
    const again = agent({ add_links: [`${PLAN}/?pvs=4#top`, `${BOARD}/`] });
    assert.deepEqual(again.changed, []);
    assert.deepEqual(again.space.links, [
      { url: PLAN, label: "Plan" },
      { url: BOARD, label: null },
    ]);
    assert.notEqual(linkKey("https://example.com/a?doc=1"), linkKey("https://example.com/a?doc=2"));
  });

  it("a link the user removed stays off until the user adds it", () => {
    agent({ add_links: [PLAN, BOARD] });
    assert.equal(user({ remove_links: [PLAN] }).space.links.length, 1);
    const out = agent({ add_links: [PLAN] });
    assert.deepEqual(out.kept, [PLAN]);
    assert.equal(out.space.links.length, 1);
    assert.equal(user({ add_links: [PLAN] }).space.links.length, 2);
  });

  it("an agent removes only what an agent added", () => {
    user({ add_links: [PLAN] });
    agent({ add_links: [BOARD] });
    const out = agent({ remove_links: [PLAN, BOARD] });
    assert.deepEqual(out.kept, [PLAN]);
    assert.deepEqual(
      out.space.links.map((l) => l.url),
      [PLAN],
    );
  });
});

describe("notes on what agents did elsewhere", () => {
  it("a repeated run writes each one once", () => {
    const note = { text: "Created DEMO-12: Pick the first orchard", url: `${BOARD}/DEMO-12` };
    agent({ notes: [note] });
    const sent = events.length;
    agent({ notes: [note] });
    assert.deepEqual(log(), [["agent", "note", note.text]]);
    assert.equal(events.length, sent);
  });
});

describe("a project an agent found", () => {
  it("is a suggestion until the user says yes", () => {
    const s = store.createSpace({
      by: "agent",
      status: "active",
      name: "Harvest plan",
      catchup: "Robin asked you to help on Tuesday.",
      add_links: [PLAN],
    });
    assert.equal(s.status, "suggested");
    assert.deepEqual(s.user_set, []);
    assert.equal(store.patchSpace(s.id, { status: "active" }).space.status, "active");
  });

  it("is refused when a project covers it, one the user dropped included", () => {
    user({ add_links: [PLAN], status: "dropped" });
    const again = (body: Record<string, unknown>) => () =>
      store.createSpace({ by: "agent", ...body });
    assert.throws(again({ name: " orchard " }), /already covers/);
    assert.throws(again({ name: "Fruit", add_links: [`${PLAN}?pvs=4`] }), /orchard \(dropped\)/);
    assert.equal(again({ name: "Fruit" })().status, "suggested");
  });
});

describe("an older database", () => {
  it("gets the new columns, and its Spaces become active projects", () => {
    const file = join(mkdtempSync(join(tmpdir(), "queue-db-")), "queue.db");
    let db = openDb(file);
    const added =
      "status role led_by goal next_step next_who due due_what words links user_set checked_at";
    db.exec(
      `DROP TABLE space_log; ${added
        .split(" ")
        .map((column) => `ALTER TABLE spaces DROP COLUMN ${column};`)
        .join(" ")}`,
    );
    db.prepare(
      `INSERT INTO spaces (id, name, folders, importance, catchup, created_at, updated_at)
       VALUES ('grove', 'Grove', '[]', 0.8, 'Report sent.', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    ).run();
    db.close();
    db = openDb(file);
    const migrated = createStore({ db, now: () => clock });
    const s = migrated.getSpace("grove");
    assert.deepEqual(
      [s.status, s.catchup, s.links, s.user_set],
      ["active", "Report sent.", [], []],
    );
    assert.equal(s.updated_at, "2026-12-01T00:00:00.000Z");
    db.close();
  });

  it("a deleted project takes its log with it", () => {
    agent({ goal: "Two orchards" });
    store.deleteSpace(id);
    assert.equal(store.createSpace({ name: "Orchard" }).id, id);
    assert.deepEqual(store.getSpace(id).log, []);
  });
});
