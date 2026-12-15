// Snooze and Done for thread cards: T3's own thread snooze and settle, with the same Undo toasts
// the sidebar shows. `useThreadActions` is heavy, so a page mounts it once here and its cards
// read it from context; a card with no provider above it shows no snooze or done.

import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { createContext, use, type ReactNode } from "react";

import { toastManager } from "../../components/ui/toast";
import { useThreadActions } from "../../hooks/useThreadActions";

export interface ThreadTriage {
  readonly snooze: (ref: ScopedThreadRef, until: string) => void;
  readonly settle: (ref: ScopedThreadRef) => void;
}

const ThreadTriageContext = createContext<ThreadTriage | null>(null);

export function useThreadTriage(): ThreadTriage | null {
  return use(ThreadTriageContext);
}

export function ThreadTriageProvider({ children }: { children: ReactNode }) {
  const gt = useGT();
  const resolve = useMessages();
  const { snoozeThread, settleThread } = useThreadActions();
  const report = async (operation: Promise<AtomCommandResult<unknown, unknown>>, title: string) => {
    const result = await operation;
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), resolve) ??
        gt`Check the connection and try again.`,
    });
  };
  const value: ThreadTriage = {
    snooze: (ref, until) => void report(snoozeThread(ref, until), gt`Couldn't snooze the thread`),
    settle: (ref) => void report(settleThread(ref), gt`Couldn't mark the thread done`),
  };
  return <ThreadTriageContext value={value}>{children}</ThreadTriageContext>;
}
