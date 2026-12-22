// Shapes the queue server returns (services/queue/src/store.ts `Card`). Cards come over the
// network from another process, so they are checked field by field instead of trusted.

const QUEUE_CARD_KINDS = ["unsent_draft", "ask", "action", "meeting_followup"] as const;
export type QueueCardKind = (typeof QUEUE_CARD_KINDS)[number];

const QUEUE_CARD_STATUSES = ["open", "resolved", "snoozed", "dismissed"] as const;
export type QueueCardStatus = (typeof QUEUE_CARD_STATUSES)[number];

const QUEUE_URGENCIES = ["low", "normal", "high", "urgent"] as const;
export type QueueUrgency = (typeof QUEUE_URGENCIES)[number];

export const DISMISS_REASONS = [
  "already_handled",
  "stale",
  "not_relevant",
  "wrong_context",
] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number];

export type ReplyLogAction = "sent" | "chose" | "edited" | "instructed" | "answered";

export interface QueueCard {
  readonly id: string;
  readonly kind: QueueCardKind;
  readonly action_kind: string | null;
  readonly title: string;
  readonly body: string | null;
  readonly draft: string | null;
  /** The Slack message or conversation the draft is written for. */
  readonly send_to: string | null;
  readonly source_links: ReadonlyArray<string>;
  readonly thread_id: string | null;
  readonly space_id: string | null;
  readonly score: number;
  readonly urgency: QueueUrgency;
  readonly deadline: string | null;
  readonly from_person: string | null;
  readonly asked_twice: boolean;
  readonly status: QueueCardStatus;
  readonly snoozed_until: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  /** Why an agent closed it. The user's own Done leaves none. */
  readonly resolution_note: string | null;
  readonly resolved_at: string | null;
  /** When the user reopened a card an agent had closed. */
  readonly reopened_at: string | null;
  /** The user's edit of `draft`, and the draft it started from. */
  readonly user_draft: string | null;
  readonly user_draft_base: string | null;
  /** When the user put it on hold. It stays open in Waiting until they bring it back. */
  readonly held_at: string | null;
  /** `asked`: an agent thinks the user promised this and waits for their yes. */
  readonly confirm: "asked" | "agreed" | null;
}

export type CardChangeKind =
  | "hold"
  | "resume"
  | "agree"
  | "done"
  | "drop"
  | "reopen"
  | "date"
  | "edit";

/** One change the user asked for, as the queue applies it. */
export interface CardChangeInput {
  readonly card: string;
  readonly what: CardChangeKind;
  readonly note?: string;
}

/** A change the queue made for the user, which it can undo. */
export interface CardChange {
  readonly id: number;
  readonly cardId: string;
  readonly title: string;
  readonly what: CardChangeKind;
  /** The user's words to Desk. Null = they clicked it on Home. */
  readonly said: string | null;
  /** The date it set, for `date`. */
  readonly deadline: string | null;
  readonly undone: boolean;
}

export interface ReplyLogEntry {
  readonly action: ReplyLogAction;
  readonly text?: string;
  readonly choice?: string;
  readonly meta?: Readonly<Record<string, string>>;
}

function oneOf<T extends string>(values: ReadonlyArray<T>, value: unknown): value is T {
  return typeof value === "string" && (values as ReadonlyArray<string>).includes(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** A card from the wire, or null when it lacks what Home needs to show and act on it. */
export function parseQueueCard(raw: unknown): QueueCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length === 0) return null;
  if (typeof r.title !== "string") return null;
  if (!oneOf(QUEUE_CARD_KINDS, r.kind) || !oneOf(QUEUE_CARD_STATUSES, r.status)) return null;
  if (typeof r.created_at !== "string" || typeof r.updated_at !== "string") return null;
  return {
    id: r.id,
    kind: r.kind,
    action_kind: stringOrNull(r.action_kind),
    title: r.title,
    body: stringOrNull(r.body),
    draft: stringOrNull(r.draft),
    source_links: Array.isArray(r.source_links)
      ? r.source_links.filter((link): link is string => typeof link === "string")
      : [],
    thread_id: stringOrNull(r.thread_id),
    space_id: stringOrNull(r.space_id),
    score: typeof r.score === "number" && Number.isFinite(r.score) ? r.score : 0,
    urgency: oneOf(QUEUE_URGENCIES, r.urgency) ? r.urgency : "normal",
    deadline: stringOrNull(r.deadline),
    from_person: stringOrNull(r.from_person),
    asked_twice: r.asked_twice === true,
    status: r.status,
    snoozed_until: stringOrNull(r.snoozed_until),
    created_at: r.created_at,
    updated_at: r.updated_at,
    resolution_note: stringOrNull(r.resolution_note),
    resolved_at: stringOrNull(r.resolved_at),
    reopened_at: stringOrNull(r.reopened_at),
    send_to: stringOrNull(r.send_to),
    user_draft: stringOrNull(r.user_draft),
    user_draft_base: stringOrNull(r.user_draft_base),
    held_at: stringOrNull(r.held_at),
    confirm: r.confirm === "asked" || r.confirm === "agreed" ? r.confirm : null,
  };
}

const CARD_CHANGE_KINDS = [
  "hold",
  "resume",
  "agree",
  "done",
  "drop",
  "reopen",
  "date",
  "edit",
] as const satisfies ReadonlyArray<CardChangeKind>;

export function parseCardChanges(raw: unknown): ReadonlyArray<CardChange> {
  const list = (raw as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry: unknown): CardChange[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const r = entry as Record<string, unknown>;
    if (typeof r.id !== "number" || typeof r.card_id !== "string") return [];
    if (typeof r.title !== "string" || !oneOf(CARD_CHANGE_KINDS, r.what)) return [];
    const after = (r.after ?? {}) as Record<string, unknown>;
    return [
      {
        id: r.id,
        cardId: r.card_id,
        title: r.title,
        what: r.what,
        said: stringOrNull(r.said),
        deadline: stringOrNull(after.deadline),
        undone: stringOrNull(r.undone_at) !== null,
      },
    ];
  });
}
