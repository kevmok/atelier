// Replay daily digests day by day through the store. The same item, reworded,
// renumbered or moved to another section on a later day, must land on the
// same card; items with no shared link must not.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/db.ts";
import { canonicalizeLink, identityFromLinks } from "../src/identity.ts";
import { createStore, type Store } from "../src/store.ts";
import { localWallToUtc } from "../src/time.ts";
import { decisionItems, parseDigest, postItem, type ReplayRecord } from "./helpers/digest.ts";

const here = dirname(fileURLToPath(import.meta.url));

function localNoon(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return localWallToUtc(y, m, d, 12, 0);
}

function newStore() {
  const clock = { now: 0 };
  const store = createStore({ db: openDb(":memory:"), now: () => clock.now });
  return { store, clock };
}

function replayDay(store: Store, clock: { now: number }, day: string, md: string): ReplayRecord[] {
  clock.now = localNoon(day);
  return decisionItems(parseDigest(md, day)).map((item) => postItem(store, item));
}

describe("replay: synthetic digests", () => {
  const days = ["2030-01-07", "2030-01-08", "2030-01-09"];
  const md = Object.fromEntries(
    days.map((d) => [d, readFileSync(join(here, "fixtures/digests", `${d}.md`), "utf8")]),
  );

  it("maps reworded and renumbered items to the same card, and suppresses a resolved one", () => {
    const { store, clock } = newStore();
    const d1 = replayDay(store, clock, days[0], md[days[0]]);
    const d2 = replayDay(store, clock, days[1], md[days[1]]);

    const find = (records: ReplayRecord[], re: RegExp) => {
      const r = records.find((x) => re.test(x.item.text));
      assert.ok(r, `no item matching ${re}`);
      return r;
    };

    // The user replies to Casey after day 2; the digest lists it as closed on day 3.
    const casey = find(d2, /^Casey asked again/);
    assert.equal(
      find(d1, /^Casey group DM/).cardId,
      casey.cardId,
      "Casey: quick reply on day 1, Do today #4 on day 2",
    );
    store.resolveCard(casey.cardId!, { note: "replied" });

    const d3 = replayDay(store, clock, days[2], md[days[2]]);

    // Riley: Do today #2 (reply permalink with thread_ts) -> Quick replies -> "C… p…" short form.
    const riley = [
      find(d1, /^Print labels\?/),
      find(d2, /^Riley needs labels/),
      find(d3, /^Riley labels C0FAKE/),
    ];
    assert.equal(new Set(riley.map((r) => r.cardId)).size, 1, "Riley maps to one card");
    assert.equal(riley[0].item.number, 2);
    assert.equal(riley[2].item.section, "Not read (carry-overs)");

    // Jordan: permalink with thread_ts on day 2 -> "#channel p…" on day 3.
    assert.equal(
      find(d2, /^Jordan #feedback https/).cardId,
      find(d3, /^Jordan #feedback p/).cardId,
    );

    // Signage: bare DEMO-41 bullet -> Do today #3 (with a Slack link) -> #1 as a Linear URL.
    const signage = [
      find(d1, /^Signage DEMO-41 due Tuesday/),
      find(d2, /^Signage DEMO-41 due today/),
      find(d3, /^Signage overdue/),
    ];
    assert.equal(new Set(signage.map((r) => r.cardId)).size, 1, "signage maps to one card");
    assert.deepEqual(
      signage.map((r) => r.item.number),
      [null, 3, 1],
    );

    // Seed catalog: T3 thread id, #2 on both days, reworded.
    const catalog = [find(d2, /^Seed catalog review/), find(d3, /^Seed catalog corrections/)];
    assert.equal(catalog[0].cardId, catalog[1].cardId);

    // Similar wording but no shared link: a different card.
    assert.notEqual(find(d1, /^Seed inventory/).cardId, catalog[0].cardId);

    // No links at all: rejected, never guessed from words.
    const morgan = find(d2, /^Reply to Morgan/);
    assert.equal(morgan.result.result, "rejected");

    // Resolved on day 2, mentioned again on day 3: suppressed.
    const again = find(d3, /^Casey follow-up/);
    assert.equal(again.result.result, "suppressed");
    assert.equal(again.cardId, casey.cardId);

    assert.equal(store.listCards({ status: "all" }).cards.length, 7);
    assert.equal(store.listCards({}).cards.length, 6);
  });
});

describe("replay: identity across the whole sample", () => {
  it("carries items across days onto the same cards, with no false merges", (t) => {
    const { store, clock } = newStore();
    const records: ReplayRecord[] = [];
    for (const day of ["2030-01-07", "2030-01-08", "2030-01-09"]) {
      const dayRecords = replayDay(
        store,
        clock,
        day,
        readFileSync(join(here, "fixtures/digests", `${day}.md`), "utf8"),
      );
      assert.ok(
        dayRecords.some((r) => r.cardId),
        `${day}: at least one item with a link`,
      );
      records.push(...dayRecords);
    }

    // Nothing was resolved, so nothing is suppressed; the only rejections are items with no link.
    for (const r of records) {
      assert.notEqual(r.result.result, "suppressed");
      if (r.result.result === "rejected")
        assert.equal(identityFromLinks(r.item.links).keys.length, 0, r.result.reason);
    }
    const posted = records.filter((r) => r.cardId);

    // No false merges: two items share a card only if a chain of shared identity keys connects them.
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      const p = parent.get(x) ?? x;
      if (p === x) return x;
      const root = find(p);
      parent.set(x, root);
      return root;
    };
    const union = (a: string, b: string) => parent.set(find(a), find(b));
    const itemKey = (r: ReplayRecord) => `${r.item.day}#${r.item.index}`;
    for (const r of posted)
      for (const k of identityFromLinks(r.item.links).keys) union(itemKey(r), `key:${k}`);
    const byCard = new Map<string, ReplayRecord[]>();
    for (const r of posted) byCard.set(r.cardId!, [...(byCard.get(r.cardId!) ?? []), r]);
    for (const [cardId, rs] of byCard) {
      const roots = new Set(rs.map((r) => find(itemKey(r))));
      assert.equal(roots.size, 1, `card ${cardId} merged items with no shared link`);
    }

    // Short-form Slack refs on later days ("C… p…", "#channel p…") meet the permalink from an earlier day.
    const tsToCard = new Map<string, string>();
    let shortChecks = 0;
    for (const r of posted) {
      const links = r.item.links.map((l) => canonicalizeLink(l)).filter((l) => l !== null);
      const shortOnly = links.length > 0 && links.every((l) => l.type === "slack" && !l.openable);
      if (shortOnly) {
        for (const l of links) {
          const ts = [l.key, ...l.aliases].filter((k) => k.startsWith("slack-ts:"));
          const earlier = ts.map((k) => tsToCard.get(k)).find(Boolean);
          if (earlier) {
            shortChecks++;
            assert.equal(
              r.cardId,
              earlier,
              `${r.item.day} short-form ref should map to the earlier permalink's card`,
            );
          }
        }
      }
      for (const l of links) {
        if (l.type !== "slack" || !l.openable) continue;
        for (const k of [l.key, ...l.aliases])
          if (k.startsWith("slack-ts:") && !tsToCard.has(k)) tsToCard.set(k, r.cardId!);
      }
    }
    assert.ok(shortChecks > 0, "expected at least one short-form carry-over in the sample digests");

    // The same card shows up on several days with different wording and position.
    let reworded = 0;
    let moved = 0;
    for (const rs of byCard.values()) {
      const days = new Set(rs.map((r) => r.item.day));
      if (days.size < 2) continue;
      if (new Set(rs.map((r) => r.item.text)).size > 1) reworded++;
      if (new Set(rs.map((r) => `${r.item.section}#${r.item.number ?? "-"}`)).size > 1) moved++;
    }
    assert.ok(reworded > 0, "expected reworded carry-overs");
    assert.ok(moved > 0, "expected renumbered or moved carry-overs");
    assert.ok(byCard.size < posted.length, "expected some items to collapse onto existing cards");

    t.diagnostic(
      `items=${records.length} posted=${posted.length} cards=${byCard.size} ` +
        `multi_day_cards=${[...byCard.values()].filter((rs) => new Set(rs.map((r) => r.item.day)).size > 1).length} ` +
        `reworded=${reworded} moved=${moved} short_form_matches=${shortChecks} no_link_items=${records.length - posted.length}`,
    );
  });
});
