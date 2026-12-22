import "./helpers/test-profile.ts";
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { openDb } from "../src/db.ts";
import { createStore, type Card, type Store } from "../src/store.ts";

let clock: number;
let store: Store;
let events: string[];

beforeEach(() => {
  clock = Date.parse("2026-12-10T15:00:00Z");
  events = [];
  store = createStore({
    db: openDb(":memory:"),
    now: () => clock,
    emit: (event, data) => events.push(`${event}:${String(data.change ?? data.result ?? "")}`),
  });
});

function post(key: string, over: Record<string, unknown> = {}): Card {
  const out = store.upsertCard({
    kind: "action",
    action_kind: "send",
    title: `Send the ${key} list`,
    source_links: [`https://example.com/notes/${key}`],
    confidence: 0.8,
    ...over,
  });
  assert.ok(out.result === "created" || out.result === "updated", JSON.stringify(out));
  clock += 60_000;
  return out.card;
}
const say = (said: string, ...changes: Record<string, unknown>[]) =>
  store.applyChanges({ said, changes });

describe("changes the user asks for", () => {
  it("applies several at once, keeps the words and tells Home once", () => {
    const a = post("seed");
    const b = post("bin");
    const c = post("tool");
    events = [];
    const out = say(
      "hold the seeds, drop the bins, tools by Friday",
      { card: a.id, what: "hold" },
      { card: b.id, what: "drop" },
      { card: c.id, what: "date", date: "2026-12-11" },
    );
    assert.deepEqual(
      out.changes.map((x) => [x.what, x.title]),
      [
        ["hold", "Send the seed list"],
        ["drop", "Send the bin list"],
        ["date", "Send the tool list"],
      ],
    );
    assert.equal(store.getCard(a.id).status, "open");
    assert.ok(store.getCard(a.id).held_at);
    assert.equal(store.getCard(b.id).status, "dismissed");
    assert.equal(store.getCard(c.id).deadline, "2026-12-11");
    assert.deepEqual(events, [
      "card.updated:hold",
      "card.updated:drop",
      "card.updated:date",
      "changes.updated:",
    ]);
    const [dismissal] = store.listDismissals({}).dismissals;
    assert.equal(dismissal.note, "hold the seeds, drop the bins, tools by Friday");
  });

  it("changes nothing when one entry is wrong", () => {
    const a = post("seed");
    assert.throws(() => say("x", { card: a.id, what: "hold" }, { card: "gone", what: "done" }));
    assert.throws(() => say("x", { card: a.id, what: "hold" }, { card: a.id, what: "erase" }));
    assert.throws(() => say("x", { card: a.id, what: "date", date: "soon" }));
    assert.throws(() => say("x", { card: a.id, what: "edit" }));
    assert.throws(() => store.applyChanges({ changes: [] }));
    assert.equal(store.getCard(a.id).held_at, null);
    assert.equal(store.listChanges({}).changes.length, 0);
  });

  it("undoes each kind, back to what was there", () => {
    const a = post("seed", { draft: "agent draft", deadline: "2026-12-12" });
    for (const change of [
      { what: "hold" },
      { what: "done" },
      { what: "drop", note: "not mine" },
      { what: "date", date: null },
      { what: "edit", title: "Send Kit the seed list", draft: "my words" },
    ]) {
      const before = store.getCard(a.id);
      const [entry] = say("do it", { card: a.id, ...change }).changes;
      assert.notDeepEqual(store.getCard(a.id), before);
      clock += 1000;
      assert.equal(store.undoChange(String(entry.id)).changed, true);
      const { updated_at: _a, score: _b, ...now } = store.getCard(a.id);
      const { updated_at: _c, score: _d, ...then } = before;
      assert.deepEqual(now, then, change.what);
      assert.equal(store.undoChange(String(entry.id)).changed, false);
    }
    assert.equal(store.listDismissals({}).dismissals.length, 0);
    assert.ok(store.listChanges({}).changes.every((x) => x.undone_at));
  });

  it("does not undo over a newer change", () => {
    const a = post("seed");
    const [first] = say("friday", { card: a.id, what: "date", date: "2026-12-11" }).changes;
    say("monday", { card: a.id, what: "date", date: "2026-12-14" });
    assert.throws(() => store.undoChange(String(first.id)), /changed since/);
    assert.equal(store.getCard(a.id).deadline, "2026-12-14");
    assert.throws(() => store.undoChange("999"), /no change/);
  });

  it("reopens a card an agent closed, and only then remembers the overrule", () => {
    const a = post("seed");
    store.resolveCard(a.id, { note: "looked done" });
    say("no, still open", { card: a.id, what: "reopen" });
    assert.equal(store.getCard(a.id).status, "open");
    assert.ok(store.getCard(a.id).reopened_at);
    assert.equal(store.resolveCard(a.id, { note: "again" }).kept_open, true);
    assert.throws(() => {
      say("done", { card: a.id, what: "done" });
      say("hold", { card: a.id, what: "hold" });
    }, /reopen it first/);
  });

  it("keeps the user's draft edit when an agent posts again", () => {
    const a = post("seed", { draft: "agent draft" });
    say("say it shorter", { card: a.id, what: "edit", draft: "short" });
    assert.equal(store.getCard(a.id).user_draft_base, "agent draft");
    post("seed", { draft: "newer agent draft" });
    assert.equal(store.getCard(a.id).user_draft, "short");
  });
});

describe("not now", () => {
  it("stays through later posts, does not move updated_at, and says so when it already holds", () => {
    const a = post("seed");
    say("not now", { card: a.id, what: "hold" });
    assert.equal(store.getCard(a.id).updated_at, a.updated_at);
    const again = post("seed", { title: "Send the seed list to Kit" });
    assert.equal(again.id, a.id);
    assert.ok(again.held_at);
    assert.deepEqual(say("not now", { card: a.id, what: "hold" }).unchanged, [a.id]);
  });

  it("ends when the user takes the card up again or gives it a date", () => {
    const a = post("seed");
    say("not now", { card: a.id, what: "hold" });
    say("ok now", { card: a.id, what: "resume" });
    assert.equal(store.getCard(a.id).held_at, null);
    say("not now", { card: a.id, what: "hold" });
    say("friday", { card: a.id, what: "date", date: "2026-12-11" });
    assert.equal(store.getCard(a.id).held_at, null);
  });
});

describe("a promise that waits for a yes", () => {
  it("is asked once, and later posts keep the answer", () => {
    const a = post("seed", { confirm: true });
    assert.equal(a.confirm, "asked");
    const [yes] = store.applyChanges({ changes: [{ card: a.id, what: "agree" }] }).changes;
    assert.equal(yes.said, null);
    assert.equal(post("seed", { confirm: true, body: "Said on the call" }).confirm, "agreed");
    store.undoChange(String(yes.id));
    assert.equal(store.getCard(a.id).confirm, "asked");
  });

  it("is never asked about a card that is already on Home", () => {
    const a = post("seed");
    assert.equal(a.confirm, null);
    assert.equal(post("seed", { confirm: true, body: "Said again" }).confirm, null);
    assert.deepEqual(say("yes", { card: a.id, what: "agree" }).unchanged, [a.id]);
  });
});

describe("the change list", () => {
  it("lists newest first since a time", () => {
    const a = post("seed");
    say("not now", { card: a.id, what: "hold" });
    clock += 3_600_000;
    const since = new Date(clock).toISOString();
    say("ok now", { card: a.id, what: "resume" });
    assert.deepEqual(
      store.listChanges({}).changes.map((x) => x.what),
      ["resume", "hold"],
    );
    assert.deepEqual(
      store.listChanges({ since }).changes.map((x) => x.said),
      ["ok now"],
    );
    assert.throws(() => store.listChanges({ since: "yesterday" }));
  });
});
