/* oxlint-disable t3code/no-untranslated-copy -- sample decision cards for tests and `#/home?fixtures=1`, not app copy */
import type { QueueTransport } from "./api";
import { useDraftEdits } from "./draftEdits";
import type { CardChange, CardChangeKind, QueueCard, ReplyLogEntry } from "./model";
import type { QueueCardEnv } from "./QueueCard";
import type { SendToThread } from "./QueueCardList";
import { addDays, centralDate } from "./time.logic";

const HOUR_MS = 60 * 60 * 1000;

function centralDateOffset(nowMs: number, days: number): string {
  return addDays(centralDate(nowMs), days);
}

function card(
  nowMs: number,
  input: Partial<QueueCard> & Pick<QueueCard, "id" | "kind" | "title" | "score">,
  hoursAgo: number,
): QueueCard {
  const at = new Date(nowMs - hoursAgo * HOUR_MS).toISOString();
  return {
    action_kind: null,
    body: null,
    draft: null,
    source_links: [],
    thread_id: null,
    space_id: null,
    urgency: "normal",
    deadline: null,
    from_person: null,
    asked_twice: false,
    status: "open",
    snoozed_until: null,
    created_at: at,
    updated_at: at,
    resolution_note: null,
    resolved_at: null,
    reopened_at: null,
    send_to: null,
    user_draft: null,
    user_draft_base: null,
    held_at: null,
    confirm: null,
    ...input,
  };
}

export const QUEUE_FIXTURE_IDS = {
  draft: "qc-draft",
  ask: "qc-ask",
  agent: "qc-agent",
  meeting: "qc-meeting",
  overdue: "qc-overdue",
  promise: "qc-promise",
  closedReply: "qc-closed-reply",
  closedDates: "qc-closed-dates",
} as const;

/** The fixture thread an agent-action card points at (see ../fixtures.ts). */
export const QUEUE_FIXTURE_THREAD_ID = "fx-failed";

// Use references without live workspace links so copied demo prompts stay self-contained.
export function fixtureQueueCards(nowMs: number): ReadonlyArray<QueueCard> {
  return [
    card(
      nowMs,
      {
        id: QUEUE_FIXTURE_IDS.draft,
        kind: "unsent_draft",
        action_kind: "reply",
        title: "Reply to Maya: who runs the design workshop?",
        body: "Maya asked in #design-workshops on Tuesday and followed up this morning.",
        draft:
          "Hi Maya, Sam runs the workshop on the 17th and I'll be in the room for questions. I'll send the agenda by Friday.",
        source_links: ["slack:CDEMO0001:1700000000.123456"],
        deadline: new Date(nowMs + 3 * HOUR_MS).toISOString(),
        urgency: "high",
        from_person: "Maya",
        asked_twice: true,
        score: 0.82,
      },
      26,
    ),
    card(
      nowMs,
      {
        id: QUEUE_FIXTURE_IDS.ask,
        kind: "ask",
        action_kind: "decide",
        title: "Sam: should we ask about pricing in the interview?",
        space_id: "research",
        body: "Sam needs a call before he books the interviews.",
        source_links: ["slack:CDEMO0002:1700000000.654321", "DEMO-844"],
        deadline: centralDateOffset(nowMs, 1),
        from_person: "Sam",
        score: 0.74,
      },
      5,
    ),
    card(
      nowMs,
      {
        id: QUEUE_FIXTURE_IDS.agent,
        kind: "action",
        action_kind: "prepare",
        title: "Prepare the Beacon adoption notes for Thursday",
        body: "Pull the weekly numbers and the three customers without a launch date.",
        source_links: ["DEMO-816", `t3:${QUEUE_FIXTURE_THREAD_ID}`],
        thread_id: QUEUE_FIXTURE_THREAD_ID,
        space_id: "beacon",
        deadline: centralDateOffset(nowMs, 4),
        score: 0.61,
      },
      30,
    ),
    card(
      nowMs,
      {
        id: QUEUE_FIXTURE_IDS.meeting,
        kind: "meeting_followup",
        action_kind: "send",
        title: "Send the recap from the roadmap sync",
        space_id: "roadmap-update",
        body: "You said you'd post the three decisions and the owner for each.",
        source_links: ["/demo/notes/roadmap-sync.md", "https://calendar.example.invalid/event/42"],
        score: 0.48,
      },
      50,
    ),
    card(
      nowMs,
      {
        id: QUEUE_FIXTURE_IDS.overdue,
        kind: "action",
        action_kind: "update",
        title: "Update the launch checklist in Linear",
        source_links: ["DEMO-850"],
        deadline: centralDateOffset(nowMs, -1),
        score: 0.4,
      },
      72,
    ),
  ];
}

/** What an agent heard as a promise in a meeting, waiting for a yes. */
export function fixturePromise(nowMs: number): QueueCard {
  return card(
    nowMs,
    {
      id: QUEUE_FIXTURE_IDS.promise,
      kind: "meeting_followup",
      action_kind: "send",
      title: "Send Priya the beta feedback template",
      body: "In the roadmap sync, Priya asked for the template and you said “I can share ours”.",
      source_links: ["https://calendar.example.invalid/event/42"],
      from_person: "Priya",
      confirm: "asked",
      score: 0.3,
    },
    4,
  );
}

/** Two cards an agent closed today, for "Closed for you". */
export function fixtureClosedCards(nowMs: number): ReadonlyArray<QueueCard> {
  const closed = (hoursAgo: number) => ({
    status: "resolved" as const,
    resolved_at: new Date(nowMs - hoursAgo * HOUR_MS).toISOString(),
  });
  return [
    card(
      nowMs,
      {
        id: QUEUE_FIXTURE_IDS.closedReply,
        kind: "unsent_draft",
        action_kind: "reply",
        title: "Reply to Priya about the beta list",
        source_links: ["slack:CDEMO0003:1700000000.222222"],
        resolution_note: "You replied to Priya in the thread at 9:14 AM.",
        from_person: "Priya",
        score: 0.5,
        ...closed(1),
      },
      28,
    ),
    card(
      nowMs,
      {
        id: QUEUE_FIXTURE_IDS.closedDates,
        kind: "action",
        action_kind: "update",
        title: "Add the workshop dates to the calendar",
        source_links: ["DEMO-861"],
        resolution_note: "Both workshops are on the team calendar.",
        score: 0.4,
        ...closed(3),
      },
      49,
    ),
  ];
}

/** Drops unsaved draft edits when a test ends: they outlive the card on purpose. */
export function draftEditsScope(): Disposable {
  return { [Symbol.dispose]: () => useDraftEdits.setState({}, true) };
}

export type QueueFixtureCall =
  | { readonly type: "resolve" | "reopen"; readonly id: string }
  | { readonly type: "snooze"; readonly id: string; readonly until: string }
  | { readonly type: "due"; readonly id: string; readonly deadline: string | null }
  | {
      readonly type: "dismiss";
      readonly id: string;
      readonly reason: string;
      readonly note: string | null;
    }
  | { readonly type: "draft"; readonly id: string; readonly text: string | null }
  | { readonly type: "change"; readonly id: string; readonly what: CardChangeKind }
  | { readonly type: "undo"; readonly change: number }
  | { readonly type: "log"; readonly id: string; readonly entry: ReplyLogEntry }
  | { readonly type: "send"; readonly threadId: string; readonly text: string };

const CHANGE_PATCHES: Partial<Record<CardChangeKind, Partial<QueueCard>>> = {
  hold: { held_at: "2026-12-22T15:00:00.000Z" },
  resume: { held_at: null },
  agree: { confirm: "agreed" },
  drop: { status: "dismissed" },
  done: { status: "resolved" },
};

/** An in-memory queue: writes change its copy of the card and return it, like the server. */
export function createMemoryTransport(
  cards: ReadonlyArray<QueueCard>,
  onCall: (call: QueueFixtureCall) => void = () => {},
  closed: ReadonlyArray<QueueCard> = [],
): QueueTransport {
  const byId = new Map([...cards, ...closed].map((entry) => [entry.id, entry]));
  const changed: { entry: CardChange; before: QueueCard }[] = [];
  const write = (id: string, patch: Partial<QueueCard>) => {
    const current = byId.get(id);
    if (!current) return Promise.reject(new Error(`No card ${id}`));
    const next = { ...current, ...patch, updated_at: new Date().toISOString() };
    byId.set(id, next);
    return Promise.resolve(next);
  };
  return {
    resolve: (id) => {
      onCall({ type: "resolve", id });
      return write(id, { status: "resolved" });
    },
    snooze: (id, until) => {
      onCall({ type: "snooze", id, until });
      return write(id, { status: "snoozed", snoozed_until: until });
    },
    dismiss: (id, reason, note) => {
      onCall({ type: "dismiss", id, reason, note });
      return write(id, { status: "dismissed" });
    },
    reopen: (id) => {
      onCall({ type: "reopen", id });
      const overruled = (byId.get(id)?.resolution_note ?? null) !== null;
      return write(id, {
        status: "open",
        snoozed_until: null,
        resolution_note: null,
        resolved_at: null,
        ...(overruled ? { reopened_at: new Date().toISOString() } : {}),
      });
    },
    due: (id, deadline) => {
      onCall({ type: "due", id, deadline });
      return write(id, { deadline });
    },
    saveDraft: (id, text, base) => {
      onCall({ type: "draft", id, text });
      return write(id, { user_draft: text, user_draft_base: text === null ? null : base });
    },
    change: async (changes) => {
      const cards = [];
      const entries = [];
      for (const { card: id, what } of changes) {
        onCall({ type: "change", id, what });
        const before = byId.get(id);
        if (!before) throw new Error(`No card ${id}`);
        cards.push(await write(id, CHANGE_PATCHES[what] ?? {}));
        const entry: CardChange = {
          id: changed.length + 1,
          cardId: id,
          title: before.title,
          what,
          said: null,
          deadline: null,
          undone: false,
        };
        changed.push({ entry, before });
        entries.push(entry);
      }
      return { cards, changes: entries };
    },
    undoChange: (id) => {
      onCall({ type: "undo", change: id });
      const made = changed[id - 1];
      if (!made) return Promise.reject(new Error(`No change ${id}`));
      made.entry = { ...made.entry, undone: true };
      return write(made.before.id, made.before);
    },
    changes: () => Promise.resolve(changed.map(({ entry }) => entry).toReversed()),
    closed: () => Promise.resolve(closed.filter(({ id }) => byId.get(id)?.status === "resolved")),
    logReply: (id, entry) => {
      onCall({ type: "log", id, entry });
      return Promise.resolve();
    },
  };
}

export function fixtureQueueEnv(
  threadTitles: ReadonlyMap<string, string>,
  onCall: (call: QueueFixtureCall) => void = () => {},
): { env: QueueCardEnv; sendToThread: SendToThread } {
  return {
    env: {
      slack: null,
      lookupThread: (threadId) => {
        const title = threadTitles.get(threadId);
        return title === undefined ? null : { title };
      },
      openThread: () => {},
      openLink: () => {},
    },
    sendToThread: (threadId, text) => {
      onCall({ type: "send", threadId, text });
      return Promise.resolve({ ok: true });
    },
  };
}
