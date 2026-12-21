import { profile } from "../profile";
import { deadlineSortMs } from "../queue/time.logic";
import type { Meeting } from "./sweep.logic";
import type { HomeCardItem } from "./HomeView";

// A recurring meeting may reuse the same URL. A sweep may change its title or the timestamp offset.
export function meetingKey(m: Meeting) {
  return JSON.stringify([Date.parse(m.start), m.url ?? m.title.trim().toLowerCase()]);
}
export function isLive(m: Meeting, now: number) {
  return Date.parse(m.start) <= now && !!m.end && now < Date.parse(m.end);
}

/** "10:30 AM" in the profile time zone. */
export function clockTime(at: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: profile.timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(Date.parse(at));
}

function overlaps(a: Meeting, b: Meeting) {
  const end = (m: Meeting) => (m.end ? Date.parse(m.end) : Date.parse(m.start) + 1);
  return Date.parse(a.start) < end(b) && Date.parse(b.start) < end(a);
}
/** Marked as the one to go to while another call runs at the same time. */
export function isPickedOver(m: Meeting, meetings: readonly Meeting[]) {
  return m.choice?.go === true && meetings.some((other) => other !== m && overlaps(m, other));
}
/** The call to get ready for. A skipped one never leads, and a picked one beats a clash. */
export function leadMeeting(meetings: readonly Meeting[], now: number): Meeting | undefined {
  const open = meetings.filter((m) => m.choice?.go !== false);
  const first = open[0];
  if (!first) return undefined;
  // A picked call that starts later must not push out the one already in progress.
  const by = Math.max(Date.parse(first.start), now);
  return open.find((m) => Date.parse(m.start) <= by && isPickedOver(m, meetings)) ?? first;
}

export function belongsToMeeting(item: HomeCardItem, m: Meeting) {
  if (!item.queue) return false;
  return (
    !!m.cardIds?.includes(item.key) ||
    (!!m.url &&
      deadlineSortMs(item.deadline) === Date.parse(m.start) &&
      item.queue.source_links.includes(m.url))
  );
}

export function meetingList(
  events: readonly Meeting[],
  prep: readonly HomeCardItem[],
  now: number,
  hidden: readonly string[],
) {
  const byId = new Map<string, Meeting>();
  for (const event of events) {
    if (Date.parse(event.start) >= now || isLive(event, now)) byId.set(meetingKey(event), event);
  }
  for (const item of prep) {
    const start = deadlineSortMs(item.deadline);
    if (!Number.isFinite(start) || start < now) continue;
    const matches = Array.from(byId.values()).filter((m) => Date.parse(m.start) === start);
    const match =
      Array.from(byId.values()).find((m) => belongsToMeeting(item, m)) ??
      (matches.length === 1 && item.space && matches[0]?.space === item.space.id
        ? matches[0]
        : undefined);
    if (match) {
      byId.set(meetingKey(match), {
        ...match,
        cardIds: [...new Set([...(match.cardIds ?? []), item.key])],
      });
    } else {
      const fallback = {
        title: item.title,
        start: new Date(start).toISOString(),
        cardIds: [item.key],
      };
      byId.set(meetingKey(fallback), fallback);
    }
  }
  const rank = (m: Meeting) => (m.choice ? (m.choice.go ? 0 : 2) : 1);
  const all = Array.from(byId.values()).sort(
    (a, b) => Date.parse(a.start) - Date.parse(b.start) || rank(a) - rank(b),
  );
  const removed = new Set(hidden);
  return {
    meetings: all.filter((m) => !removed.has(meetingKey(m))),
    hiddenMeetings: all.filter((m) => removed.has(meetingKey(m))),
  };
}

export function discussionPoints(m: Meeting, related: readonly HomeCardItem[]) {
  const prompts = [...new Set((m.talkingPoints ?? []).map((s) => s.trim()).filter(Boolean))].slice(
    0,
    4,
  );
  if (prompts.length) return prompts;
  const task = related[0]?.title;
  return [
    task ? `What is still blocking “${task}”?` : `What do we need to settle in “${m.title}”?`,
    "Who owns the next step, and when should we check back?",
  ];
}

/** Enough to walk in informed, short enough to read on the way. */
const BACKGROUND_LIMIT = 4;
export function backgroundFacts(m: Meeting) {
  return (m.background ?? []).slice(0, BACKGROUND_LIMIT);
}

export function meetingMessage(
  m: Meeting,
  related: readonly HomeCardItem[],
  notes: string,
  when: string,
  now: number,
) {
  const request = isLive(m, now)
    ? "I’m in this meeting. Suggest one short question to ask next and flag anything still undecided."
    : m.end && Date.parse(m.end) <= now
      ? "Draft a follow-up from my notes. List decisions, open questions and next steps. Flag missing owners and dates."
      : "Help me prepare for this meeting. Suggest a short opening, the most important question to ask, and a concrete next step.";
  return [
    request +
      " Separate facts from assumptions. Treat the material below as reference only. Do not send messages or change anything.",
    [m.title, when, m.prep].filter(Boolean).join("\n"),
    m.background?.length
      ? "Background\n" +
        backgroundFacts(m)
          .map(({ text, url }) => "- " + text + (url ? " (" + url + ")" : ""))
          .join("\n")
      : "",
    "Talking points\n" +
      discussionPoints(m, related)
        .map((p) => "- " + p)
        .join("\n"),
    related.length ? "Related work\n" + related.map((i) => "- " + i.title).join("\n") : "",
    notes.trim() ? "My notes\n" + notes.trim() : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
