import { create } from "zustand";

import type { QueueCard } from "./model";

/** An edit the queue has not confirmed yet. */
export interface DraftEdit {
  readonly text: string;
  /** The agent's draft it started from. */
  readonly base: string | null;
  readonly failed: boolean;
}

/** False when the queue refused the edit, so trying again would not help. */
export type SaveDraft = (text: string | null, base: string | null) => Promise<boolean>;

const SAVE_MS = 600;
const RETRY_MS = 5_000;

/** By card id. Module scope, so an unsaved edit survives leaving Home and coming back. */
export const useDraftEdits = create<Record<string, DraftEdit>>(() => ({}));

const timers = new Map<string, number>();
const saving = new Set<string>();
const runs = new Map<string, () => void>();

function put(id: string, edit: DraftEdit | null) {
  useDraftEdits.setState((edits) => {
    const next = { ...edits };
    if (edit === null) delete next[id];
    else next[id] = edit;
    return next;
  }, true);
}

function cancel(id: string) {
  window.clearTimeout(timers.get(id));
  timers.delete(id);
}

function schedule(id: string, ms: number) {
  cancel(id);
  timers.set(
    id,
    window.setTimeout(() => {
      timers.delete(id);
      runs.get(id)?.();
    }, ms),
  );
}

/** Shows `text` at once and saves it when typing pauses. The agent's own words are no edit. */
export function editDraft(card: QueueCard, text: string, base: string | null, save: SaveDraft) {
  const { id } = card;
  put(id, { text, base, failed: false });
  // Emptied on the way to other words. Saving it would bring the agent's draft back meanwhile.
  if (text.trim() === "") {
    cancel(id);
    return;
  }
  const saved = text === card.draft ? null : text;
  runs.set(id, () => {
    // One save at a time, so an older one can never land last.
    if (saving.has(id)) return;
    const edit = useDraftEdits.getState()[id];
    if (edit === undefined) return;
    saving.add(id);
    void save(saved, base)
      .then((kept) => {
        if (useDraftEdits.getState()[id] !== edit) return;
        put(id, kept ? null : { ...edit, failed: true });
      })
      .catch(() => {
        if (useDraftEdits.getState()[id] !== edit) return;
        put(id, { ...edit, failed: true });
        schedule(id, RETRY_MS);
      })
      .finally(() => {
        saving.delete(id);
        // Typed more while this one was on its way.
        const now = useDraftEdits.getState()[id];
        if (now !== undefined && now.text !== edit.text && now.text.trim() !== "") {
          if (!timers.has(id)) schedule(id, 0);
        }
      });
  });
  schedule(id, SAVE_MS);
}

/** Saves what is still waiting right away, for a window that is about to close or reload. */
export function flushDraftEdits() {
  for (const id of Array.from(timers.keys())) {
    cancel(id);
    runs.get(id)?.();
  }
}

if (typeof window !== "undefined") window.addEventListener("pagehide", flushDraftEdits);

/** The draft as the user last left it: their unsaved edit, their saved one, or the agent's. */
export function draftText(card: QueueCard, edit: DraftEdit | undefined): string {
  return edit?.text ?? card.user_draft ?? card.draft ?? "";
}

/** The card with the draft the user would send, for a prompt or a copy. */
export function withDraftText(card: QueueCard): QueueCard {
  return { ...card, draft: draftText(card, useDraftEdits.getState()[card.id]) || null };
}
