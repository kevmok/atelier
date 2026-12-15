import "./helpers/test-profile.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeMultipliers,
  deadlineProximity,
  isVip,
  RANKING,
  scoreCard,
  type RankInput,
} from "../src/ranking.ts";
import { localDate, normalizeDeadline } from "../src/time.ts";

// 2026-12-10 22:30 Central (2026-12-11 04:30 UTC): late evening, so UTC is already "tomorrow".
const now = Date.parse("2026-12-11T04:30:00Z");
const ctx = {
  now,
  spaceImportance: { orchard: 0.9, misc: 0.1 },
  multipliers: { kind: {}, space: {} },
};
const card: RankInput = {
  kind: "action",
  action_kind: "review",
  deadline: null,
  urgency: "normal",
  confidence: 0.7,
  from_person: null,
  asked_twice: false,
  draft: null,
  space_id: null,
};

describe("deadlines in US Central", () => {
  it("uses the Central calendar day, not UTC", () => {
    assert.equal(localDate(now), "2026-12-10");
    assert.equal(deadlineProximity("2026-12-10", now), "today");
    assert.equal(deadlineProximity("2026-12-11", now), "tomorrow");
    assert.equal(deadlineProximity("2026-12-09", now), "overdue");
    assert.equal(deadlineProximity("2026-12-15", now), "thisWeek");
    assert.equal(deadlineProximity("2027-01-30", now), "later");
    assert.equal(deadlineProximity(null, now), "none");
  });
  it("datetimes: overdue, within 3 hours, and Central wall time without an offset", () => {
    assert.equal(deadlineProximity("2026-12-11T04:00:00Z", now), "overdue");
    assert.equal(deadlineProximity("2026-12-11T06:00:00Z", now), "within3h");
    assert.equal(
      normalizeDeadline("2026-12-11T15:30"),
      "2026-12-11T21:30:00.000Z",
      "15:30 Central = 21:30 UTC in December",
    );
    assert.equal(normalizeDeadline("2026-07-01T15:30"), "2026-07-01T20:30:00.000Z", "CDT in July");
    assert.equal(deadlineProximity("2026-12-11T15:30", now), "tomorrow");
  });
});

describe("score", () => {
  it("closer deadlines rank higher", () => {
    const s = (deadline: string | null) => scoreCard({ ...card, deadline }, ctx).score;
    assert.ok(s("2026-12-09") > s("2026-12-10"));
    assert.ok(s("2026-12-10") > s("2026-12-11"));
    assert.ok(s("2026-12-11") > s(null));
  });
  it("action kind, urgency, Space importance and confidence all count", () => {
    const s = (over: Partial<RankInput>) => scoreCard({ ...card, ...over }, ctx).score;
    assert.ok(s({ action_kind: "decide" }) > s({ action_kind: "schedule" }));
    assert.ok(s({ urgency: "urgent" }) > s({ urgency: "low" }));
    assert.ok(s({ space_id: "orchard" }) > s({ space_id: "misc" }));
    assert.ok(s({ confidence: 0.95 }) > s({ confidence: 0.6 }));
    assert.equal(
      s({ space_id: "unknown" }),
      s({ space_id: null }),
      "unknown Space uses the default importance",
    );
  });
  it("boosts: from Ari, asked twice, draft ready", () => {
    const plain = scoreCard(card, ctx).score;
    assert.ok(isVip("Ari Lake") && isVip("ari") && !isVip("Aria K") && !isVip(null));
    assert.equal(
      scoreCard({ ...card, from_person: "Ari Lake" }, ctx).score,
      Math.round((plain + RANKING.boosts.vip) * 1e4) / 1e4,
    );
    assert.ok(scoreCard({ ...card, asked_twice: true }, ctx).score > plain);
    assert.ok(scoreCard({ ...card, draft: "Sounds good" }, ctx).score > plain);
  });
  it("returns the parts it was built from", () => {
    const { score, parts } = scoreCard({ ...card, deadline: "2026-12-10" }, ctx);
    assert.equal(parts.deadline_label, "today");
    const sum =
      parts.action_kind +
      parts.deadline +
      parts.urgency +
      parts.space +
      parts.confidence +
      parts.boosts;
    assert.equal(score, Math.round(sum * 1e4) / 1e4);
  });
  it("multipliers scale the score", () => {
    const plain = scoreCard({ ...card, space_id: "orchard" }, ctx).score;
    const damped = scoreCard(
      { ...card, space_id: "orchard" },
      { ...ctx, multipliers: { kind: { action: 0.8 }, space: { orchard: 0.9 } } },
    ).score;
    assert.equal(damped, Math.round(plain * 0.8 * 0.9 * 1e4) / 1e4);
  });
});

describe("dismissal nudges", () => {
  const at = new Date(now - 3600_000).toISOString();
  it("not_relevant nudges kind and Space down, wrong_context only the Space, already_handled nothing", () => {
    const m = computeMultipliers(
      [
        { type: "not_relevant", kind: "ask", space_id: "misc", at },
        { type: "wrong_context", kind: "action", space_id: "orchard", at },
        { type: "already_handled", kind: "unsent_draft", space_id: "orchard", at },
      ],
      now,
    );
    assert.equal(m.kind.ask, 0.95);
    assert.equal(m.space.misc, 0.95);
    assert.equal(m.kind.action, 1);
    assert.equal(m.space.orchard, 0.95);
    assert.equal(m.kind.unsent_draft, 1);
  });
  it("resolutions nudge back up; everything is clamped to the fixed range", () => {
    const many = (type: "not_relevant" | "resolved", n: number) =>
      Array.from({ length: n }, () => ({ type, kind: "ask", space_id: "misc", at }));
    assert.equal(
      computeMultipliers(many("not_relevant", 50), now).kind.ask,
      RANKING.multiplierRange[0],
    );
    assert.equal(
      computeMultipliers(many("resolved", 50), now).space.misc,
      RANKING.multiplierRange[1],
    );
    assert.equal(
      computeMultipliers([...many("not_relevant", 2), ...many("resolved", 5)], now).kind.ask,
      1,
    );
  });
  it("only recent feedback counts", () => {
    const old = new Date(now - 31 * 24 * 3600_000).toISOString();
    assert.deepEqual(
      computeMultipliers([{ type: "not_relevant", kind: "ask", space_id: null, at: old }], now),
      { kind: {}, space: {} },
    );
  });
});
