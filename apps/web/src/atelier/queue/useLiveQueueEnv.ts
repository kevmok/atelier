import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { toastManager } from "../../components/ui/toast";
import { useOpenInPreferredEditor } from "../../editorPreferences";
import { useQuietThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerConfigAtom } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useThreadMessageSender } from "../LiveNeedsYouCard";
import { track } from "../usage";
import type { QueueCardEnv } from "./QueueCard";
import type { SendToThread } from "./QueueCardList";
import { slackApp } from "./slackApp";

/** Links, threads and sends for queue cards in the running app. */
export function useLiveQueueEnv(): { env: QueueCardEnv; sendToThread: SendToThread } {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate();
  const threads = useQuietThreadShells();
  const sendThreadMessage = useThreadMessageSender();
  const openInBrowser = useOpenInSystemBrowser(null);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const availableEditors = useAtomValue(primaryServerConfigAtom)?.availableEditors ?? [];
  const openInEditor = useOpenInPreferredEditor(primaryEnvironmentId, availableEditors);

  const byId = new Map(
    threads
      .filter((thread) => thread.archivedAt === null && thread.deletedAt === null)
      .map((thread) => [thread.id as string, thread]),
  );
  const refOf = (threadId: string) => {
    const thread = byId.get(threadId);
    return thread ? { environmentId: thread.environmentId, threadId: thread.id } : null;
  };

  const openThread = (threadId: string) => {
    const ref = refOf(threadId);
    if (ref === null) return;
    track("thread.open");
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };

  const fail = (title: string, cause: unknown) =>
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(cause, resolve) ?? gt`An error occurred.`,
    });

  return {
    env: {
      slack: slackApp,
      lookupThread: (threadId) => {
        const thread = byId.get(threadId);
        return thread ? { title: thread.title } : null;
      },
      openThread,
      openLink: (link) => {
        track("link.open", { detail: link.type });
        switch (link.open.via) {
          case "external": {
            const { url } = link.open;
            const inApp = link.type === "slack" ? slackApp?.open(url) : undefined;
            void Promise.resolve(inApp ?? false)
              .then((opened) => (opened ? undefined : openInBrowser(url)))
              .catch((cause: unknown) => fail(gt`Unable to open the link`, cause));
            return;
          }
          case "thread":
            openThread(link.open.threadId);
            return;
          case "editor": {
            const path = link.open.path;
            void openInEditor(path, { exactPath: true }).then((result) => {
              if (result._tag !== "Success") {
                fail(gt`Unable to open the file`, squashAtomCommandFailure(result));
              }
            });
            return;
          }
          case "none":
            return;
        }
      },
    },
    sendToThread: async (threadId, text) => {
      const thread = byId.get(threadId);
      const ref = refOf(threadId);
      if (!thread || ref === null) {
        return { ok: false, error: gt`That thread isn't in this app anymore.` };
      }
      if (!readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)) {
        return { ok: false, error: gt`This connection can't send messages to that thread.` };
      }
      return sendThreadMessage(ref, thread, text);
    },
  };
}
