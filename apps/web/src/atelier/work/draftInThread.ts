import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { useComposerDraftStore } from "../../composerDraftStore";

/** Leaves `text` in the thread's message box. Something half-written there is the user's, so it stays. */
export function draftInThread(thread: EnvironmentThreadShell, text: string) {
  const drafts = useComposerDraftStore.getState();
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  if (!drafts.getComposerDraft(ref)?.prompt.trim()) drafts.setPrompt(ref, text);
}
