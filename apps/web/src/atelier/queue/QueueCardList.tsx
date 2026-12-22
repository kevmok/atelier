import { profile } from "../profile";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { CloudOffIcon } from "lucide-react";

import { toastManager } from "../../components/ui/toast";
import type { CardActionResult } from "../NeedsYouCard";
import { firstTip, useHandoffTip } from "../home/tips";
import { formatMeetingDate } from "../spaces/meetings/meetings.logic";
import { recordHandoff } from "../home/DayPlan";
import { queueApi, QueueRequestError, type QueueTransport } from "./api";
import { draftCopyLogEntry } from "./card.logic";
import type { QueueCard } from "./model";
import { QueueCardView, type QueueCardActions, type QueueCardEnv } from "./QueueCard";
import { applyCard, setHidden, type QueueConnection, type QueueStore } from "./store";

const isQueueRequestError = Schema.is(QueueRequestError);

export type SendToThread = (threadId: string, text: string) => Promise<CardActionResult>;

/** A card's writes: Done, Snooze and Dismiss hide it at once and offer Undo (reopen). */
export function useQueueCardActions(
  store: QueueStore,
  transport: QueueTransport,
  sendToThread: SendToThread,
): QueueCardActions {
  const gt = useGT();
  const handoffTip = useHandoffTip();
  const describe = (cause: unknown) =>
    isQueueRequestError(cause) && !cause.reachable
      ? gt`The queue server isn't reachable.`
      : cause instanceof Error
        ? cause.message
        : String(cause);

  const undo = async (card: QueueCard) => {
    try {
      applyCard(store, await transport.reopen(card.id));
    } catch (cause) {
      toastManager.add({ type: "error", title: gt`Couldn't undo`, description: describe(cause) });
    }
  };

  const remove = async (
    card: QueueCard,
    title: string,
    write: () => Promise<QueueCard>,
    tip?: "dismiss" | "snooze",
  ) => {
    setHidden(store, card.id, true);
    let next: QueueCard;
    try {
      next = await write();
    } catch (cause) {
      setHidden(store, card.id, false);
      toastManager.add({
        type: "error",
        title: gt`Couldn't update the card`,
        description: describe(cause),
      });
      return;
    }
    applyCard(store, next);
    setHidden(store, card.id, false);
    const explain = tip && firstTip(tip, transport !== queueApi);
    const toastId = toastManager.add({
      type: "success",
      title,
      description:
        explain && tip === "snooze" && next.snoozed_until
          ? gt`Back on Home at ${{ when: formatMeetingDate(next.snoozed_until, Date.now()) }}.`
          : explain && tip === "dismiss" && profile.workflows.length > 0 && !profile.demo
            ? gt`Your reason helps filter similar suggestions next time.`
            : card.title,
      timeout: 8000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          void undo(card);
        },
      },
    });
  };

  const due = async (card: QueueCard, deadline: string | null, undone = false) => {
    let next: QueueCard;
    try {
      next = await transport.due(card.id, deadline);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't save the due date`,
        description: describe(cause),
      });
      return;
    }
    applyCard(store, next);
    if (undone) return;
    const toastId = toastManager.add({
      type: "success",
      title: deadline === null ? gt`Due date removed` : gt`Due date saved`,
      description: card.title,
      timeout: 8000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          void due(card, card.deadline, true);
        },
      },
    });
  };

  // Learning-log writes help ranking but never block the user, so their failures stay quiet.
  const log = (card: QueueCard, entry: Parameters<QueueTransport["logReply"]>[1]) => {
    void transport.logReply(card.id, entry).catch(() => undefined);
  };

  return {
    done: (card) => void remove(card, gt`Marked done`, () => transport.resolve(card.id)),
    snooze: (card, until) =>
      void remove(card, gt`Snoozed`, () => transport.snooze(card.id, until), "snooze"),
    dismiss: (card, reason, note) =>
      void remove(card, gt`Dismissed`, () => transport.dismiss(card.id, reason, note), "dismiss"),
    due: (card, deadline) => void due(card, deadline),
    draftCopied: (card, text) => log(card, draftCopyLogEntry(card, text)),
    instruct: async (card, threadId, text) => {
      const sentAt = Date.now();
      const result = await sendToThread(threadId, text);
      if (result.ok && transport === queueApi) {
        recordHandoff(card.id, threadId, sentAt);
        handoffTip(false);
      }
      if (result.ok) log(card, { action: "instructed", text, meta: { thread_id: threadId } });
      return result;
    },
  };
}

/** The queue's state in a section header: quiet while it works, one muted line when it doesn't. */
export function QueueStatusNote({ connection }: { connection: QueueConnection }) {
  if (connection !== "offline") return null;
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <CloudOffIcon aria-hidden className="size-3" />
      <T>Queue offline. Retrying.</T>
    </span>
  );
}

/** Decision cards from the queue, after the thread cards, in server rank order. */
export function QueueCardList({
  cards,
  env,
  actions,
  heading,
}: {
  cards: ReadonlyArray<QueueCard>;
  env: QueueCardEnv;
  actions: QueueCardActions;
  /** Replaces "Decisions" where the page already says it (a Space's overview). */
  heading?: string;
}) {
  const gt = useGT();
  if (cards.length === 0) return null;
  return (
    <section aria-label={heading ?? gt`Decisions`} className="flex flex-col gap-4">
      <div className="flex items-baseline gap-2 pt-2">
        <h3 className="text-sm font-medium text-muted-foreground">{heading ?? <T>Decisions</T>}</h3>
        <span className="text-sm text-muted-foreground tabular-nums">{cards.length}</span>
      </div>
      {cards.map((card) => (
        <QueueCardView key={card.id} card={card} env={env} actions={actions} />
      ))}
    </section>
  );
}
