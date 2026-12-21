// Reads the last message of each run as it ends. A thread's messages live in its detail stream, so
// the reader opens one briefly, keeps the answer and closes it. Two at a time keeps a cold start
// from opening every thread at once.

import * as Option from "effect/Option";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { useEffect, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { useEnvironmentThread } from "../../state/threads";
import { useFixtureRoute } from "../useFixtureRoute";
import { readClosingAsk } from "./closingAsk.logic";
import { recordTurn, useTurnRecords } from "./store";
import { unreadTurns, type TurnRecord } from "./turns.logic";

const READ_AT_ONCE = 2;
const GIVE_UP_MS = 20_000;

/** Null while the stream has not caught up with the run. */
export function readTurn(
  thread: Pick<OrchestrationV2ThreadProjection, "messages" | "runs">,
  runId: string,
  at: string,
): TurnRecord | null {
  if (!thread.runs.some((run) => run.id === runId && run.status === "completed")) return null;
  const end = thread.messages.findLastIndex(
    (message) => message.role === "assistant" && message.runId === runId,
  );
  const message = thread.messages[end];
  if (message?.streaming) return null;
  const prompt = thread.messages
    .slice(0, end === -1 ? undefined : end)
    .findLast((entry) => entry.role === "user");
  return {
    runId,
    at,
    ask: message ? readClosingAsk(message.text) : null,
    routine: prompt?.scheduledTaskId !== undefined,
  };
}

function ReadTurn({
  turn,
  onGiveUp,
}: {
  turn: ReturnType<typeof unreadTurns>[number];
  onGiveUp: (id: string) => void;
}) {
  const state = useEnvironmentThread(turn.ref.environmentId, turn.ref.threadId);
  const thread = Option.getOrNull(state.data);
  const record = thread === null ? null : readTurn(thread, turn.runId, turn.at);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the stream's answer to the store, which unmounts this reader
  useEffect(() => {
    if (record !== null) recordTurn(turn.key, record);
  });
  const id = `${turn.key}:${turn.runId}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a stream that never answers must not hold a slot
  useEffect(() => {
    const timer = window.setTimeout(() => onGiveUp(id), GIVE_UP_MS);
    return () => window.clearTimeout(timer);
  }, [id, onGiveUp]);
  return null;
}

function LiveTurnReader() {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const now = `${useNowMinute()}:00.000Z`;
  const records = useTurnRecords((state) => state.records);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [giveUp] = useState(
    () => (id: string) => setSkipped((existing) => new Set([...existing, id])),
  );
  return unreadTurns(threads, records, { now, delegatedUnderParent })
    .filter((turn) => !skipped.has(`${turn.key}:${turn.runId}`))
    .slice(0, READ_AT_ONCE)
    .map((turn) => <ReadTurn key={`${turn.key}:${turn.runId}`} turn={turn} onGiveUp={giveUp} />);
}

/** Mounted once at the app's root. Sample mode has no live threads to read. */
export function TurnReader() {
  return useFixtureRoute() ? null : <LiveTurnReader />;
}
