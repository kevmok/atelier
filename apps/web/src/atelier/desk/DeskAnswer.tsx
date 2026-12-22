// Desk's answer on Home, above the box it was asked in: what it said, and each card it changed for
// the user with Undo. The thread keeps the whole conversation.

import * as Option from "effect/Option";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { create } from "zustand";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { useEnvironmentThread } from "~/state/threads";
import { queueApi } from "../queue/api";
import { onLiveCardChanges, useLiveQueueStore } from "../queue/liveQueue";
import type { CardChange } from "../queue/model";
import { DeadlinePart } from "../queue/QueueCard";
import { applyCard } from "../queue/store";
import { track } from "../usage";
import { readReply, type DeskAsk, type DeskReply } from "./answer.logic";

/** The last thing asked on Home. Module scope, so the answer is still there after a visit elsewhere. */
export const useDeskAsk = create<{
  readonly asked: (DeskAsk & { readonly ref: ScopedThreadRef }) | null;
}>(() => ({ asked: null }));

function ChangeLabel({ change }: { change: CardChange }) {
  switch (change.what) {
    case "hold":
      return <T>Put on hold</T>;
    case "resume":
      return <T>Brought back</T>;
    case "agree":
      return <T>Added to your day</T>;
    case "done":
      return <T>Marked done</T>;
    case "drop":
      return <T>Taken off</T>;
    case "reopen":
      return <T>Opened again</T>;
    case "date":
      return change.deadline === null ? (
        <T>Date removed</T>
      ) : (
        <DeadlinePart deadline={change.deadline} />
      );
    case "edit":
      return <T>Changed</T>;
  }
}

export function DeskAnswer({
  ask,
  reply,
  changes,
  onUndo,
  onOpen,
  onClose,
}: {
  ask: string;
  reply: DeskReply;
  changes: readonly CardChange[];
  onUndo: (change: CardChange) => void;
  onOpen: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  return (
    <section
      aria-label={gt`Desk's answer`}
      className="flex max-h-[45vh] min-w-0 flex-col rounded-2xl border border-border bg-card shadow-lg/10 dark:shadow-lg/40"
    >
      <header className="flex items-center gap-2 border-b border-border py-1.5 ps-4 pe-1.5">
        <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{ask}</p>
        <Button size="sm" variant="ghost-muted" onClick={onOpen}>
          <T>Open chat</T>
        </Button>
        <Button size="icon-sm" variant="ghost-muted" aria-label={gt`Close`} onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3">
        {reply.text !== null ? (
          <ChatMarkdown text={reply.text} cwd={undefined} isStreaming={reply.streaming} />
        ) : null}
        {changes.length ? (
          <ul aria-label={gt`Changed for you`} className="flex min-w-0 flex-col gap-1">
            {changes.map((change) => (
              <li
                key={change.id}
                className="flex min-w-0 list-none items-center gap-3 rounded-lg bg-inset px-3 py-1.5 text-sm"
              >
                <span
                  className={
                    change.undone
                      ? "min-w-0 flex-1 truncate text-muted-foreground line-through"
                      : "min-w-0 flex-1 truncate text-foreground"
                  }
                >
                  {change.title}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {change.undone ? <T>Undone</T> : <ChangeLabel change={change} />}
                </span>
                {change.undone ? null : (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={gt`Undo: ${{ title: change.title }}`}
                    onClick={() => onUndo(change)}
                  >
                    <T>Undo</T>
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {reply.state === "working" ? (
            <span className="inline-flex items-center gap-2">
              <Spinner size="xs" aria-hidden />
              <T>Desk is working on it…</T>
            </span>
          ) : reply.state === "waiting" ? (
            <T>Desk is waiting. Open the chat to see for what.</T>
          ) : reply.state === "failed" ? (
            <T>Desk stopped before it finished. Open the chat to see why.</T>
          ) : null}
        </p>
      </div>
    </section>
  );
}

/** Reads the answer from Desk's thread and the changes from the queue. */
export function LiveDeskAnswer({ onOpen }: { onOpen: (ref: ScopedThreadRef) => void }) {
  const asked = useDeskAsk((state) => state.asked);
  return asked === null ? null : (
    <Answered key={asked.at} asked={asked} onOpen={() => onOpen(asked.ref)} />
  );
}

function Answered({
  asked,
  onOpen,
}: {
  asked: NonNullable<ReturnType<typeof useDeskAsk.getState>["asked"]>;
  onOpen: () => void;
}) {
  const gt = useGT();
  const store = useLiveQueueStore();
  const state = useEnvironmentThread(asked.ref.environmentId, asked.ref.threadId);
  const reply = readReply(Option.getOrNull(state.data), asked);
  const [changes, setChanges] = useState<readonly CardChange[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the queue's change list now, and again each time the queue says it changed
  useEffect(() => {
    let current = true;
    const load = () =>
      queueApi
        .changes(new Date(asked.at - 5_000).toISOString())
        .then((list) => {
          // The user's own clicks have their own Undo.
          if (current) setChanges(list.filter(({ said }) => said !== null).toReversed());
        })
        // Offline: the answer still shows, and the next event tries again.
        .catch(() => undefined);
    void load();
    const stop = onLiveCardChanges(() => void load());
    return () => {
      current = false;
      stop();
    };
  }, [asked.at]);
  return (
    <DeskAnswer
      ask={asked.text}
      reply={reply}
      changes={changes}
      onOpen={onOpen}
      onClose={() => useDeskAsk.setState({ asked: null })}
      onUndo={(change) => {
        track("desk.undo", { card: change.cardId, detail: change.what });
        queueApi.undoChange(change.id).then(
          (card) => applyCard(store, card),
          (cause: unknown) =>
            toastManager.add({
              type: "error",
              title: gt`Couldn't undo`,
              description: cause instanceof Error ? cause.message : String(cause),
            }),
        );
      }}
    />
  );
}
