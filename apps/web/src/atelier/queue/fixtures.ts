/* oxlint-disable t3code/no-untranslated-copy -- sample decision cards for tests and `#/home?fixtures=1`, not app copy */
import type { QueueTransport } from "./api";
import type { QueueCard, ReplyLogEntry } from "./model";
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
    ...input,
  };
}

export const QUEUE_FIXTURE_IDS = {
  draft: "qc-draft",
  ask: "qc-ask",
  agent: "qc-agent",
  meeting: "qc-meeting",
  overdue: "qc-overdue",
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
  | { readonly type: "log"; readonly id: string; readonly entry: ReplyLogEntry }
  | { readonly type: "send"; readonly threadId: string; readonly text: string };

/** An in-memory queue: writes change its copy of the card and return it, like the server. */
export function createMemoryTransport(
  cards: ReadonlyArray<QueueCard>,
  onCall: (call: QueueFixtureCall) => void = () => {},
): QueueTransport {
  const byId = new Map(cards.map((entry) => [entry.id, entry]));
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
      return write(id, { status: "open", snoozed_until: null });
    },
    due: (id, deadline) => {
      onCall({ type: "due", id, deadline });
      return write(id, { deadline });
    },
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
