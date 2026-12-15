import type { QueueCard, ReplyLogEntry } from "./model";

/**
 * Action kinds an agent in the card's thread can carry out from a written instruction. Deciding,
 * approving, attending and scheduling stay with the user, who also sends drafts.
 */
const AGENT_ACTION_KINDS = new Set([
  "prepare",
  "write",
  "review",
  "update",
  "follow_up",
  "reply",
  "send",
]);

export type AgentVerb = "prepare" | "write" | "review" | "update" | "draft";

/** What the agent is asked to do, or null when the card is not something to hand to its thread. */
export function agentVerb(card: QueueCard): AgentVerb | null {
  if (card.thread_id === null || card.kind === "unsent_draft") return null;
  const kind = card.action_kind;
  if (kind === null || !AGENT_ACTION_KINDS.has(kind)) return null;
  if (kind === "follow_up" || kind === "reply" || kind === "send") return "draft";
  return kind as AgentVerb;
}

/** The learning-log entry for a copied draft: `sent` as written, `edited` with the user's text. */
export function draftCopyLogEntry(card: QueueCard, text: string): ReplyLogEntry {
  const edited = text.trim() !== (card.draft ?? "").trim();
  return { action: edited ? "edited" : "sent", text, meta: { via: "copy" } };
}
