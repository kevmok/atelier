import * as Schema from "effect/Schema";
import type { AtelierProfile } from "../profile";
import { centralDate, deadlineSortMs, addDays } from "../queue/time.logic";
import type { HomeCardItem } from "./HomeView";
import type { Day, Plan } from "./plan.logic";

const ChoiceSchema = Schema.Struct({ go: Schema.Boolean, why: Schema.optional(Schema.String) });
const BackgroundSchema = Schema.Struct({
  text: Schema.String,
  url: Schema.optional(Schema.String),
});
export const MeetingSchema = Schema.Struct({
  title: Schema.String,
  start: Schema.String,
  end: Schema.optional(Schema.String),
  talkingPoints: Schema.optional(Schema.Array(Schema.String)),
  cardIds: Schema.optional(Schema.Array(Schema.String)),
  space: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  prep: Schema.optional(Schema.String),
  choice: Schema.optional(ChoiceSchema),
  background: Schema.optional(Schema.Array(BackgroundSchema)),
});
// Only the sample Home adds starter notes. Real briefs never populate the private notebook.
export type Meeting = typeof MeetingSchema.Type & { readonly sampleNotes?: string };

const GuideItemSchema = Schema.Struct({
  id: Schema.String,
  card: Schema.optional(Schema.String),
  meeting: Schema.optional(Schema.String),
  say: Schema.String,
  how: Schema.optional(Schema.String),
  minutes: Schema.optional(Schema.Number),
  remindAt: Schema.optional(Schema.String),
});
/** One thing to do next, in the words of the agent that prepared the day. */
export type GuideItem = typeof GuideItemSchema.Type;
const GUIDE_LIMIT = 5;

const BuildIdeaSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  why: Schema.String,
  first: Schema.optional(Schema.String),
  minutes: Schema.optional(Schema.Number),
  card: Schema.optional(Schema.String),
  thread: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  brief: Schema.optional(Schema.String),
});
/** Something to make or decide today, as opposed to answering people. */
export type BuildIdea = typeof BuildIdeaSchema.Type;
const BUILD_LIMIT = 3;

const ChatMoveSchema = Schema.Struct({ thread_id: Schema.String, project_id: Schema.String });
/** A loose chat that belongs to a project. */
export type ChatMove = typeof ChatMoveSchema.Type;
const FinishedChatSchema = Schema.Struct({
  thread_id: Schema.String,
  at: Schema.String,
  why: Schema.optional(Schema.String),
});
/** A chat with nothing left to do, and when the agent read it. */
export type FinishedChat = typeof FinishedChatSchema.Type;
const CHAT_LIMIT = 20;

// An agent writes these parts. They are read one by one, so a bad one never costs the rest.
const RawMeeting = Schema.Struct({
  ...MeetingSchema.fields,
  choice: Schema.optional(Schema.Unknown),
  background: Schema.optional(Schema.Unknown),
});
const Brief = Schema.Struct({
  at: Schema.String,
  guideAt: Schema.optional(Schema.String),
  guide: Schema.optional(Schema.Unknown),
  buildAt: Schema.optional(Schema.String),
  build: Schema.optional(Schema.Unknown),
  minutes: Schema.optional(Schema.Unknown),
  chats: Schema.optional(Schema.Unknown),
  settle: Schema.optional(Schema.Unknown),
  calendarUnavailable: Schema.optional(Schema.Boolean),
  unavailable: Schema.optional(Schema.Array(Schema.String)),
  signalsAt: Schema.optional(Schema.String),
  signals: Schema.optional(
    Schema.Array(
      Schema.Struct({
        card: Schema.String,
        state: Schema.Literals(["overdue", "waiting", "optional"]),
      }),
    ),
  ),
  meetings: Schema.Array(RawMeeting),
  outcomes: Schema.Array(
    Schema.Struct({ title: Schema.String, cards: Schema.Array(Schema.String) }),
  ),
  replies: Schema.Array(
    Schema.Struct({ card: Schema.String, person: Schema.String, url: Schema.String }),
  ),
});
export type Sweep = Omit<
  typeof Brief.Type,
  "guide" | "build" | "minutes" | "chats" | "settle" | "meetings"
> & {
  readonly guide?: readonly GuideItem[];
  readonly build?: readonly BuildIdea[];
  /** How long each card takes, by card ID. */
  readonly minutes?: Readonly<Record<string, number>>;
  readonly chats?: readonly ChatMove[];
  readonly settle?: readonly FinishedChat[];
  readonly meetings: readonly Meeting[];
};
export const emptySweep: Sweep = { at: "", meetings: [], outcomes: [], replies: [] };

const isBrief = Schema.is(Brief);
const isGuideItem = Schema.is(GuideItemSchema);
const isBuildIdea = Schema.is(BuildIdeaSchema);
const isChatMove = Schema.is(ChatMoveSchema);
const isFinishedChat = Schema.is(FinishedChatSchema);
const isChoice = Schema.is(ChoiceSchema);
const isBackground = Schema.is(BackgroundSchema);

function isSafeLink(link: string) {
  try {
    const url = new URL(link);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function readGuide(raw: unknown): readonly GuideItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter(isGuideItem)
    .filter((item) => {
      const { id, say, minutes, remindAt } = item;
      if (!id.trim() || !say.trim() || seen.has(id)) return false;
      if (minutes !== undefined && !(Number.isFinite(minutes) && minutes > 0)) return false;
      if (remindAt !== undefined && !Number.isFinite(Date.parse(remindAt))) return false;
      seen.add(id);
      return true;
    })
    .slice(0, GUIDE_LIMIT);
}

function readBuild(raw: unknown): readonly BuildIdea[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter(isBuildIdea)
    .filter(({ id, title, why }) => {
      if (!id.trim() || !title.trim() || !why.trim() || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, BUILD_LIMIT)
    .map(({ minutes, url, ...idea }) => ({
      ...idea,
      ...(minutes !== undefined && Number.isFinite(minutes) && minutes > 0 ? { minutes } : {}),
      ...(url !== undefined && isSafeLink(url) ? { url } : {}),
    }));
}

/** Whole minutes by card ID, leaving out anything that is not a real length of time. */
function readMinutes(raw: unknown): Readonly<Record<string, number>> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).flatMap(([card, minutes]: [string, unknown]) =>
      typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0
        ? [[card, Math.max(1, Math.round(minutes))]]
        : [],
    ),
  );
}

/** The first entry for each chat, up to the limit. */
function readChats<A extends { readonly thread_id: string }>(
  raw: unknown,
  isEntry: (value: unknown) => value is A,
): readonly A[] {
  if (!Array.isArray(raw)) return [];
  const byChat = new Map<string, A>();
  for (const entry of raw)
    if (isEntry(entry) && !byChat.has(entry.thread_id)) byChat.set(entry.thread_id, entry);
  return [...byChat.values()].slice(0, CHAT_LIMIT);
}

function readMeeting({ choice, background, ...meeting }: typeof RawMeeting.Type): Meeting {
  const facts = (Array.isArray(background) ? background : [])
    .filter(isBackground)
    .filter(({ text }) => text.trim())
    .map(({ text, url }) => (url && isSafeLink(url) ? { text, url } : { text }));
  return {
    ...meeting,
    ...(isChoice(choice) ? { choice } : {}),
    ...(facts.length ? { background: facts } : {}),
  };
}

interface BriefSections {
  readonly meetings: boolean;
  readonly outcomes: boolean;
  readonly triage: boolean;
  readonly replies: boolean;
}

/** Manually supplied agendas and outcomes work without external integrations. */
export function briefSections(
  profile: Pick<AtelierProfile, "demo" | "workflows">,
  desktop: boolean,
  slack: boolean,
): BriefSections | null {
  if (!desktop || profile.demo) return null;
  const meetings = profile.workflows.includes("meetings");
  const outcomes = profile.workflows.includes("briefing");
  const replies = slack && profile.workflows.includes("follow-ups");
  const triage = profile.workflows.includes("triage");
  return meetings || outcomes || replies || triage ? { meetings, outcomes, replies, triage } : null;
}

export function waitingEntries(followUps: Plan["followUps"]) {
  return Object.entries(followUps).flatMap(([card, waits]) =>
    waits.flatMap(({ person, since, date }) => (since ? [{ card, person, since, date }] : [])),
  );
}

export function readBrief(
  contents: unknown,
  sections: BriefSections = { meetings: true, outcomes: true, replies: true, triage: true },
): Sweep {
  try {
    const b: unknown = typeof contents === "string" ? JSON.parse(contents) : contents;
    if (!isBrief(b) || !Number.isFinite(Date.parse(b.at))) return emptySweep;
    const guide = sections.outcomes ? readGuide(b.guide) : [];
    const build = sections.outcomes ? readBuild(b.build) : [];
    const minutes = sections.triage ? readMinutes(b.minutes) : {};
    const chats = sections.triage ? readChats(b.chats, isChatMove) : [];
    const settle = (sections.triage ? readChats(b.settle, isFinishedChat) : []).filter(({ at }) =>
      Number.isFinite(Date.parse(at)),
    );
    // Select explicitly so the queue's waiting list and disabled workflows never enter Home state.
    return {
      at: b.at,
      ...(guide.length ? { guide, guideAt: b.guideAt ?? b.at } : {}),
      ...(build.length ? { build, buildAt: b.buildAt ?? b.at } : {}),
      ...(Object.keys(minutes).length ? { minutes } : {}),
      ...(chats.length ? { chats } : {}),
      ...(settle.length ? { settle } : {}),
      ...(sections.triage && b.signals
        ? { signals: b.signals, signalsAt: b.signalsAt ?? b.at }
        : {}),
      ...(sections.triage && b.unavailable ? { unavailable: b.unavailable } : {}),
      ...(sections.meetings && b.calendarUnavailable !== undefined
        ? { calendarUnavailable: b.calendarUnavailable }
        : {}),
      outcomes: sections.outcomes ? b.outcomes : [],
      replies: sections.replies ? b.replies : [],
      meetings: (sections.meetings ? b.meetings : [])
        .filter((m) => m.title.trim() && Number.isFinite(Date.parse(m.start)))
        .toSorted((a, b) => Date.parse(a.start) - Date.parse(b.start))
        .map(readMeeting)
        .map((m) =>
          m.url &&
          !/^https:\/\/(?:calendar\.(?:notion\.so|google\.com)|outlook\.(?:office|live)\.com)\//i.test(
            m.url,
          )
            ? { ...m, url: undefined }
            : m,
        ),
    };
  } catch {
    return emptySweep;
  }
}

function slackMessage(link: string) {
  try {
    const url = new URL(link);
    if (
      url.protocol !== "https:" ||
      !url.hostname.endsWith(".slack.com") ||
      url.username ||
      url.password ||
      url.port
    )
      return null;
    const match = /^\/archives\/([A-Z0-9]+)\/p(\d{16})\/?$/.exec(url.pathname);
    if (!match) return null;
    const root = url.searchParams.get("thread_ts")?.replace(".", "") ?? match[2];
    return { thread: url.hostname + "/" + match[1] + "/" + root, at: Number(match[2]) / 1000 };
  } catch {
    return null;
  }
}
export function hasSlackThread(links: readonly string[]) {
  return links.some((link) => slackMessage(link) !== null);
}

// A reply belongs to a particular wait. Starting a new wait on the same thread resets the clock.
export function matchedReplies(item: HomeCardItem, waits: Plan["followUps"][string], sweep: Sweep) {
  const threads = new Set(
    item.queue?.source_links.map((link) => slackMessage(link)?.thread).filter(Boolean),
  );
  return waits.flatMap((w) => {
    if (!w.since || !threads.size) return [];
    const reply = sweep.replies.find((r) => {
      if (r.card !== item.key || r.person !== w.person) return false;
      const msg = slackMessage(r.url);
      return (
        msg &&
        threads.has(msg.thread) &&
        msg.at > Date.parse(w.since!) &&
        msg.at <= Date.parse(sweep.at)
      );
    });
    return reply ? [reply] : [];
  });
}

export function tomorrowChoices(items: readonly HomeCardItem[], day: Day) {
  const tomorrow = addDays(day.today, 1);
  return items
    .flatMap((item) => {
      if (!item.queue) return [];
      if (day.asked.has(item.key) || day.held.has(item.key)) return [];
      const wait = day.people.filter((w) => w.id === item.key);
      const follow = wait.some((w) => w.date <= tomorrow);
      if (day.pending.has(item.key) && !day.needs.has(item.key) && !follow) return [];
      const ms = deadlineSortMs(item.deadline);
      const due = Number.isFinite(ms) ? centralDate(ms) : null;
      const reason =
        day.overdue.has(item.key) || (due && due < tomorrow)
          ? "late"
          : due === tomorrow
            ? "due"
            : follow
              ? "follow"
              : day.needs.has(item.key)
                ? "needs"
                : day.pins.includes(item.key)
                  ? "focus"
                  : null;
      return reason ? [{ item, reason, ms }] : [];
    })
    .toSorted((a, b) => {
      const order = ["late", "due", "follow", "needs", "focus"];
      return (
        order.indexOf(a.reason) - order.indexOf(b.reason) ||
        a.ms - b.ms ||
        (b.item.queue?.score ?? 0) - (a.item.queue?.score ?? 0)
      );
    })
    .slice(0, 3);
}
