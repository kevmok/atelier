import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkThreshold,
  decideMatch,
  effectiveStatus,
  THRESHOLDS,
  type MatchCandidate,
  type ThresholdInput,
} from "../src/rules.ts";
import { DAY_MS } from "../src/time.ts";

const base: ThresholdInput = {
  kind: "action",
  action_kind: "review",
  confidence: 0.6,
  draft: null,
  has_later_replies: false,
  recheck_score: null,
};

describe("thresholds", () => {
  it("unsent draft: 0.65 without text, 0.45 with text", () => {
    const draft = { ...base, kind: "unsent_draft" as const, action_kind: "send" as const };
    assert.equal(checkThreshold({ ...draft, confidence: 0.64 }).keep, false);
    assert.equal(checkThreshold({ ...draft, confidence: 0.65 }).keep, true);
    assert.equal(
      checkThreshold({ ...draft, confidence: 0.45, draft: "Thanks, will do" }).keep,
      true,
    );
    assert.equal(
      checkThreshold({ ...draft, confidence: 0.44, draft: "Thanks, will do" }).keep,
      false,
    );
    assert.equal(
      checkThreshold({ ...draft, confidence: 0.5, draft: "   " }).keep,
      false,
      "blank draft text does not count",
    );
  });

  it("action for the user: 0.55 and a specific action kind", () => {
    assert.equal(checkThreshold({ ...base, confidence: 0.54 }).keep, false);
    assert.equal(checkThreshold({ ...base, confidence: 0.55 }).keep, true);
    const noKind = checkThreshold({ ...base, confidence: 0.99, action_kind: null });
    assert.equal(noKind.keep, false);
    assert.match(!noKind.keep ? noKind.reason : "", /specific action_kind/);
    for (const kind of ["ask", "meeting_followup"] as const) {
      assert.equal(checkThreshold({ ...base, kind, confidence: 0.55 }).keep, true);
      assert.equal(
        checkThreshold({ ...base, kind, action_kind: null, confidence: 0.9 }).keep,
        false,
      );
    }
  });

  it("asks with later replies need a re-check of at least 0.45", () => {
    const ask = {
      ...base,
      kind: "ask" as const,
      action_kind: "reply" as const,
      has_later_replies: true,
    };
    assert.equal(checkThreshold({ ...ask, confidence: 0.8, recheck_score: 0.44 }).keep, false);
    assert.equal(checkThreshold({ ...ask, confidence: 0.8, recheck_score: 0.45 }).keep, true);
    assert.equal(
      checkThreshold({ ...ask, confidence: 0.8 }).keep,
      true,
      "falls back to confidence when no re-check score",
    );
    assert.equal(
      checkThreshold({ ...ask, confidence: 0.5, recheck_score: 0.9 }).keep,
      false,
      "the kind bar still applies",
    );
  });

  it("rejections say why", () => {
    const r = checkThreshold({ ...base, confidence: 0.3 });
    assert.equal(r.keep, false);
    assert.equal(r.threshold, THRESHOLDS.actionRequired);
    assert.match(!r.keep ? r.reason : "", /0\.3 is below 0\.55/);
  });
});

describe("identity match decision", () => {
  const now = Date.parse("2026-12-10T18:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  const card = (over: Partial<MatchCandidate>): MatchCandidate => ({
    id: "c1",
    status: "open",
    snoozed_until: null,
    resolved_at: null,
    updated_at: iso(now - 1000),
    ...over,
  });

  it("no matches -> create", () => {
    assert.deepEqual(decideMatch([], now), { action: "create" });
  });

  it("an open match updates in place (most recently updated wins)", () => {
    const d = decideMatch(
      [card({ id: "old", updated_at: iso(now - 5000) }), card({ id: "new" })],
      now,
    );
    assert.equal(d.action, "update");
    assert.equal(d.action === "update" && d.card.id, "new");
  });

  it("resolved and dismissed matches suppress for 7 days, then stop blocking", () => {
    for (const status of ["resolved", "dismissed"] as const) {
      const within = decideMatch([card({ status, resolved_at: iso(now - 6.9 * DAY_MS) })], now);
      assert.equal(within.action, "suppress", status);
      assert.equal(within.action === "suppress" && within.blocked_until, iso(now + 0.1 * DAY_MS));
      const after = decideMatch([card({ status, resolved_at: iso(now - 7 * DAY_MS - 1) })], now);
      assert.equal(after.action, "create", `${status} after 7 days`);
    }
  });

  it("snoozed blocks until expiry, then counts as open", () => {
    const snoozed = card({ status: "snoozed", snoozed_until: iso(now + 3600_000) });
    assert.equal(decideMatch([snoozed], now).action, "suppress");
    const expired = card({ status: "snoozed", snoozed_until: iso(now - 1) });
    assert.equal(effectiveStatus(expired, now), "open");
    assert.equal(decideMatch([expired], now).action, "update");
  });

  it("an open match beats a suppressing one", () => {
    const d = decideMatch(
      [card({ id: "r", status: "resolved", resolved_at: iso(now - DAY_MS) }), card({ id: "o" })],
      now,
    );
    assert.equal(d.action === "update" && d.card.id, "o");
  });
});
