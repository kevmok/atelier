import { describe, expect, it } from "vite-plus/test";

import { agentVerb, draftCopyLogEntry } from "./card.logic";
import { FIXTURE_NOW_MS } from "../fixtures";
import { fixtureQueueCards, QUEUE_FIXTURE_IDS } from "./fixtures";
import {
  classifySourceLink,
  firstSlackLink,
  normalizeThreadId,
  sourceChipLinks,
} from "./links.logic";

const summary = (raw: string) => {
  const link = classifySourceLink(raw);
  return [link.type, link.label, link.open.via];
};

describe("classifySourceLink", () => {
  it("sorts the link forms the queue accepts into chips", () => {
    expect(summary("https://example.slack.com/archives/CDEMO0001/p1700000000123456")).toEqual([
      "slack",
      "",
      "external",
    ]);
    expect(summary("CDEMO0001 p1700000000123456")).toEqual(["slack", "", "none"]);
    expect(summary("slack:CDEMO0001:1700000000.123456")).toEqual(["slack", "", "none"]);
    expect(summary("https://linear.app/example/issue/demo-816/some-title")).toEqual([
      "linear",
      "DEMO-816",
      "external",
    ]);
    expect(summary("https://linear.app/example/project/launch-checklist-abcdef123456")).toEqual([
      "linear",
      "Launch checklist",
      "external",
    ]);
    expect(
      summary("https://linear.app/example/initiative/expand-access-ff00cc123456/overview"),
    ).toEqual(["linear", "Expand access", "external"]);
    expect(summary("https://linear.app/example/team/DEMO/active")).toEqual([
      "linear",
      "",
      "external",
    ]);
    expect(summary("DEMO-844")).toEqual(["linear", "DEMO-844", "none"]);
    expect(summary("linear:demo-844")).toEqual(["linear", "DEMO-844", "none"]);
    expect(summary("t3:thread-1")).toEqual(["t3", "", "thread"]);
    expect(summary("mcp:abc-123")).toEqual(["t3", "", "thread"]);
    expect(summary("/Users/example/notes/plan.md")).toEqual(["file", "plan.md", "editor"]);
    expect(summary("file:///Users/example/My%20Notes/a.md")).toEqual(["file", "a.md", "editor"]);
    expect(summary("https://www.docs.example.invalid/page-1")).toEqual([
      "url",
      "docs.example.invalid",
      "external",
    ]);
    expect(summary("docs.example.invalid/page-2")).toEqual([
      "url",
      "docs.example.invalid",
      "external",
    ]);
    expect(summary("gcal:event-1")).toEqual(["url", "gcal", "none"]);
  });

  it("reads thread ids from T3 links and card thread ids", () => {
    const link = classifySourceLink("t3code://app/#/env-1/thread-9");
    expect(link.open).toEqual({ via: "thread", threadId: "thread-9" });
    expect(classifySourceLink("file:///Users/example/My%20Notes/a.md").open).toEqual({
      via: "editor",
      path: "/Users/example/My Notes/a.md",
    });
    expect(classifySourceLink("/Users/example/100%25.md").open).toEqual({
      via: "editor",
      path: "/Users/example/100%25.md",
    });
    expect(normalizeThreadId("t3:abc")).toBe("abc");
    expect(normalizeThreadId("mcp:abc")).toBe("mcp:abc");
    expect(normalizeThreadId("t3:mcp:launch:abc#turn-7")).toBe("mcp:launch:abc");
    expect(classifySourceLink("t3:abc#turn-7").open).toEqual({ via: "thread", threadId: "abc" });
  });

  it("finds the first Slack link a browser can open", () => {
    const permalink = "https://example.slack.com/archives/CDEMO0001/p1700000000123456";
    const links = ["CDEMO0001 p1700000000123456", "DEMO-1", permalink].map(classifySourceLink);
    expect(firstSlackLink(links)?.raw).toBe(permalink);
    expect(firstSlackLink([classifySourceLink("DEMO-1")])).toBeNull();
  });

  it("knows a quick-capture id, which opens nothing and gets no chip", () => {
    const capture = "capture:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    expect(summary(capture)).toEqual(["capture", "", "none"]);
    expect(summary("capture:AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE")).toEqual([
      "capture",
      "",
      "none",
    ]);
    expect(summary("capture:not-a-uuid")).toEqual(["url", "capture", "none"]);
    expect(sourceChipLinks([capture])).toEqual([]);
    expect(sourceChipLinks([capture, "DEMO-844"]).map((link) => link.raw)).toEqual(["DEMO-844"]);
  });
});

describe("card logic", () => {
  const cards = fixtureQueueCards(FIXTURE_NOW_MS);
  const byId = (id: string) => cards.find((card) => card.id === id)!;

  it("offers Send to thread only for agent-doable actions with a thread", () => {
    expect(agentVerb(byId(QUEUE_FIXTURE_IDS.agent))).toBe("prepare");
    expect(agentVerb({ ...byId(QUEUE_FIXTURE_IDS.agent), action_kind: "follow_up" })).toBe("draft");
    expect(agentVerb({ ...byId(QUEUE_FIXTURE_IDS.agent), action_kind: "decide" })).toBeNull();
    expect(agentVerb({ ...byId(QUEUE_FIXTURE_IDS.agent), thread_id: null })).toBeNull();
    expect(agentVerb({ ...byId(QUEUE_FIXTURE_IDS.draft), thread_id: "fx-failed" })).toBeNull();
  });

  it("logs a copied draft as sent, or as edited with Alex's text", () => {
    const draft = byId(QUEUE_FIXTURE_IDS.draft);
    expect(draftCopyLogEntry(draft, `${draft.draft}\n`)).toEqual({
      action: "sent",
      text: `${draft.draft}\n`,
      meta: { via: "copy" },
    });
    expect(draftCopyLogEntry(draft, "Shorter reply")).toMatchObject({
      action: "edited",
      text: "Shorter reply",
    });
  });
});
