// One ask per card: Slack replies, Linear comments and T3 turns key on the
// message; the thread, issue or T3 thread is a weak fallback for a repeat ask;
// and item_key keeps several items behind one link apart.

import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, it } from "node:test";
import { openDb } from "../src/db.ts";
import { createStore, type Store } from "../src/store.ts";

const CH = "C0MATCH001";
const ROOT_TS = "1900000001.000001";
const ROOT = `https://example.slack.com/archives/${CH}/p1900000001000001`;
const reply = (p: string) =>
  `https://example.slack.com/archives/${CH}/p${p}?thread_ts=${ROOT_TS}&cid=${CH}`;
const R1 = reply("1900000004000004");
const R2 = reply("1900000006000006");
const MEETING = "https://notes.example.com/shared/meeting-abc";

let clock: number;
let db: DatabaseSync;
let store: Store;

beforeEach(() => {
  clock = Date.parse("2026-12-10T15:00:00Z");
  db = openDb(":memory:");
  store = createStore({ db, now: () => clock });
});

const ask = (over: Record<string, unknown> = {}) => ({
  kind: "ask",
  action_kind: "reply",
  title: "an ask",
  confidence: 0.8,
  ...over,
});

function card(r: ReturnType<Store["upsertCard"]>) {
  assert.ok(r.result === "created" || r.result === "updated", JSON.stringify(r));
  return r;
}

describe("Slack replies key on the message", () => {
  it("two asks in one thread are two cards", () => {
    const a = card(store.upsertCard(ask({ title: "Sky asks for the deck", source_links: [R1] })));
    const b = card(store.upsertCard(ask({ title: "Sam asks for a date", source_links: [R2] })));
    assert.equal(a.result, "created");
    assert.equal(b.result, "created");
    assert.notEqual(a.card.id, b.card.id);
    assert.equal(store.listCards({}).cards.length, 2);
  });

  it("closing one reply's card does not suppress another reply in the thread", () => {
    const a = card(store.upsertCard(ask({ source_links: [R1] })));
    store.dismissCard(a.card.id, { reason: "not_relevant" });
    assert.equal(store.upsertCard(ask({ source_links: [R1] })).result, "suppressed");
    assert.equal(store.upsertCard(ask({ source_links: [R2] })).result, "created");
  });

  it("short forms of the reply still match it strongly", () => {
    const a = card(store.upsertCard(ask({ source_links: [R1] })));
    for (const short of [
      `${CH} p1900000004000004`,
      "#team p1900000004000004",
      "p1900000004000004",
    ]) {
      const r = card(store.upsertCard(ask({ source_links: [short] })));
      assert.equal(r.card.id, a.card.id, short);
      assert.equal(r.matched_by, undefined, short);
    }
  });

  it("a repeat ask in a reply falls back to the open card for its thread's root message", () => {
    const riley = { from_person: "Riley Chen" };
    const root = card(
      store.upsertCard(ask({ title: "Riley asks", source_links: [ROOT], ...riley })),
    );
    const r = card(
      store.upsertCard(ask({ title: "Riley re-asks", source_links: [R1], from_person: "Riley" })),
    );
    assert.equal(r.result, "updated");
    assert.equal(r.card.id, root.card.id);
    assert.equal(r.matched_by, "thread");
    // The fallback attaches the link, but the card's strong identity does not grow.
    assert.deepEqual(r.card.source_links, [ROOT, R1]);
    assert.ok(!r.card.identity_keys.includes(`slack:${CH}:1900000004.000004`));
    assert.ok(r.card.merged_keys.includes(`slack:${CH}:1900000004.000004`));
    // So a second reply still falls back to the root card, not to "the R1 card".
    const again = card(store.upsertCard(ask({ source_links: [R2], ...riley })));
    assert.equal(again.card.id, root.card.id);
    assert.equal(again.matched_by, "thread");
  });

  it("the root message, or its short form, falls back to a card made from a reply when asked twice", () => {
    const a = card(store.upsertCard(ask({ source_links: [R1] })));
    const short = `${CH} p1900000001000001`;
    const r = card(store.upsertCard(ask({ source_links: [short], asked_twice: true })));
    assert.equal(r.card.id, a.card.id);
    assert.equal(r.matched_by, "thread");
  });

  it("a strong match wins over the thread fallback", () => {
    const replyCard = card(store.upsertCard(ask({ source_links: [R1], item_key: "deck" })));
    const rootCard = card(store.upsertCard(ask({ source_links: [ROOT], item_key: "date" })));
    assert.notEqual(replyCard.card.id, rootCard.card.id);
    const r = card(store.upsertCard(ask({ title: "deck again", source_links: [R1] })));
    assert.equal(r.card.id, replyCard.card.id);
    assert.equal(r.matched_by, undefined);
  });

  it("the thread fallback never suppresses: a new reply under a closed root card is a new card", () => {
    const root = card(store.upsertCard(ask({ source_links: [ROOT] })));
    store.resolveCard(root.card.id, { note: "the user replied" });
    const r = card(store.upsertCard(ask({ source_links: [R1] })));
    assert.equal(r.result, "created");
    assert.notEqual(r.card.id, root.card.id);
  });

  it("add_source_links stores a reply's root as a weak key", () => {
    const a = card(store.upsertCard(ask({ source_links: ["DEMO-5"] })));
    const p = store.patchCard(a.card.id, { add_source_links: [R1] });
    assert.ok(p.result === "updated");
    assert.ok(p.card.identity_keys.includes(`slack:${CH}:1900000004.000004`));
    assert.deepEqual(p.card.weak_keys, [`slack:${CH}:${ROOT_TS}`, `slack-ts:${ROOT_TS}`]);
  });
});

describe("cards stored before thread roots became weak", () => {
  // Old rule: a reply's primary key was the thread root, with the message as an alias.
  function legacyReplyCard(): string {
    const a = card(store.upsertCard(ask({ title: "legacy", source_links: [R1] })));
    const keys = [
      `slack:${CH}:${ROOT_TS}`,
      `slack-ts:1900000004.000004`,
      `slack-ts:${ROOT_TS}`,
      `slack:${CH}:1900000004.000004`,
    ];
    db.prepare("UPDATE cards SET identity_keys = ?, weak_keys = '[]' WHERE id = ?").run(
      JSON.stringify(keys),
      a.card.id,
    );
    db.prepare("DELETE FROM card_keys WHERE card_id = ?").run(a.card.id);
    for (const k of keys)
      db.prepare("INSERT INTO card_keys (key, card_id) VALUES (?, ?)").run(k, a.card.id);
    return a.card.id;
  }

  it("still match their own reply in any form", () => {
    const id = legacyReplyCard();
    assert.equal(card(store.upsertCard(ask({ source_links: [R1] }))).card.id, id);
    assert.equal(
      card(store.upsertCard(ask({ source_links: [`${CH} p1900000004000004`] }))).card.id,
      id,
    );
  });

  it("do not swallow another reply in the same thread, open or closed", () => {
    const id = legacyReplyCard();
    const r = card(store.upsertCard(ask({ source_links: [R2] })));
    assert.equal(r.result, "created");
    store.dismissCard(id, { reason: "stale" });
    assert.equal(store.upsertCard(ask({ source_links: [R1] })).result, "suppressed");
    assert.equal(
      store.upsertCard(ask({ source_links: [reply("1900000007000007")] })).result,
      "created",
    );
  });

  it("are reached by the thread root only as a fallback", () => {
    const id = legacyReplyCard();
    const r = card(store.upsertCard(ask({ source_links: [ROOT], asked_twice: true })));
    assert.equal(r.card.id, id);
    assert.equal(r.matched_by, "thread");
  });
});

describe("item_key", () => {
  const followup = (over: Record<string, unknown>) =>
    ask({ kind: "meeting_followup", action_kind: "follow_up", source_links: [MEETING], ...over });

  it("keeps several commitments from one meeting apart, and reposts find the right one", () => {
    const qa = card(
      store.upsertCard(followup({ title: "Send the QA report", item_key: "Send QA report" })),
    );
    const kit = card(store.upsertCard(followup({ title: "Tell Kit", item_key: "tell-kit" })));
    assert.equal(qa.card.item_key, "send-qa-report");
    assert.equal(kit.result, "created");
    assert.notEqual(qa.card.id, kit.card.id);
    const again = card(
      store.upsertCard(followup({ title: "Resend the QA report", item_key: "send-qa-report" })),
    );
    assert.equal(again.card.id, qa.card.id);
    assert.equal(again.card.title, "Resend the QA report");
    assert.equal(store.getCard(kit.card.id).title, "Tell Kit");
  });

  it("a post without item_key matches as before, and warns when the match is ambiguous", () => {
    const qa = card(store.upsertCard(followup({ title: "QA", item_key: "qa" })));
    clock += 1000;
    const kit = card(store.upsertCard(followup({ title: "Kit", item_key: "kit" })));
    const r = card(store.upsertCard(followup({ title: "Kit, reworded" })));
    assert.equal(r.card.id, kit.card.id, "most recently updated open card");
    assert.equal(r.card.item_key, "kit", "an unkeyed post keeps the card's item_key");
    assert.deepEqual(r.also_matches, [qa.card.id]);
    assert.match(r.warnings?.join(" ") ?? "", /item_key/);
  });

  it("a keyed post never takes over an open unkeyed card; update_decision keys it", () => {
    const old = card(store.upsertCard(followup({ title: "from an earlier run" })));
    const a = card(store.upsertCard(followup({ title: "QA", item_key: "qa" })));
    assert.equal(a.result, "created");
    assert.equal(store.getCard(old.card.id).title, "from an earlier run");
    assert.equal(store.getCard(old.card.id).item_key, null);
    const p = store.patchCard(old.card.id, { item_key: "kit" });
    assert.ok(p.result === "updated" && p.card.item_key === "kit");
    const b = card(store.upsertCard(followup({ title: "Kit, reworded", item_key: "kit" })));
    assert.equal(b.card.id, old.card.id);
  });

  it("a closed card suppresses only posts with its own item_key", () => {
    const qa = card(store.upsertCard(followup({ title: "QA", item_key: "qa" })));
    store.dismissCard(qa.card.id, { reason: "already_handled" });
    assert.equal(store.upsertCard(followup({ item_key: "qa" })).result, "suppressed");
    assert.equal(store.upsertCard(followup({ item_key: "kit" })).result, "created");
  });

  it("separates two asks in one thread even when they fall back to the same root", () => {
    card(store.upsertCard(ask({ source_links: [ROOT], item_key: "deck" })));
    const r = card(store.upsertCard(ask({ source_links: [R1], item_key: "date" })));
    assert.equal(r.result, "created");
  });

  it("patch sets, changes and clears it; it must contain letters or digits", () => {
    const a = card(store.upsertCard(followup({ title: "QA" })));
    const p = store.patchCard(a.card.id, { item_key: "QA report" });
    assert.ok(p.result === "updated" && p.card.item_key === "qa-report");
    const c = store.patchCard(a.card.id, { item_key: null });
    assert.ok(c.result === "updated" && c.card.item_key === null);
    assert.throws(() => store.patchCard(a.card.id, { item_key: "!!!" }), /item_key/);
    assert.throws(() => store.upsertCard(followup({ item_key: 7 })), /item_key must be a string/);
  });
});

describe("container links (T3 thread, Linear issue) hold several asks", () => {
  const LEAD = "t3:lead-thread-1";
  const ISSUE = "https://linear.app/example/issue/DEMO-7/launch-plan";
  const comment = (id: string) => `${ISSUE}#comment-${id}`;

  it("a keyed second ask from a thread the user already answered is created, not suppressed", () => {
    const q1 = card(store.upsertCard(ask({ title: "Q1: pick a name", source_links: [LEAD] })));
    store.resolveCard(q1.card.id, { note: "answered in the thread" });
    clock += 2 * 86_400_000;
    const q2 = store.upsertCard(
      ask({ title: "Q2: approve the copy", source_links: [LEAD], item_key: "approve-copy" }),
    );
    assert.equal(q2.result, "created");
    // The unkeyed repost of Q1 is still suppressed.
    assert.equal(store.upsertCard(ask({ source_links: [LEAD] })).result, "suppressed");
  });

  it("a keyed ask gets its own card while Q1 is open; an unkeyed repost still updates Q1", () => {
    const q1 = card(store.upsertCard(ask({ title: "Q1: pick a name", source_links: [LEAD] })));
    clock += 1000;
    const q2 = card(
      store.upsertCard(ask({ title: "Q2", source_links: [LEAD], item_key: "approve-copy" })),
    );
    assert.equal(q2.result, "created");
    assert.equal(store.getCard(q1.card.id).title, "Q1: pick a name");
    clock += 1000;
    const again = card(
      store.upsertCard(ask({ title: "Q1: pick a name (v2)", source_links: [LEAD] })),
    );
    assert.equal(again.card.id, q1.card.id, "the unkeyed card, though Q2 is more recent");
    assert.deepEqual(again.also_matches, [q2.card.id]);
    assert.equal(store.getCard(q2.card.id).title, "Q2");
  });

  it("a T3 turn is its own card; the thread re-posted bare updates the card it is linked to", () => {
    // "Work on this" links a Slack card to the thread it is worked in.
    const slack = card(
      store.upsertCard(ask({ title: "Sky: review the deck", source_links: [R1] })),
    );
    store.patchCard(slack.card.id, { thread_id: "work-1", add_source_links: ["t3:work-1"] });
    const bare = card(
      store.upsertCard(ask({ title: "Deck review, now drafted", source_links: ["t3:work-1"] })),
    );
    assert.equal(bare.card.id, slack.card.id);
    assert.equal(bare.matched_by, undefined);
    const turn = card(
      store.upsertCard(ask({ title: "Which logo?", source_links: ["t3:work-1#run-3"] })),
    );
    assert.equal(turn.result, "created");
    assert.deepEqual(turn.card.weak_keys, ["t3:work-1"]);
    store.resolveCard(turn.card.id, {});
    const next = store.upsertCard(ask({ title: "Ship it?", source_links: ["t3:work-1#run-5"] }));
    assert.equal(next.result, "created");
    assert.equal(store.upsertCard(ask({ source_links: ["t3:work-1#run-3"] })).result, "suppressed");
  });

  it("Linear comments: each is its own card; a resolved issue card does not hide a new comment", () => {
    const issue = card(
      store.upsertCard(ask({ title: "Own the launch plan", source_links: [ISSUE] })),
    );
    store.resolveCard(issue.card.id, {});
    const a = card(
      store.upsertCard(ask({ title: "Sam: date?", source_links: [comment("aaaa1111")] })),
    );
    const b = card(
      store.upsertCard(ask({ title: "Lee: budget?", source_links: [comment("bbbb2222")] })),
    );
    assert.equal(a.result, "created");
    assert.equal(b.result, "created");
    assert.notEqual(a.card.id, b.card.id);
    store.dismissCard(a.card.id, { reason: "already_handled" });
    assert.equal(
      store.upsertCard(ask({ source_links: [comment("aaaa1111")] })).result,
      "suppressed",
    );
    assert.equal(store.upsertCard(ask({ source_links: [ISSUE] })).result, "suppressed");
  });

  it("a card stored before comments had their own key still matches its comment, and only it", () => {
    const old = card(
      store.upsertCard(ask({ title: "legacy", source_links: [comment("aaaa1111")] })),
    );
    db.prepare("UPDATE cards SET identity_keys = ?, weak_keys = '[]' WHERE id = ?").run(
      JSON.stringify(["linear:DEMO-7"]),
      old.card.id,
    );
    db.prepare("DELETE FROM card_keys WHERE card_id = ?").run(old.card.id);
    db.prepare("INSERT INTO card_keys (key, card_id) VALUES (?, ?)").run(
      "linear:DEMO-7",
      old.card.id,
    );
    const same = card(
      store.upsertCard(ask({ title: "legacy, reworded", source_links: [comment("aaaa1111")] })),
    );
    assert.equal(same.card.id, old.card.id);
    assert.equal(same.matched_by, undefined);
    store.resolveCard(old.card.id, {});
    assert.equal(
      store.upsertCard(ask({ source_links: [comment("aaaa1111")] })).result,
      "suppressed",
    );
    assert.equal(store.upsertCard(ask({ source_links: [comment("cccc3333")] })).result, "created");
  });
});

describe("the thread fallback is for a repeat ask only", () => {
  it("another person's reply is a new card and leaves the root card as it was", () => {
    const sky = card(
      store.upsertCard(
        ask({
          title: "Sky: review the deck",
          draft: "on it",
          source_links: [ROOT],
          from_person: "Sky Reed",
        }),
      ),
    );
    const ari = card(
      store.upsertCard(
        ask({
          kind: "ask",
          action_kind: "approve",
          title: "Ari: approve budget",
          source_links: [R1],
          from_person: "Ari",
        }),
      ),
    );
    assert.equal(ari.result, "created");
    assert.equal(ari.matched_by, undefined);
    const kept = store.getCard(sky.card.id);
    assert.equal(kept.title, "Sky: review the deck");
    assert.equal(kept.from_person, "Sky Reed");
    assert.equal(kept.draft, "on it");
    assert.deepEqual(kept.source_links, [ROOT]);
  });

  it("asked_twice does not merge two different people; an unnamed reply needs asked_twice", () => {
    card(store.upsertCard(ask({ source_links: [ROOT], from_person: "Sky Reed" })));
    const r = store.upsertCard(ask({ source_links: [R1], from_person: "Ari", asked_twice: true }));
    assert.equal(r.result, "created");
    assert.equal(store.upsertCard(ask({ source_links: [R2] })).result, "created");
  });

  it("the same person's reply updates the root card", () => {
    const sky = card(store.upsertCard(ask({ source_links: [ROOT], from_person: "Sky Reed" })));
    const r = card(
      store.upsertCard(ask({ title: "Sky again", source_links: [R1], from_person: "sky reed" })),
    );
    assert.equal(r.card.id, sky.card.id);
    assert.equal(r.matched_by, "thread");
  });
});

describe("a merged reply stays merged", () => {
  const merge = () => {
    const root = card(store.upsertCard(ask({ source_links: [ROOT], from_person: "Riley" })));
    const r = card(store.upsertCard(ask({ source_links: [R1], from_person: "Riley" })));
    assert.equal(r.card.id, root.card.id);
    return root.card.id;
  };

  it("reposting it after the user resolves the card is suppressed; a new reply is not", () => {
    const id = merge();
    store.resolveCard(id, { note: "replied" });
    const again = store.upsertCard(ask({ source_links: [R1], from_person: "Riley" }));
    assert.equal(again.result, "suppressed");
    assert.equal(again.result === "suppressed" && again.matched_card_id, id);
    assert.equal(
      store.upsertCard(ask({ source_links: [R2], from_person: "Riley" })).result,
      "created",
    );
  });

  it("while the card is open, the same reply finds it whoever is named", () => {
    const id = merge();
    const r = card(
      store.upsertCard(ask({ title: "reworded", source_links: [`${CH} p1900000004000004`] })),
    );
    assert.equal(r.card.id, id);
    assert.equal(r.matched_by, "thread");
    assert.ok(!r.card.identity_keys.includes(`slack:${CH}:1900000004.000004`));
  });

  it("cards merged before merged_keys (reply keys in weak_keys) suppress the reply too", () => {
    const id = merge();
    const c = store.getCard(id);
    db.prepare("UPDATE cards SET weak_keys = ?, merged_keys = '[]' WHERE id = ?").run(
      JSON.stringify([...c.weak_keys, ...c.merged_keys]),
      id,
    );
    store.resolveCard(id, {});
    assert.equal(store.upsertCard(ask({ source_links: [R1] })).result, "suppressed");
  });
});
