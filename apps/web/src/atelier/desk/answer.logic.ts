// What Desk said to the last thing asked on Home, read from its thread.

import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface DeskAsk {
  readonly text: string;
  /** When it was sent, in ms. */
  readonly at: number;
}

export interface DeskReply {
  readonly state: "working" | "done" | "waiting" | "failed";
  /** The latest thing Desk wrote, whole or still arriving. */
  readonly text: string | null;
  readonly streaming: boolean;
}

const WORKING = new Set(["queued", "preparing", "starting", "running"]);
/** The message is stamped by the server, a moment before or after the send returns. */
const SLACK_MS = 60_000;

export function readReply(
  thread: Pick<OrchestrationV2ThreadProjection, "messages" | "runs"> | null,
  ask: DeskAsk,
): DeskReply {
  const waiting: DeskReply = { state: "working", text: null, streaming: false };
  if (thread === null) return waiting;
  const start = thread.messages.findLastIndex(
    (message) =>
      message.role === "user" &&
      message.text.trim() === ask.text.trim() &&
      DateTime.toEpochMillis(message.createdAt) >= ask.at - SLACK_MS,
  );
  const question = thread.messages[start];
  if (!question) return waiting;
  const run = thread.runs.find(({ id, userMessageId }) =>
    question.runId === null ? userMessageId === question.id : id === question.runId,
  );
  const answer = thread.messages
    .slice(start + 1)
    .findLast((message) => message.role === "assistant" && message.text.trim() !== "");
  const said = { text: answer?.text ?? null, streaming: answer?.streaming === true };
  if (!run || WORKING.has(run.status)) return { state: "working", ...said };
  if (run.status === "waiting") return { state: "waiting", ...said };
  return { state: run.status === "completed" ? "done" : "failed", ...said };
}
