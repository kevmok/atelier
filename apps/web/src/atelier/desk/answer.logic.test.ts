import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { readReply } from "./answer.logic";

const AT = Date.parse("2026-12-22T15:12:00Z");
type Thread = NonNullable<Parameters<typeof readReply>[0]>;

function message(
  id: string,
  role: "user" | "assistant",
  text: string,
  extra: { runId?: string; streaming?: boolean; minutes?: number } = {},
) {
  return {
    id,
    role,
    text,
    runId: extra.runId ?? null,
    streaming: extra.streaming ?? false,
    createdAt: DateTime.makeUnsafe(AT + (extra.minutes ?? 0) * 60_000),
  };
}
const thread = (
  messages: ReturnType<typeof message>[],
  runs: { id: string; userMessageId: string; status: string }[],
) => ({ messages, runs }) as unknown as Thread;
const ask = { text: "put the seeds on hold", at: AT };

describe("Desk's reply", () => {
  it("is working until the message arrives, and through a run that has said something", () => {
    const working = { state: "working", text: null, streaming: false };
    expect(readReply(null, ask)).toEqual(working);
    expect(readReply(thread([], []), ask)).toEqual(working);
    const messages = [message("u1", "user", ask.text)];
    const runs = [{ id: "r1", userMessageId: "u1", status: "running" }];
    expect(readReply(thread(messages, runs), ask)).toEqual(working);
    const said = [
      ...messages,
      message("a1", "assistant", "On it", { runId: "r1", streaming: true }),
    ];
    expect(readReply(thread(said, runs), ask)).toEqual({
      state: "working",
      text: "On it",
      streaming: true,
    });
  });

  it("is the last thing said after this ask, not an older one in the same words", () => {
    const messages = [
      message("u0", "user", ask.text, { runId: "r0", minutes: -90 }),
      message("a0", "assistant", "Old answer", { runId: "r0", minutes: -89 }),
      message("u1", "user", ask.text, { runId: "r1" }),
      message("a1", "assistant", "Looking", { runId: "r1" }),
      message("a2", "assistant", "Both are on hold.", { runId: "r1" }),
    ];
    const runs = [
      { id: "r0", userMessageId: "u0", status: "completed" },
      { id: "r1", userMessageId: "u1", status: "completed" },
    ];
    expect(readReply(thread(messages, runs), ask)).toEqual({
      state: "done",
      text: "Both are on hold.",
      streaming: false,
    });
    expect(readReply(thread(messages.slice(0, 2), runs), ask).text).toBeNull();
  });

  it("says when it stopped or waits", () => {
    const messages = [message("u1", "user", ask.text, { runId: "r1" })];
    const state = (status: string) =>
      readReply(thread(messages, [{ id: "r1", userMessageId: "u1", status }]), ask).state;
    expect(state("failed")).toBe("failed");
    expect(state("cancelled")).toBe("failed");
    expect(state("waiting")).toBe("waiting");
  });
});
