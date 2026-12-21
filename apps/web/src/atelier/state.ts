import { useAtomValue } from "@effect/atom-react";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { useNowMinute } from "../hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "../state/entities";
import { environmentThreadDetails, environmentThreadShells } from "../state/threads";
import { selectNeedsYou } from "./needsYou.logic";
import { useTurnRecords } from "./turns/store";
import { selectTurnRows } from "./turns/turns.logic";

export interface ChildThreadQuestion {
  readonly thread: ScopedThreadRef;
  readonly title: string;
  readonly input: ThreadPendingUserInput;
}

const childThreadQuestionsFamily = Atom.family((key: string) => {
  let previous: ReadonlyArray<ChildThreadQuestion> = [];
  return Atom.make((get) => {
    const children = get(environmentThreadShells.childThreadInputsAtom(parseThreadKey(key)));
    const next = children.flatMap((child) => {
      // Secret and link cards are answered in the thread, never with typed text here.
      if (!child.hasPendingUserInput || child.source.pendingRuntimeRequest?.userOnly === true) {
        return [];
      }
      const thread = { environmentId: child.environmentId, threadId: child.id };
      return (get(environmentThreadDetails.pendingRequestsAtom(thread))?.userInputs ?? []).map(
        (input) => ({ thread, title: child.title, input }),
      );
    });
    if (
      next.length === previous.length &&
      next.every((entry, index) => {
        const old = previous[index]!;
        return (
          old.input === entry.input &&
          old.title === entry.title &&
          threadKey(old.thread) === threadKey(entry.thread)
        );
      })
    ) {
      return previous;
    }
    previous = next;
    return next;
  }).pipe(Atom.withLabel(`atelier-child-questions:${key}`));
});

/** Questions a parent's children raise to it, the counterpart of childThreadApprovalsAtom. */
export function useChildThreadQuestions(ref: ScopedThreadRef) {
  return useAtomValue(childThreadQuestionsFamily(threadKey(ref)));
}

/** Every thread that needs the user, re-read each minute so snoozes wake on time. */
export function useNeedsYouEntries() {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const nowMinute = useNowMinute();
  const turns = useTurnRecords((state) => state.records);
  return selectNeedsYou(threads, { now: `${nowMinute}:00.000Z`, delegatedUnderParent, turns });
}

/** Agents at work and agents with something new to look at. */
export function useTurnRows() {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const nowMinute = useNowMinute();
  const turns = useTurnRecords((state) => state.records);
  return selectTurnRows(threads, turns, { now: `${nowMinute}:00.000Z`, delegatedUnderParent });
}
