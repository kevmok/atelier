import { describe, expect, it } from "vite-plus/test";

import type { QueueCard } from "../queue/model";
import { parseSpace, type Space } from "../spaces/model";
import {
  approvalChoices,
  approvalPanelKind,
  queueCrumbKind,
  queuePanel,
  queuePrimary,
  spaceForCard,
  spaceForThread,
  threadCrumbState,
} from "./cardMeta.logic";

const space = (input: Partial<Space> & Pick<Space, "id" | "name">): Space =>
  parseSpace({ created_at: "", updated_at: "", ...input })!;

const SPACES = [
  space({ id: "atlas", name: "Atlas", emoji: "💾", group_id: "grp-atlas" }),
  space({ id: "atelier", name: "Atelier", emoji: "🎨", lead_thread_id: "thr-lead" }),
];

describe("card Space", () => {
  it("finds a thread's Space by its group, else by the Space it leads", () => {
    expect(spaceForThread({ id: "t1", group: { id: "grp-atlas" } }, SPACES)?.id).toBe("atlas");
    expect(spaceForThread({ id: "thr-lead", group: null }, SPACES)?.id).toBe("atelier");
    expect(spaceForThread({ id: "t2" }, SPACES)).toBe(null);
  });

  it("finds a queue card's Space by its id", () => {
    expect(spaceForCard({ space_id: "atlas" }, SPACES)?.emoji).toBe("💾");
    expect(spaceForCard({ space_id: "gone" }, SPACES)).toBe(null);
    expect(spaceForCard({ space_id: null }, SPACES)).toBe(null);
  });
});

describe("thread crumb", () => {
  it("says what the thread is waiting on", () => {
    expect(threadCrumbState("approval")).toBe("needs-ok");
    expect(threadCrumbState("input")).toBe("asked");
    expect(threadCrumbState("request")).toBe("guest");
    expect(threadCrumbState("failed")).toBe("failed");
    expect(threadCrumbState("limited")).toBe("limited");
  });
});

describe("approval panel", () => {
  it("labels the ask by what it runs", () => {
    expect(approvalPanelKind({ requestKind: "command" })).toBe("command");
    expect(approvalPanelKind({ requestKind: "file-change" })).toBe("file-change");
    expect(approvalPanelKind({ requestKind: "file-read" })).toBe("file-read");
    expect(approvalPanelKind({ requestKind: "mcp-elicitation" })).toBe("tool");
    expect(approvalPanelKind({ requestKind: "permission" })).toBe("permission");
    expect(approvalPanelKind({ requestKind: "command", pushHooks: { branch: "main" } })).toBe(
      "push-hooks",
    );
  });

  it("puts Approve first, Decline after the allow choices, and Cancel behind more", () => {
    const { pills, more } = approvalChoices([
      { decision: "cancel" },
      { decision: "decline" },
      { decision: "acceptForSession" },
      { decision: "accept" },
    ] as const);
    expect(pills.map((option) => option.decision)).toEqual([
      "accept",
      "acceptForSession",
      "decline",
    ]);
    expect(more.map((option) => option.decision)).toEqual(["cancel"]);
  });
});

describe("queue card", () => {
  const card = (input: Partial<QueueCard>): Pick<QueueCard, "kind" | "body" | "draft"> => ({
    kind: "ask",
    body: null,
    draft: null,
    ...input,
  });

  it("names each kind in the crumb", () => {
    expect(queueCrumbKind("unsent_draft")).toBe("draft");
    expect(queueCrumbKind("ask")).toBe("decision");
    expect(queueCrumbKind("action")).toBe("action");
    expect(queueCrumbKind("meeting_followup")).toBe("meeting");
  });

  it("puts a draft in the panel and its context above it", () => {
    expect(queuePanel(card({ kind: "unsent_draft", body: "Taylor asked…", draft: "Hi" }))).toEqual({
      type: "draft",
      context: "Taylor asked…",
    });
  });

  it("shows and copies a draft on any kind, and ignores an empty one", () => {
    for (const kind of ["ask", "action", "meeting_followup"] as const) {
      expect(queuePanel(card({ kind, body: "Why", draft: "Hi" }))).toEqual({
        type: "draft",
        context: "Why",
      });
      expect(queuePrimary({ card: card({ kind, draft: "Hi" }), canSendToThread: true })).toBe(
        "copy",
      );
    }
    expect(queuePanel(card({ kind: "unsent_draft", draft: " " }))).toEqual({ type: "none" });
    expect(
      queuePrimary({ card: card({ kind: "action", draft: "" }), canSendToThread: false }),
    ).toBe("work");
  });

  it("labels a plain card's body by kind, and shows no panel without one", () => {
    expect(queuePanel(card({ kind: "ask", body: "x" }))).toEqual({ type: "body", label: "ask" });
    expect(queuePanel(card({ kind: "action", body: "x" }))).toEqual({
      type: "body",
      label: "todo",
    });
    expect(queuePanel(card({ kind: "meeting_followup", body: "x" }))).toEqual({
      type: "body",
      label: "followup",
    });
    expect(queuePanel(card({ kind: "unsent_draft", body: "x" }))).toEqual({
      type: "body",
      label: "context",
    });
    expect(queuePanel(card({ kind: "action" }))).toEqual({ type: "none" });
  });

  it("fills Copy draft, then Send to thread, then Work on this", () => {
    expect(
      queuePrimary({ card: card({ kind: "unsent_draft", draft: "Hi" }), canSendToThread: true }),
    ).toBe("copy");
    expect(queuePrimary({ card: card({ kind: "action" }), canSendToThread: true })).toBe(
      "send-to-thread",
    );
    expect(queuePrimary({ card: card({ kind: "ask" }), canSendToThread: false })).toBe("work");
  });
});
