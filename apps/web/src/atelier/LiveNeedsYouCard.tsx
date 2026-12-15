import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { newMessageId } from "~/lib/utils";
import { readThreadShell } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  threadEnvironment,
} from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import type { CardRequests } from "./cardRequests.logic";
import { useThreadTriage } from "./home/threadTriage";
import type { NeedsYouEntry } from "./needsYou.logic";
import { NeedsYouCard, type CardActionResult, type CardActions } from "./NeedsYouCard";
import { useChildThreadQuestions } from "./state";

function useOpenThread(entry: NeedsYouEntry) {
  const navigate = useNavigate();
  return () => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(entry.ref) });
  };
}

function useSettleCommand() {
  const resolve = useMessages();
  return (result: AtomCommandResult<unknown, unknown>, fallback: string): CardActionResult => {
    if (result._tag === "Success") return { ok: true };
    if (isAtomCommandInterrupted(result)) return { ok: false, error: null };
    return {
      ok: false,
      error: thrownErrorMessage(squashAtomCommandFailure(result), resolve) ?? fallback,
    };
  };
}

/**
 * Sends a user message to a thread, queued behind its active run like the composer's queue.
 * It never declines pending approvals. Home's Reply field and queue cards both use it.
 */
export function useThreadMessageSender() {
  const gt = useGT();
  const settle = useSettleCommand();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return async (
    ref: ScopedThreadRef,
    shell: Pick<EnvironmentThreadShell, "runtimeMode" | "interactionMode">,
    text: string,
  ): Promise<CardActionResult> =>
    settle(
      await startTurn({
        environmentId: ref.environmentId,
        input: {
          threadId: ref.threadId,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          runtimeMode: shell.runtimeMode,
          interactionMode: shell.interactionMode,
          dispatchMode: "queue",
          createdAt: new Date().toISOString(),
        },
      }),
      gt`Failed to send the message.`,
    );
}

/** The commands a card runs, the same ones ChatView and ChildThreadApprovals use. */
function useLiveCardActions(entry: NeedsYouEntry): CardActions {
  const gt = useGT();
  const openThread = useOpenThread(entry);
  const canOperate = useEnvironmentScope(entry.ref.environmentId, AuthOrchestrationOperateScope);
  const respondToApproval = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const settle = useSettleCommand();
  const sendThreadMessage = useThreadMessageSender();
  const triage = useThreadTriage();

  return {
    canOperate,
    openThread,
    ...(triage === null
      ? {}
      : {
          snooze: (until: string) => triage.snooze(entry.ref, until),
          settle: () => triage.settle(entry.ref),
        }),
    respondToApproval: async (approval, decision) =>
      settle(
        await respondToApproval({
          environmentId: approval.target.environmentId,
          input: {
            threadId: approval.target.threadId,
            requestId: approval.approval.requestId,
            decision,
          },
        }),
        gt`Failed to submit approval decision.`,
      ),
    respondToUserInput: async (question, answers) =>
      settle(
        await respondToUserInput({
          environmentId: question.target.environmentId,
          input: {
            threadId: question.target.threadId,
            requestId: question.input.requestId,
            answers,
          },
        }),
        gt`Failed to submit user input.`,
      ),
    sendMessage: (text) =>
      sendThreadMessage(entry.ref, readThreadShell(entry.ref) ?? entry.thread, text),
  };
}

/** A card with its thread's detail stream open, for threads with a request to answer. */
export function LiveNeedsYouCard({
  entry,
  projectName,
  anchorId,
}: {
  entry: NeedsYouEntry;
  projectName: string | null;
  anchorId?: string | undefined;
}) {
  const own = useAtomValue(environmentThreadDetails.pendingRequestsAtom(entry.ref));
  const childApprovals = useAtomValue(childThreadApprovalsAtom(entry.ref));
  const childQuestions = useChildThreadQuestions(entry.ref);
  const actions = useLiveCardActions(entry);
  const ownPending = entry.thread.hasPendingApprovals || entry.thread.hasPendingUserInput;
  const requests: CardRequests | null =
    ownPending && own === null
      ? null
      : {
          approvals: [
            ...(own?.approvals ?? [])
              .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt))
              .map((approval) => ({ target: entry.ref, from: null, approval })),
            ...childApprovals.map((child) => ({
              target: child.thread,
              from: child.title,
              approval: child.approval,
            })),
          ],
          questions: [
            ...(own?.userInputs ?? [])
              .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt))
              .map((input) => ({ target: entry.ref, from: null, input })),
            ...childQuestions.map((child) => ({
              target: child.thread,
              from: child.title,
              input: child.input,
            })),
          ],
        };
  return (
    <NeedsYouCard
      entry={entry}
      projectName={projectName}
      live
      requests={requests}
      actions={actions}
      anchorId={anchorId}
    />
  );
}

/** A card from the shell alone: past the live-card limit, or nothing to answer in place. */
export function ShellNeedsYouCard({
  entry,
  projectName,
  anchorId,
}: {
  entry: NeedsYouEntry;
  projectName: string | null;
  anchorId?: string | undefined;
}) {
  const actions = useLiveCardActions(entry);
  return (
    <NeedsYouCard
      entry={entry}
      projectName={projectName}
      live={false}
      requests={null}
      actions={actions}
      anchorId={anchorId}
    />
  );
}
