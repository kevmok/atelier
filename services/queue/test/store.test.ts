import "./helpers/test-profile.ts";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, it } from "node:test";
import { openDb } from "../src/db.ts";
import { createStore, type Store } from "../src/store.ts";
import { DAY_MS } from "../src/time.ts";

const THREAD =
  "https://example.slack.com/archives/C0TEST0001/p1900000004000004?thread_ts=1900000001.000001&cid=C0TEST0001";

let clock: number;
let store: Store;
let events: { event: string; data: Record<string, unknown> }[];

beforeEach(() => {
  clock = Date.parse("2026-12-10T15:00:00Z");
  events = [];
  store = createStore({
    db: openDb(":memory:"),
    now: () => clock,
    emit: (event, data) => events.push({ event, data }),
  });
});

const ask = (over: Record<string, unknown> = {}) => ({
  kind: "ask",
  action_kind: "reply",
  title: "Riley asks about the partner announce",
  source_links: [THREAD],
  confidence: 0.8,
  ...over,
});

function created(r: ReturnType<Store["upsertCard"]>) {
  assert.ok(r.result === "created" || r.result === "updated", JSON.stringify(r));
  return r.card;
}

describe("upsert identity", () => {
  it("creates, then updates in place when reworded with the same link", () => {
    const a = created(store.upsertCard(ask()));
    const r = store.upsertCard(
      ask({ title: "Partner announce: Riley wants an answer", body: "carry-over" }),
    );
    assert.equal(r.result, "updated");
    assert.equal(r.result === "updated" && r.card.id, a.id);
    assert.equal(r.result === "updated" && r.card.title, "Partner announce: Riley wants an answer");
    assert.equal(store.listCards({}).cards.length, 1);
    assert.deepEqual(
      events.map((e) => [e.event, e.data.result]),
      [
        ["card.upserted", "created"],
        ["card.upserted", "updated"],
      ],
    );
  });

  it("matches a short-form reference to the same Slack message", () => {
    const a = created(store.upsertCard(ask()));
    const r = store.upsertCard(ask({ source_links: ["C0TEST0001 p1900000004000004"] }));
    assert.equal(r.result === "updated" && r.card.id, a.id);
  });

  it("identity grows: a later link added to the card also matches", () => {
    const a = created(store.upsertCard(ask()));
    store.upsertCard(ask({ source_links: [THREAD, "DEMO-41"] }));
    const r = store.upsertCard(
      ask({ source_links: ["https://linear.app/example/issue/DEMO-41/x"] }),
    );
    assert.equal(r.result === "updated" && r.card.id, a.id);
  });

  it("an identical repost is a no-op (no event, same updated_at)", () => {
    const a = created(store.upsertCard(ask()));
    clock += 60_000;
    const r = store.upsertCard(ask());
    assert.equal(r.result, "updated");
    assert.equal(r.result === "updated" && r.changed, false);
    assert.equal(r.result === "updated" && r.card.updated_at, a.updated_at);
    assert.equal(events.length, 1);
  });

  it("different links make different cards, whatever the wording", () => {
    created(store.upsertCard(ask()));
    created(
      store.upsertCard(
        ask({ source_links: ["https://example.slack.com/archives/C0TEST0002/p1900000003000003"] }),
      ),
    );
    assert.equal(store.listCards({}).cards.length, 2);
  });

  it("a captured task keys on its capture id, then takes the thread it was started in", () => {
    const capture = "capture:11111111-2222-4333-8444-555555555555";
    const task = {
      kind: "action",
      action_kind: "prepare",
      title: "Draft the Q1 roadmap blurb",
      source_links: [capture],
      confidence: 1,
    };
    const a = created(store.upsertCard(task));
    assert.deepEqual(a.identity_keys, [capture]);
    const p = store.patchCard(a.id, { thread_id: "thread-42", add_source_links: ["t3:thread-42"] });
    assert.equal(p.result === "updated" && p.card.thread_id, "thread-42");
    assert.deepEqual(p.result === "updated" && p.card.source_links, [capture, "t3:thread-42"]);
    const again = store.upsertCard({ ...task, title: "Draft the Q1 roadmap blurb (short)" });
    assert.equal(again.result === "updated" && again.card.id, a.id);
    created(
      store.upsertCard({ ...task, source_links: ["capture:22222222-3333-4444-8555-666666666666"] }),
    );
    assert.equal(store.listCards({}).cards.length, 2);
  });

  it("absent optional fields keep their value; null clears", () => {
    created(store.upsertCard(ask({ draft: "Yes, Thursday", from_person: "Ari Lake" })));
    let r = store.upsertCard(ask({ title: "Reworded" }));
    assert.equal(r.result === "updated" && r.card.draft, "Yes, Thursday");
    r = store.upsertCard(ask({ draft: null }));
    assert.equal(r.result === "updated" && r.card.draft, null);
  });
});

describe("suppression", () => {
  it("after resolve, reposts are suppressed for 7 days, then a new card is created", () => {
    const a = created(store.upsertCard(ask()));
    store.resolveCard(a.id, {});
    clock += 6 * DAY_MS;
    const s = store.upsertCard(ask({ title: "Riley again" }));
    assert.equal(s.result, "suppressed");
    assert.equal(s.result === "suppressed" && s.matched_card_id, a.id);
    assert.equal(s.result === "suppressed" && s.matched_status, "resolved");
    clock += 1 * DAY_MS + 1;
    const n = store.upsertCard(ask());
    assert.equal(n.result, "created");
    assert.notEqual(n.result === "created" && n.card.id, a.id);
  });

  it("dismissed cards are suppressed too, and the dismissal is recorded", () => {
    const a = created(store.upsertCard(ask({ space_id: "orchard" })));
    const d = store.dismissCard(a.id, { reason: "not_relevant", note: "FYI only" });
    assert.equal(d.card.status, "dismissed");
    assert.equal(store.upsertCard(ask()).result, "suppressed");
    const list = store.listDismissals({});
    assert.equal(list.dismissals.length, 1);
    assert.equal(list.dismissals[0].reason, "not_relevant");
    assert.equal(list.dismissals[0].note, "FYI only");
    assert.equal(list.dismissals[0].kind, "ask");
    assert.equal(list.dismissals[0].space_id, "orchard");
    assert.deepEqual(list.dismissals[0].source_links, [THREAD]);
  });

  it("dismiss needs one of the four reasons", () => {
    const a = created(store.upsertCard(ask()));
    assert.throws(() => store.dismissCard(a.id, { reason: "meh" }), /reason/);
    assert.throws(() => store.dismissCard(a.id, {}), /reason is required/);
  });

  it("snoozed cards block until the snooze ends, then wake up open and update in place", () => {
    const a = created(store.upsertCard(ask()));
    store.snoozeCard(a.id, { until: new Date(clock + 3600_000).toISOString() });
    assert.equal(store.upsertCard(ask()).result, "suppressed");
    assert.equal(store.listCards({}).cards.length, 0);
    clock += 3600_000 + 1;
    const r = store.upsertCard(ask({ title: "after snooze" }));
    assert.equal(r.result, "updated");
    assert.equal(r.result === "updated" && r.card.id, a.id);
    assert.equal(r.result === "updated" && r.card.status, "open");
    assert.ok(events.some((e) => e.event === "card.updated" && e.data.change === "woke"));
  });

  it("reopen undoes a dismissal (and its learning signal)", () => {
    const a = created(store.upsertCard(ask()));
    store.dismissCard(a.id, { reason: "stale" });
    const r = store.reopenCard(a.id);
    assert.equal(r.card.status, "open");
    assert.equal(store.listDismissals({}).dismissals.length, 0);
    assert.equal(store.upsertCard(ask()).result, "updated");
  });
});

describe("thresholds through upsert", () => {
  it("rejects below threshold with a reason, and needs a specific action kind", () => {
    const low = store.upsertCard(ask({ confidence: 0.5 }));
    assert.equal(low.result, "rejected");
    assert.match(low.result === "rejected" ? low.reason : "", /below 0\.55/);
    const vague = store.upsertCard(ask({ action_kind: undefined }));
    assert.equal(vague.result, "rejected");
    assert.throws(
      () => store.upsertCard(ask({ action_kind: "other" })),
      /action_kind must be one of/,
    );
    assert.equal(store.listCards({}).cards.length, 0);
  });

  it("unsent drafts: lower bar when draft text is attached, default action kind send", () => {
    const d = { kind: "unsent_draft", title: "Reply to Casey", source_links: [THREAD] };
    assert.equal(store.upsertCard({ ...d, confidence: 0.5 }).result, "rejected");
    const r = store.upsertCard({ ...d, confidence: 0.5, draft: "Happy to help, which use cases?" });
    assert.equal(r.result, "created");
    assert.equal(r.result === "created" && r.card.action_kind, "send");
  });

  it("needs a recognizable source link", () => {
    const none = store.upsertCard(ask({ source_links: [] }));
    assert.equal(none.result, "rejected");
    const junk = store.upsertCard(ask({ source_links: ["the partner thing"] }));
    assert.equal(junk.result, "rejected");
    assert.deepEqual(junk.result === "rejected" && junk.unrecognized_links, ["the partner thing"]);
  });

  it("warns about unknown fields and unrecognized links but still posts", () => {
    const r = store.upsertCard(ask({ score: 0.9, source_links: [THREAD, "??"] }));
    assert.equal(r.result, "created");
    assert.deepEqual(r.warnings, [
      "ignored unknown field: score",
      "unrecognized source link ignored: ??",
    ]);
  });
});

describe("listing and ranking", () => {
  it("GET /cards order: deadline today and Ari above a plain card; filters by space and status", () => {
    const plain = created(store.upsertCard(ask({ source_links: ["DEMO-1"], title: "plain" })));
    const urgent = created(
      store.upsertCard(
        ask({
          source_links: ["DEMO-2"],
          title: "due today",
          deadline: "2026-12-10",
          space_id: "orchard",
        }),
      ),
    );
    const ari = created(
      store.upsertCard(ask({ source_links: ["DEMO-3"], title: "ari", from_person: "Ari" })),
    );
    const ids = store.listCards({}).cards.map((c) => c.id);
    assert.deepEqual(ids.indexOf(plain.id), 2);
    assert.ok(
      ids.indexOf(urgent.id) < ids.indexOf(plain.id) && ids.indexOf(ari.id) < ids.indexOf(plain.id),
    );
    assert.deepEqual(
      store.listCards({ space_id: "orchard" }).cards.map((c) => c.id),
      [urgent.id],
    );
    store.resolveCard(plain.id, { note: "done" });
    assert.deepEqual(
      store.listCards({ status: "resolved" }).cards.map((c) => c.id),
      [plain.id],
    );
    assert.equal(store.listCards({ status: "all" }).cards.length, 3);
    assert.throws(() => store.listCards({ status: "bogus" }), /status must be one of/);
  });

  it("Space importance and dismissal nudges move the order", () => {
    store.createSpace({ id: "focus", name: "Focus", importance: 1 });
    store.createSpace({ id: "side", name: "Side", importance: 0 });
    const f = created(store.upsertCard(ask({ source_links: ["DEMO-10"], space_id: "focus" })));
    const s = created(store.upsertCard(ask({ source_links: ["DEMO-11"], space_id: "side" })));
    assert.deepEqual(
      store.listCards({}).cards.map((c) => c.id),
      [f.id, s.id],
    );
    // The user keeps saying "wrong context" for cards in this Space: its weight drops to the floor.
    for (let i = 0; i < 10; i++) {
      const c = created(
        store.upsertCard(ask({ source_links: [`DEMO-${100 + i}`], space_id: "focus" })),
      );
      store.dismissCard(c.id, { reason: "wrong_context" });
    }
    assert.equal(store.multipliers().space.focus, 0.6);
    assert.equal(store.multipliers().kind.ask, 1, "wrong_context does not touch the kind weight");
    const cards = store.listCards({}).cards;
    assert.deepEqual(
      cards.map((c) => c.id),
      [s.id, f.id],
    );
    assert.equal(cards[1].score_parts?.space_multiplier, 0.6);
  });
});

describe("patch, reply log, spaces", () => {
  it("patch updates content and re-checks thresholds", () => {
    const a = created(store.upsertCard(ask()));
    const p = store.patchCard(a.id, {
      draft: "On it",
      deadline: "2026-12-11T09:00",
      add_source_links: ["DEMO-77"],
    });
    assert.equal(p.result, "updated");
    assert.equal(p.result === "updated" && p.card.deadline, "2026-12-11T15:00:00.000Z");
    assert.ok(p.result === "updated" && p.card.identity_keys.includes("linear:DEMO-77"));
    assert.equal(store.patchCard(a.id, { confidence: 0.2 }).result, "rejected");
    assert.throws(() => store.patchCard("nope", {}), /no card/);
  });

  it("reply log stores what the user chose or sent", () => {
    const a = created(store.upsertCard(ask()));
    const e = store.logReply(a.id, { action: "sent", text: "Yes, Thursday works" });
    assert.equal(e.card_id, a.id);
    assert.throws(() => store.logReply(a.id, {}), /choice and\/or text/);
  });

  it("spaces CRUD, catch-up and meetings dedupe by link", () => {
    const s = store.createSpace({
      name: "Orchard Pilot",
      folders: ["/tmp/orchard"],
      importance: 0.8,
    });
    assert.equal(s.id, "orchard-pilot");
    assert.throws(() => store.createSpace({ name: "Orchard Pilot" }), /already exists/);
    assert.equal(store.patchSpace(s.id, { lead_thread_id: "t-1" }).space.lead_thread_id, "t-1");
    const c = store.setCatchup(s.id, { catchup: "Report sent; waiting on Heidi." });
    assert.equal(c.catchup_at, new Date(clock).toISOString());
    const m1 = store.addMeeting(s.id, {
      title: "Weekly sync",
      date: "2026-12-09",
      recap: "r1",
      decisions: ["ship IT report"],
      link: "https://notes.example.com/m/1",
    });
    const m2 = store.addMeeting(s.id, {
      title: "Weekly sync (renamed)",
      date: "2026-12-09",
      recap: "r2",
      link: "https://notes.example.com/m/1/",
    });
    assert.equal(m1.result, "created");
    assert.equal(m2.result, "updated");
    assert.equal(store.getSpace(s.id).meetings.length, 1);
    assert.equal(store.getSpace(s.id).meetings[0].recap, "r2");
    assert.equal(store.listSpaces()[0].open_cards, 0);
    store.deleteSpace(s.id);
    assert.throws(() => store.getSpace(s.id), /no space/);
    assert.ok(events.filter((e) => e.event === "space.updated").length >= 5);
  });
});

describe("space emoji and section", () => {
  it("create takes both, patch keeps absent fields, null or blank clears", () => {
    const s = store.createSpace({ name: "Launches", emoji: " ⚔️ ", section: "work" });
    assert.equal(s.emoji, "⚔️");
    assert.equal(s.section, "work");
    assert.equal(store.getSpace(s.id).emoji, "⚔️");
    assert.equal(store.listSpaces()[0].section, "work");

    const kept = store.patchSpace(s.id, { importance: 0.9 }).space;
    assert.equal(kept.emoji, "⚔️");
    assert.equal(kept.section, "work");

    const moved = store.patchSpace(s.id, { emoji: "🛠️", section: "personal" }).space;
    assert.equal(moved.emoji, "🛠️");
    assert.equal(moved.section, "personal");
    assert.equal(store.setCatchup(s.id, { catchup: "Quiet." }).emoji, "🛠️");

    const cleared = store.patchSpace(s.id, { emoji: null, section: null }).space;
    assert.equal(cleared.emoji, null);
    assert.equal(cleared.section, null);
    assert.equal(store.patchSpace(s.id, { emoji: "🎨" }).space.emoji, "🎨");
    assert.equal(store.patchSpace(s.id, { emoji: "   " }).space.emoji, null);

    const last = events.at(-1)!;
    assert.equal(last.event, "space.updated");
    assert.equal((last.data.space as { emoji: unknown }).emoji, null);
  });

  it("a Space created without them has nulls", () => {
    const s = store.createSpace({ name: "Plain" });
    assert.equal(s.emoji, null);
    assert.equal(s.section, null);
    assert.equal(store.getSpace("plain").section, null);
  });

  it("counts code points, so ZWJ sequences and variation selectors fit", () => {
    const family = "👨‍👩‍👧‍👦"; // 7 code points, 11 UTF-16 units
    assert.equal(store.createSpace({ name: "Family", emoji: family }).emoji, family);
    assert.equal(store.createSpace({ name: "Flag", emoji: "🇺🇸" }).emoji, "🇺🇸");
    const sixteen = "x".repeat(16);
    assert.equal(store.createSpace({ name: "Long", emoji: sixteen }).emoji, sixteen);
  });

  it("refuses bad values with 400s and leaves the Space unchanged", () => {
    store.createSpace({ name: "Orchard", emoji: "💾", section: "work" });
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ emoji: "x".repeat(17) }, /emoji is longer than 16/],
      [{ emoji: 5 }, /emoji must be a string/],
      [{ emoji: ["💾"] }, /emoji must be a string/],
      [{ section: "home" }, /section must be one of: work, personal/],
      [{ section: 1 }, /section must be one of/],
      [{ section: "Work" }, /section must be one of/],
    ];
    for (const [body, re] of cases) {
      assert.throws(
        () => store.patchSpace("orchard", body),
        (err: Error & { status?: number }) => err.status === 400 && re.test(err.message),
        JSON.stringify(body),
      );
    }
    assert.throws(() => store.createSpace({ name: "Bad", section: "home" }), /section must be/);
    const s = store.getSpace("orchard");
    assert.equal(s.emoji, "💾");
    assert.equal(s.section, "work");
  });
});

describe("settings", () => {
  it("desk_thread_id defaults to null, sets, keeps on an empty patch, and clears", () => {
    assert.deepEqual(store.getSettings(), { settings: { desk_thread_id: null } });
    assert.deepEqual(store.patchSettings({ desk_thread_id: " thread-1 " }), {
      settings: { desk_thread_id: "thread-1" },
    });
    assert.deepEqual(store.getSettings(), { settings: { desk_thread_id: "thread-1" } });
    assert.deepEqual(store.patchSettings({}), { settings: { desk_thread_id: "thread-1" } });
    assert.deepEqual(store.patchSettings({ desk_thread_id: null }), {
      settings: { desk_thread_id: null },
    });
    assert.deepEqual(store.getSettings(), { settings: { desk_thread_id: null } });
  });

  it("emits settings.updated only when a value changes", () => {
    store.patchSettings({ desk_thread_id: "t-1" });
    store.patchSettings({ desk_thread_id: "t-1" });
    store.patchSettings({});
    store.patchSettings({ desk_thread_id: null });
    assert.deepEqual(
      events.map((e) => [e.event, (e.data.settings as { desk_thread_id: unknown }).desk_thread_id]),
      [
        ["settings.updated", "t-1"],
        ["settings.updated", null],
      ],
    );
  });

  it("refuses unknown keys and bad values with 400s, writing nothing", () => {
    store.patchSettings({ desk_thread_id: "keep" });
    const cases: [unknown, RegExp][] = [
      [{ desk_thread: "x" }, /unknown setting: desk_thread/],
      [{ desk_thread_id: "x", theme: "dark" }, /unknown setting: theme/],
      [{ desk_thread_id: 42 }, /desk_thread_id must be a string/],
      [{ desk_thread_id: true }, /desk_thread_id must be a string/],
      [{ desk_thread_id: "" }, /cannot be empty/],
      [{ desk_thread_id: "   " }, /cannot be empty/],
      [{ desk_thread_id: "x".repeat(301) }, /longer than 300/],
      [["desk_thread_id"], /body must be a JSON object/],
    ];
    for (const [body, re] of cases) {
      assert.throws(
        () => store.patchSettings(body),
        (err: Error & { status?: number }) => err.status === 400 && re.test(err.message),
        JSON.stringify(body),
      );
    }
    assert.deepEqual(store.getSettings(), { settings: { desk_thread_id: "keep" } });
  });
});

describe("additive migration: space emoji/section and settings", () => {
  it("adds the columns and table to an existing DB and keeps its Spaces", () => {
    const file = join(mkdtempSync(join(tmpdir(), "queue-db-")), "queue.db");
    let db = openDb(file);
    // Turn it back into a pre-change database that already holds a Space.
    db.exec(
      "DROP TABLE settings; ALTER TABLE spaces DROP COLUMN emoji; ALTER TABLE spaces DROP COLUMN section;",
    );
    db.prepare(
      `INSERT INTO spaces (id, name, group_id, folders, importance, catchup, created_at, updated_at)
       VALUES ('orchard', 'Orchard', 'g-1', '["/tmp/m"]', 0.8, 'Report sent.', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    ).run();
    db.close();

    db = openDb(file);
    db.close();
    db = openDb(file); // idempotent
    const migrated = createStore({ db, now: () => clock });
    const old = migrated.getSpace("orchard");
    assert.equal(old.name, "Orchard");
    assert.equal(old.group_id, "g-1");
    assert.deepEqual(old.folders, ["/tmp/m"]);
    assert.equal(old.catchup, "Report sent.");
    assert.equal(old.updated_at, "2026-12-01T00:00:00.000Z");
    assert.equal(old.emoji, null);
    assert.equal(old.section, null);
    assert.deepEqual(migrated.getSettings(), { settings: { desk_thread_id: null } });

    assert.equal(
      migrated.patchSpace("orchard", { emoji: "💾", section: "work" }).space.emoji,
      "💾",
    );
    migrated.patchSettings({ desk_thread_id: "desk-1" });
    db.close();

    // Survives a restart.
    db = openDb(file);
    const again = createStore({ db });
    assert.equal(again.getSpace("orchard").section, "work");
    assert.equal(again.getSettings().settings.desk_thread_id, "desk-1");
    const raw = new DatabaseSync(file);
    assert.equal((raw.prepare("SELECT COUNT(*) AS n FROM spaces").get() as { n: number }).n, 1);
    raw.close();
    db.close();
  });
});

describe("a card the user reopened", () => {
  it("stays open for agents until they name newer evidence; the user can always close it", () => {
    const a = created(store.upsertCard(ask()));
    store.resolveCard(a.id, { note: "Replied at 09:14" });
    clock += 60_000;
    const reopened = store.reopenCard(a.id).card;
    assert.equal(reopened.status, "open");
    assert.equal(reopened.reopened_at, new Date(clock).toISOString());
    clock += 60_000;
    const kept = store.resolveCard(a.id, { note: "Replied at 09:14" });
    assert.equal(kept.kept_open, true);
    assert.equal(kept.card.status, "open");
    const old = { note: "x", evidence_at: "2026-12-10T14:59:00Z" };
    assert.equal(store.resolveCard(a.id, old).kept_open, true);
    assert.throws(() =>
      store.resolveCard(a.id, { note: "x", evidence_at: "2026-12-11T00:00:00Z" }),
    );
    const newer = { note: "sent", evidence_at: new Date(clock).toISOString() };
    assert.equal(store.resolveCard(a.id, newer).card.status, "resolved");

    store.reopenCard(a.id);
    assert.equal(store.resolveCard(a.id, {}).card.status, "resolved");
  });

  it("does not count Undo after the user's own Done, or after a dismissal with a note", () => {
    const a = created(store.upsertCard(ask()));
    store.resolveCard(a.id, {});
    assert.equal(store.reopenCard(a.id).card.reopened_at, null);
    store.dismissCard(a.id, { reason: "stale", note: "old" });
    assert.equal(store.reopenCard(a.id).card.reopened_at, null);
  });
});

describe("the user's edit of a draft", () => {
  it("survives a newer draft from an agent, and null goes back to the agent's", () => {
    const a = created(store.upsertCard(ask({ draft: "first" })));
    const before = a.updated_at;
    clock += 60_000;
    const saved = store.saveUserDraft(a.id, { text: "mine", base: "first" }).card;
    assert.deepEqual([saved.user_draft, saved.user_draft_base], ["mine", "first"]);
    assert.equal(saved.updated_at, before);
    assert.equal(store.saveUserDraft(a.id, { text: "mine", base: "first" }).changed, false);
    const reposted = created(store.upsertCard(ask({ draft: "second" })));
    assert.deepEqual([reposted.draft, reposted.user_draft], ["second", "mine"]);
    store.patchCard(a.id, { draft: "third" });
    assert.equal(store.getCard(a.id).user_draft, "mine");
    const reset = store.saveUserDraft(a.id, { text: null }).card;
    assert.deepEqual([reset.draft, reset.user_draft, reset.user_draft_base], ["third", null, null]);
    assert.throws(() => store.saveUserDraft(a.id, {}));
  });
});

describe("usage log", () => {
  it("counts by name, and refuses a batch that holds text", () => {
    store.logUsage({
      events: [
        { name: "home.close", ms: 4000.4 },
        { name: "home.close", ms: 6000 },
        { name: "link.open", detail: "slack", card_id: "c1", at: "2099-01-01T00:00:00Z" },
      ],
    });
    const usage = store.getUsage({});
    assert.deepEqual(
      usage.counts.map((r) => [r.name, r.detail, r.count, r.ms]),
      [
        ["home.close", null, 2, 10000],
        ["link.open", "slack", 1, null],
      ],
    );
    assert.equal(usage.events[0].at, new Date(clock).toISOString());
    for (const event of [{ name: "Reply to Maya" }, { name: "ok", detail: "a title" }, {}])
      assert.throws(() => store.logUsage({ events: [{ name: "fine" }, event] }));
    assert.equal(store.getUsage({}).events.length, 3);
    assert.equal(store.getUsage({ since: "2026-12-11" }).events.length, 0);
    assert.equal(store.getUsage({ since: "2026-12-10" }).events.length, 3);
  });
});

describe("send_to", () => {
  it("keeps the conversation a draft is for, and takes only Slack links", () => {
    const message = "https://example.slack.com/archives/C0TEST0001/p1900000000000500";
    const dm = "https://example.enterprise.slack.com/archives/D0TEST0001";
    const a = created(store.upsertCard(ask({ draft: "hi", send_to: ` ${message} ` })));
    assert.equal(a.send_to, message);
    assert.deepEqual(a.identity_keys, created(store.upsertCard(ask())).identity_keys);
    assert.equal(store.getCard(a.id).send_to, message);
    assert.equal(store.patchCard(a.id, { send_to: dm }).card.send_to, dm);
    assert.equal(store.patchCard(a.id, { title: "Other" }).card.send_to, dm);
    assert.equal(store.patchCard(a.id, { send_to: null }).card.send_to, null);
    for (const send_to of [
      "Sam",
      "https://slack.com/archives/C0TEST0001",
      "https://example.slack.com.evil.test/archives/C0TEST0001",
      "https://example.slack.com/team/U0TEST0001",
      "http://example.slack.com/archives/C0TEST0001",
    ])
      assert.throws(() => store.patchCard(a.id, { send_to }), /send_to/, send_to);
  });
});
