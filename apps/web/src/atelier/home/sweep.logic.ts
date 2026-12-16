import * as Schema from "effect/Schema";
import type { AtelierProfile } from "../profile";
import { centralDate, deadlineSortMs, addDays } from "../queue/time.logic";
import type { HomeCardItem } from "./HomeView";
import type { Day, Plan } from "./plan.logic";

export const MeetingSchema = Schema.Struct({
  title: Schema.String,
  start: Schema.String,
  end: Schema.optional(Schema.String),
  talkingPoints: Schema.optional(Schema.Array(Schema.String)),
  cardIds: Schema.optional(Schema.Array(Schema.String)),
  space: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  prep: Schema.optional(Schema.String),
});
// Only the sample Home adds starter notes. Real briefs never populate the private notebook.
export type Meeting = typeof MeetingSchema.Type & { readonly sampleNotes?: string };

const Brief = Schema.Struct({
  at: Schema.String,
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
  meetings: Schema.Array(MeetingSchema),
  outcomes: Schema.Array(
    Schema.Struct({ title: Schema.String, cards: Schema.Array(Schema.String) }),
  ),
  replies: Schema.Array(
    Schema.Struct({ card: Schema.String, person: Schema.String, url: Schema.String }),
  ),
});
export type Sweep = typeof Brief.Type;
export const emptySweep: Sweep = { at: "", meetings: [], outcomes: [], replies: [] };

const isBrief = Schema.is(Brief);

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
    // Select explicitly so the queue's waiting list and disabled workflows never enter Home state.
    return {
      at: b.at,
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
