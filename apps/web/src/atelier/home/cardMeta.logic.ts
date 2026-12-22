// What each decision card says before the user reads it: its Space, the crumb's state, the label on
// the ask's panel, the order of its choices and which one is filled. Kept apart from the markup
// so the mapping per card kind is tested on its own.

import type { ProviderApprovalOption, ProviderRequestKind } from "@t3tools/contracts";

import type { AttentionStatus } from "../needsYou.logic";
import type { QueueCard, QueueCardKind } from "../queue/model";
import type { Space } from "../spaces/model";

/** The Space a thread belongs to: its group's Space, else the Space it leads. */
export function spaceForThread(
  thread: { readonly id: string; readonly group?: { readonly id: string } | null | undefined },
  spaces: ReadonlyArray<Space>,
): Space | null {
  const groupId = thread.group?.id ?? null;
  return (
    (groupId === null ? undefined : spaces.find((space) => space.group_id === groupId)) ??
    spaces.find((space) => space.lead_thread_id === thread.id) ??
    null
  );
}

/** The Space a queue card names, if the Spaces list has it. */
export function spaceForCard(
  card: Pick<QueueCard, "space_id">,
  spaces: ReadonlyArray<Space>,
): Space | null {
  return card.space_id === null
    ? null
    : (spaces.find((space) => space.id === card.space_id) ?? null);
}

/** The state half of "Atlas › needs your ok" for a thread card. */
export type ThreadCrumbState = "needs-ok" | "asked" | "guest" | "failed" | "limited";

export function threadCrumbState(status: AttentionStatus): ThreadCrumbState {
  switch (status) {
    case "approval":
      return "needs-ok";
    case "input":
    case "asked":
      return "asked";
    case "request":
      return "guest";
    case "failed":
      return "failed";
    case "limited":
      return "limited";
  }
}

/** The label on an approval's panel: "Run command", "Edit files" and so on. */
export type ApprovalPanelKind =
  | "push-hooks"
  | "command"
  | "file-change"
  | "file-read"
  | "tool"
  | "permission";

export function approvalPanelKind(approval: {
  readonly requestKind: ProviderRequestKind;
  readonly pushHooks?: unknown;
}): ApprovalPanelKind {
  if (approval.pushHooks != null) return "push-hooks";
  switch (approval.requestKind) {
    case "command":
      return "command";
    case "file-change":
      return "file-change";
    case "file-read":
      return "file-read";
    case "mcp-elicitation":
      return "tool";
    case "permission":
      return "permission";
  }
}

const PILL_ORDER = ["accept", "acceptAlways", "acceptForSession", "decline"] as const;

/**
 * An approval's choices as one row: Approve first (the filled one), then the allow-always
 * choices, then Decline. Cancel, which stops the run, stays behind the "more" menu as it does
 * in the composer.
 */
export function approvalChoices<Option extends Pick<ProviderApprovalOption, "decision">>(
  options: ReadonlyArray<Option>,
): { readonly pills: ReadonlyArray<Option>; readonly more: ReadonlyArray<Option> } {
  const rank = (option: Option) => (PILL_ORDER as ReadonlyArray<string>).indexOf(option.decision);
  return {
    pills: options.filter((option) => rank(option) >= 0).toSorted((a, b) => rank(a) - rank(b)),
    more: options.filter((option) => rank(option) < 0),
  };
}

/** The state half of a queue card's crumb ("Decision", "Draft reply"). */
export type QueueCrumbKind = "draft" | "decision" | "action" | "meeting";

export function queueCrumbKind(kind: QueueCardKind): QueueCrumbKind {
  switch (kind) {
    case "unsent_draft":
      return "draft";
    case "ask":
      return "decision";
    case "action":
      return "action";
    case "meeting_followup":
      return "meeting";
  }
}

/** What a queue card's inset panel holds. */
export type QueuePanel =
  | { readonly type: "draft"; readonly context: string | null }
  | { readonly type: "body"; readonly label: "ask" | "todo" | "followup" | "context" }
  | { readonly type: "none" };

/** A card's draft: the agent's, or the user's edit of one the agent took back since. */
type Drafts = Pick<QueueCard, "draft"> & Partial<Pick<QueueCard, "user_draft">>;

export function hasDraft(card: Drafts): boolean {
  return !!(card.user_draft ?? card.draft)?.trim();
}

export function queuePanel(card: Pick<QueueCard, "kind" | "body"> & Drafts): QueuePanel {
  if (hasDraft(card)) {
    return { type: "draft", context: card.body };
  }
  if (card.body === null) return { type: "none" };
  switch (card.kind) {
    case "ask":
      return { type: "body", label: "ask" };
    case "action":
      return { type: "body", label: "todo" };
    case "meeting_followup":
      return { type: "body", label: "followup" };
    case "unsent_draft":
      return { type: "body", label: "context" };
  }
}

/**
 * The filled pill on a queue card: Copy draft for a draft, Send to thread when an agent can take
 * it, else Work on this.
 */
export type QueuePrimary = "copy" | "send-to-thread" | "work";

export function queuePrimary(input: {
  readonly card: Pick<QueueCard, "draft">;
  readonly canSendToThread: boolean;
}): QueuePrimary {
  if (hasDraft(input.card)) return "copy";
  return input.canSendToThread ? "send-to-thread" : "work";
}
