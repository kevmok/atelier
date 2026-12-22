import { profile } from "../profile";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { CloudOffIcon } from "lucide-react";

import { toastManager } from "../../components/ui/toast";
import { randomUUID } from "../../lib/utils";
import type { CardActionResult } from "../NeedsYouCard";
import { firstTip, useHandoffTip } from "../home/tips";
import { formatMeetingDate } from "../spaces/meetings/meetings.logic";
import { recordHandoff } from "../home/DayPlan";
import { queueApi, QueueRequestError, type QueueTransport } from "./api";
import { track } from "../usage";
import { draftCopyLogEntry } from "./card.logic";
import { editDraft, withDraftText } from "./draftEdits";
import type { CardChangeInput, QueueCard } from "./model";
import {
  QueueCardView,
  type QueueCardActions,
  type QueueCardEnv,
  type SlackTarget,
} from "./QueueCard";
import type { SlackApp } from "./slack";
import { applyCard, setHidden, type QueueConnection, type QueueStore } from "./store";

const isQueueRequestError = Schema.is(QueueRequestError);

/** Time to change your mind after Send. */
export const SEND_DELAY_MS = 6_000;

export type SendToThread = (threadId: string, text: string) => Promise<CardActionResult>;

/** A card's writes: Done, Snooze and Dismiss hide it at once and offer Undo (reopen). */
export function useQueueCardActions(
  store: QueueStore,
  transport: QueueTransport,
  sendToThread: SendToThread,
  slack: SlackApp | null = null,
): QueueCardActions {
  const gt = useGT();
  const handoffTip = useHandoffTip();
  const describe = (cause: unknown) =>
    isQueueRequestError(cause) && !cause.reachable
      ? gt`The queue server isn't reachable.`
      : cause instanceof Error
        ? cause.message
        : String(cause);

  // Sample cards share these actions, and what someone does with them says nothing.
  const seen = (name: string, card: QueueCard, detail?: string) => {
    if (transport === queueApi) track(name, { card: card.id, ...(detail ? { detail } : {}) });
  };

  const undo = async (card: QueueCard) => {
    seen("card.undo", card);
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

  // The card leaves the place it was in, but stays open: Home shows it again somewhere else.
  const change = async (
    card: QueueCard,
    title: string,
    changes: ReadonlyArray<CardChangeInput["what"]>,
    description: string = card.title,
  ) => {
    setHidden(store, card.id, true);
    const settle = () => setHidden(store, card.id, false);
    let made: Awaited<ReturnType<QueueTransport["change"]>>;
    try {
      made = await transport.change(changes.map((what) => ({ card: card.id, what })));
    } catch (cause) {
      settle();
      toastManager.add({
        type: "error",
        title: gt`Couldn't update the card`,
        description: describe(cause),
      });
      return;
    }
    for (const next of made.cards) applyCard(store, next);
    settle();
    const undoAll = async () => {
      seen("card.undo", card);
      try {
        // Last first, so each one finds the card as it left it.
        for (const { id } of made.changes.toReversed())
          applyCard(store, await transport.undoChange(id));
      } catch (cause) {
        toastManager.add({ type: "error", title: gt`Couldn't undo`, description: describe(cause) });
      }
    };
    const toastId = toastManager.add({
      type: "success",
      title,
      description,
      timeout: 8000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          void undoAll();
        },
      },
    });
  };

  const edit = (card: QueueCard, text: string, base: string | null) =>
    editDraft(card, text, base, async (saved, from) => {
      try {
        applyCard(store, await transport.saveDraft(card.id, saved, from));
        return true;
      } catch (cause) {
        // Refused: the card is gone, or the queue is older than this feature.
        if (isQueueRequestError(cause) && cause.status !== null && cause.status < 500) return false;
        throw cause;
      }
    });

  const reopen = async (card: QueueCard) => {
    seen("card.reopen", card);
    try {
      applyCard(store, await transport.reopen(card.id));
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't reopen the card`,
        description: describe(cause),
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`Back on your list`,
      description: gt`It stays open until something new shows it's done.`,
    });
  };

  // Learning-log writes help ranking but never block the user, so their failures stay quiet.
  const log = (card: QueueCard, entry: Parameters<QueueTransport["logReply"]>[1]) => {
    void transport.logReply(card.id, entry).catch(() => undefined);
  };

  // The card is off the list while it waits and sends. Only a confirmed message closes it: a window
  // that closes before then has sent nothing, and the card is still open.
  const sendDraft = (card: QueueCard, text: string, to: SlackTarget) => {
    if (slack === null) return;
    const key = randomUUID();
    seen("draft.send", card, to.spot);
    setHidden(store, card.id, true);
    const timer = window.setTimeout(() => {
      toastManager.close(toastId);
      void post();
    }, SEND_DELAY_MS);
    const toastId = toastManager.add({
      type: "info",
      title: to.name ? gt`Sending to ${{ name: to.name }}` : gt`Sending in Slack`,
      description: text,
      timeout: 0,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          window.clearTimeout(timer);
          toastManager.close(toastId);
          seen("draft.unsend", card);
          setHidden(store, card.id, false);
        },
      },
    });
    const post = async () => {
      const sent = await slack.send({ url: to.url, text, spot: to.spot, key });
      if (!sent.ok) {
        seen("draft.failed", card);
        setHidden(store, card.id, false);
        toastManager.add({
          type: "error",
          title: sent.unsure ? gt`Check Slack before you send it again` : gt`Not sent`,
          description: sent.error ?? gt`The Slack helper did not answer.`,
          timeout: 0,
        });
        return;
      }
      const { permalink } = sent;
      const { action } = draftCopyLogEntry(card, text);
      log(card, {
        action,
        text,
        meta: { via: "slack", spot: to.spot, ...(permalink ? { permalink } : {}) },
      });
      toastManager.add({
        type: "success",
        title: to.name ? gt`Sent to ${{ name: to.name }}` : gt`Sent in Slack`,
        description: card.title,
        timeout: 8000,
        ...(permalink
          ? { actionProps: { children: gt`Open`, onClick: () => void slack.open(permalink) } }
          : {}),
      });
      try {
        applyCard(store, await transport.resolve(card.id));
      } catch (cause) {
        toastManager.add({
          type: "error",
          title: gt`It was sent, but the card is still open`,
          description: describe(cause),
        });
      }
      setHidden(store, card.id, false);
    };
  };

  return {
    sendDraft,
    done: (card) => {
      seen("card.done", card);
      void remove(card, gt`Marked done`, () => transport.resolve(card.id));
    },
    snooze: (card, until) => {
      seen("card.snooze", card);
      void remove(card, gt`Snoozed`, () => transport.snooze(card.id, until), "snooze");
    },
    dismiss: (card, reason, note) => {
      seen("card.dismiss", card, reason);
      void remove(card, gt`Dismissed`, () => transport.dismiss(card.id, reason, note), "dismiss");
    },
    due: (card, deadline) => {
      seen("card.due", card, deadline === null ? "removed" : "set");
      void due(card, deadline);
    },
    hold: (card) => {
      seen("card.hold", card);
      void change(card, gt`On hold`, ["hold"], gt`It waits in Waiting until you bring it back.`);
    },
    resume: (card) => {
      seen("card.resume", card);
      void change(card, gt`Back in your day`, ["resume"]);
    },
    answerPromise: (card, answer) => {
      seen("promise.answer", card, answer);
      if (answer === "yes") void change(card, gt`Added to your day`, ["agree"]);
      else if (answer === "hold")
        void change(
          card,
          gt`Noted, and on hold`,
          ["agree", "hold"],
          gt`It waits in Waiting until you bring it back.`,
        );
      else void change(card, gt`Taken off`, ["drop"]);
    },
    reopen: (card) => void reopen(card),
    editDraft: edit,
    resetDraft: (card) => {
      const mine = withDraftText(card).draft ?? "";
      const base = card.user_draft === null ? card.draft : card.user_draft_base;
      seen("draft.reset", card);
      edit(card, card.draft ?? "", card.draft);
      const toastId = toastManager.add({
        type: "success",
        title: gt`Your edit is gone`,
        description: card.title,
        timeout: 8000,
        actionProps: {
          children: gt`Undo`,
          onClick: () => {
            toastManager.close(toastId);
            edit(card, mine, base);
          },
        },
      });
    },
    draftCopied: (card, text) => {
      seen("draft.copy", card);
      log(card, draftCopyLogEntry(card, text));
    },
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
