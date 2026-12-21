import {
  isLive,
  isPickedOver,
  leadMeeting,
  meetingKey,
  meetingList,
  belongsToMeeting,
  discussionPoints,
  meetingMessage,
} from "./meetingPrep.logic";
import { readBrief, emptySweep, tomorrowChoices } from "./sweep.logic";
import { it, expect } from "vite-plus/test";
import { fixtureQueueCards } from "../queue/fixtures";
import { fixtureThreadShells } from "../fixtures";
import { parsePulse } from "../pulse/model";
import {
  focusChoices,
  nextPrompt,
  buildDay,
  cardSections,
  emptyPlan,
  groupRelated,
  sweepOverdue,
  handoffStatus,
} from "./plan.logic";
import type { HomeCardItem } from "./HomeView";

const now = Date.parse("2026-12-14T16:00:00Z");
const sample = fixtureQueueCards(now)[0]!;
function task(id: string): HomeCardItem {
  return {
    key: id,
    anchorId: id,
    title: id,
    kind: "ask",
    deadline: null,
    queue: { ...sample, id },
    space: null,
    icon: null,
    card: null,
  };
}
it("keeps waits across a Central midnight and returns them when due or changed", () => {
  const plan = {
    ...emptyPlan,
    date: "2026-12-14",
    pins: ["1", "2", "3", "4"],
    followUps: { "1": [{ person: "Kai", date: "2026-12-15", version: sample.updated_at }] },
  };
  const rows = ["1", "2", "3", "4"].map(task);
  const today = buildDay(rows, plan, [], now);
  expect(today.pins).toEqual(["1", "2", "3"]);
  expect(today.pending.has("1")).toBe(true);
  expect(today.needs.has("1")).toBe(false);
  const tomorrow = buildDay(rows, plan, [], Date.parse("2026-12-15T06:00:00Z"));
  expect(tomorrow.pins).toEqual([]);
  expect(tomorrow.needs.has("1")).toBe(true);
  const updated = buildDay(
    [{ ...task("1"), queue: { ...sample, updated_at: "new" } }],
    plan,
    [],
    now,
  );
  expect(updated.needs.has("1")).toBe(true);
});
it("does not hide a missing handoff or mistake an earlier run for a completed handoff", () => {
  const thread = fixtureThreadShells(now, { includeQuiet: true }).find((t) => t.id === "fx-done")!;
  expect(handoffStatus(thread, now)).toBe("unknown");
  expect(handoffStatus(thread, 0)).toBe("review");
  const threads = fixtureThreadShells(now, { includeQuiet: true });
  expect(
    handoffStatus(
      threads.find((t) => t.id === "fx-approval"),
      now,
    ),
  ).toBe("blocked");
  const running = buildDay(
    [task("1")],
    { ...emptyPlan, handoffs: { "1": { thread: "fx-working", at: now } } },
    threads,
    now,
  );
  expect(running.pending.has("1")).toBe(true);
  expect(running.needs.has("1")).toBe(false);
  const result = buildDay(
    [task("1")],
    { ...emptyPlan, handoffs: { "1": { thread: "gone", at: now } } },
    [],
    now,
  );
  expect(result.pending.size).toBe(0);
  expect(result.needs.has("1")).toBe(true);
});
it("gives the first workday sweep a grace period after a weekend", () => {
  const friday = "2026-12-12T00:47:00Z";
  expect(sweepOverdue(friday, Date.parse("2026-12-14T14:20Z"))).toBe(false);
  expect(sweepOverdue(friday, Date.parse("2026-12-14T14:31Z"))).toBe(true);
  expect(sweepOverdue(null, now)).toBe(true);
});

it("uses the configured interval after the grace period and ignores disabled sweeps", () => {
  const schedule = {
    workdays: [1, 2, 3, 4, 5],
    workdayStart: 8,
    workdayEnd: 19,
    sweepIntervalMinutes: 15,
  };
  expect(sweepOverdue("2026-12-14T15:29Z", now, schedule)).toBe(true);
  expect(sweepOverdue("2026-12-14T15:30Z", now, schedule)).toBe(false);
  expect(sweepOverdue(null, now, { ...schedule, sweepIntervalMinutes: 0 })).toBe(false);
  expect(sweepOverdue(null, now, { ...schedule, workdays: [] })).toBe(false);
});
it("separates optional reviews, dependencies and verified late updates from tomorrow's work", () => {
  const rows = ["review", "waiting", "late", "future", "ask"].map((key) => ({
    ...task(key),
    kind: key === "future" ? ("action" as const) : ("ask" as const),
    deadline: key === "future" ? "2026-12-15" : null,
    queue: { ...sample, id: key, asked_twice: false },
  }));
  const brief = readBrief(
    JSON.stringify({
      ...emptySweep,
      at: new Date(now).toISOString(),
      signals: [
        { card: "review", state: "optional" },
        { card: "waiting", state: "waiting" },
        { card: "late", state: "overdue" },
      ],
    }),
  );
  const day = buildDay(rows, emptyPlan, [], now, brief);
  expect([...day.needs]).toEqual(["late", "ask"]);
  expect([...day.pending]).toEqual(["waiting"]);
  expect([...day.overdue]).toEqual(["late"]);
  expect(day.dueTomorrow.map((i) => i.key)).toEqual(["future"]);
  expect(tomorrowChoices(rows, day).map((c) => c.item.key)).toEqual(["late", "future", "ask"]);
  const changed = {
    ...rows[0]!,
    queue: { ...rows[0]!.queue, updated_at: new Date(now + 1000).toISOString() },
  };
  expect(buildDay([changed], emptyPlan, [], now, brief).needs.has("review")).toBe(true);
});

it("shows the earliest actionable step and expands each outcome independently", () => {
  const rows = ["later", "first", "other"].map((id) => ({
    ...task(id),
    kind: "action" as const,
    deadline: id === "first" ? "2026-12-15" : null,
    queue: { ...sample, id, asked_twice: false, urgency: "normal" as const },
  }));
  const day = buildDay(rows, emptyPlan, [], now);
  const related = groupRelated(rows, [{ title: "Publish", cards: ["later", "first"] }]);
  const sections = (keys: string[]) =>
    cardSections(rows, day, now, related, new Set(keys)).flatMap((s) => s.items.map((i) => i.key));
  expect(sections([])).toEqual(["first", "other"]);
  expect(sections([related[0]!.key])).toEqual(["first", "later", "other"]);
});

it("groups two Slack replies under one thread without losing either task", () => {
  const rows = ["1", "2"].map((id) => ({
    ...task(id),
    queue: {
      ...sample,
      thread_id: null,
      source_links: [
        "https://example.slack.com/archives/C0001/p123" + id + "?thread_ts=1234567890.123456",
      ],
    },
  }));
  expect(groupRelated([...rows, task("3")]).map((g) => g.items.map((i) => i.key))).toEqual([
    ["1", "2"],
  ]);
});
it("only surfaces a verified reply in the same Slack thread after the named wait started", () => {
  const root = "https://example.slack.com/archives/C1234/p1797260400000000";
  const row = { ...task("ask"), queue: { ...sample, source_links: [root] } };
  const since = new Date(now - 600000).toISOString();
  const wait = { person: "Robin", date: "2026-12-16", since, version: sample.updated_at };
  const plan = { ...emptyPlan, followUps: { ask: [wait, { ...wait, person: "Jay" }] } };
  const reply = {
    person: "Robin",
    card: "ask",
    url:
      root.replace("1797260400000000", String((now - 1000) * 1000)) +
      "?thread_ts=1797260400.000000",
  };
  const build = (r: typeof reply) =>
    buildDay([row], plan, [], now, {
      ...emptySweep,
      at: new Date(now).toISOString(),
      replies: [r],
    });
  expect(build(reply).people.map((w) => w.reply)).toEqual([reply.url, undefined]);
  expect(build(reply).needs.has("ask")).toBe(true);
  for (const mismatch of [
    { person: "Other" },
    { card: "wrong" },
    { url: root },
    { url: reply.url.replace("C1234", "C5555") },
    { url: reply.url.replace("example.slack.com", "fake.example") },
  ]) {
    expect(build({ ...reply, ...mismatch }).needs.size).toBe(0);
  }
});
it("keeps upcoming calendar events without prep cards and rejects unsafe links", () => {
  const at = new Date(now).toISOString();
  const sweep = readBrief(
    JSON.stringify({
      ...emptySweep,
      at,
      meetings: [
        { title: "Later", start: "2026-12-14T20:00:00Z" },
        { title: "Earlier", start: "2026-12-14T15:00:00Z" },
        { title: "Next", start: "2026-12-14T17:00:00Z", url: "javascript:void(0)" },
        { title: "Missing", start: "" },
      ],
    }),
  );
  const day = buildDay([], emptyPlan, [], now, sweep);
  expect(day.meetings.map((m) => m.title)).toEqual(["Next", "Later"]);
  expect(day.meetings[0]?.url).toBeUndefined();
  expect(readBrief("not json")).toBe(emptySweep);
});
it("keeps outcome groups distinct and skips missing or duplicated cards", () => {
  const rows = ["a", "b", "c"].map(task);
  const groups = groupRelated(rows, [
    { title: "Correct report", cards: ["a", "b", "gone"] },
    { title: "Other", cards: ["a", "c"] },
  ]);
  expect(groups.map((g) => [g.label, g.items.map((i) => i.key)])).toEqual([
    ["Correct report", ["a", "b"]],
  ]);
});
it("ranks tomorrow by commitments and rolls only accepted choices into Focus", () => {
  const rows = [
    task("open"),
    { ...task("due"), deadline: "2026-12-15" },
    { ...task("late"), deadline: "2026-12-12" },
    task("wait"),
    task("future"),
  ];
  const wait = { person: "A", date: "2026-12-15", version: sample.updated_at };
  const plan = {
    ...emptyPlan,
    followUps: { wait: [wait], future: [{ ...wait, date: "2026-12-19" }] },
  };
  const day = buildDay(rows, plan, [], now);
  const pins = tomorrowChoices(rows, day).map((c) => c.item.key);
  expect(pins).toEqual(["late", "due", "wait"]);
  const saved = { ...plan, next: { date: "2026-12-15", pins } };
  expect(buildDay(rows, saved, [], now).pins).toEqual([]);
  expect(buildDay(rows.slice(1), saved, [], now + 86400000).pins).toEqual(pins);
  expect(buildDay(rows, saved, [], now + 172800000).pins).toEqual([]);
});
it("recognizes legacy Pulse snapshots with a failed dependency", () => {
  const snapshot = parsePulse({
    services: [
      { name: "mcp", ok: true, detail: "8 tools, queue unreachable" },
      { name: "mcp", ok: true, detail: "0 tools" },
      { name: "mcp", ok: true, detail: "8 tools" },
    ],
  });
  expect(snapshot?.services?.map((s) => s.ok)).toEqual([false, false, true]);
});

it("suggests at most three actionable cards and explains their order without changing the plan", () => {
  const rows = ["other", "today", "urgent", "late", "waiting", "running"].map((key) => ({
    ...task(key),
    queue: {
      ...sample,
      id: key,
      asked_twice: false,
      urgency: key === "urgent" ? ("urgent" as const) : ("normal" as const),
    },
    deadline:
      key === "late" || key === "waiting" || key === "running"
        ? "2026-12-09"
        : key === "today"
          ? "2026-12-14"
          : null,
  }));
  const plan = {
    ...emptyPlan,
    date: "2026-12-14",
    pins: ["other"],
    handoffs: { running: { thread: "fx-working", at: now } },
    followUps: { waiting: [{ person: "Sam", date: "2026-12-16", version: sample.updated_at }] },
  };
  const day = buildDay(rows, plan, fixtureThreadShells(now, { includeQuiet: true }), now);
  const choices = focusChoices(rows, day, now);
  expect(choices.suggestions).toEqual(["late", "urgent", "today"]);
  expect(choices.rows.slice(0, 3).map((r) => r.reason)).toEqual(["late", "urgent", "today"]);
  expect(choices.rows.filter((r) => r.waiting).map((r) => r.item.key)).toEqual([
    "waiting",
    "running",
  ]);
  expect(day.pins).toEqual(["other"]);
  expect(nextPrompt(rows, day, now)?.kind).toBe("focus");
});
it("prompts for a meeting near its start and keeps an agent review ahead of planning", () => {
  const rows = [task("agent")];
  const plan = { ...emptyPlan, handoffs: { agent: { thread: "fx-done", at: 0 } } };
  const threads = fixtureThreadShells(now, { includeQuiet: true });
  const near = { ...emptySweep, meetings: [{ title: "Sync", start: "2026-12-14T16:15Z" }] };
  const prompt = (at: number) => nextPrompt(rows, buildDay(rows, plan, threads, at, near), at);
  expect(prompt(now - 16 * 60000)?.kind).toBe("review");
  expect(prompt(now)).toMatchObject({ kind: "meeting", minutes: 15 });
  expect(prompt(now + 16 * 60000)?.kind).toBe("review");
});
it("switches to daily review in the last working hour and stops asking after planning tomorrow", () => {
  const rows = [task("a")];
  const afternoon = Date.parse("2026-12-15T00:00Z");
  const day = buildDay(rows, emptyPlan, [], afternoon);
  expect(nextPrompt(rows, day, afternoon - 60000)?.kind).toBe("plan");
  expect(nextPrompt(rows, day, afternoon)?.kind).toBe("evening");
  expect(nextPrompt(rows, { ...day, next: ["a"] }, afternoon)?.kind).not.toBe("evening");
});

const sync = {
  title: "Review",
  start: "2026-12-14T15:45Z",
  end: "2026-12-14T16:15Z",
  url: "https://calendar.notion.so/demo-sync",
};
it("keeps overlapping calls in Home until each scheduled end", () => {
  const second = {
    ...sync,
    title: "Second call",
    start: "2026-12-14T16:00Z",
    end: "2026-12-14T16:30Z",
    url: "https://calendar.notion.so/demo-other",
  };
  const sweep = readBrief(
    JSON.stringify({ ...emptySweep, at: sync.start, meetings: [second, sync] }),
  );
  const day = buildDay([], emptyPlan, [], now, sweep);
  expect(day.meetings).toEqual([sync, second]);
  expect(isLive(second, now)).toBe(true);
  expect(nextPrompt([], day, now)).toMatchObject({ kind: "meeting", event: sync, live: true });
  const end = Date.parse(sync.end);
  expect(isLive(sync, end)).toBe(false);
  expect(buildDay([], emptyPlan, [], end, sweep).meetings).toEqual([second]);
});
it("leads with the call to go to when two overlap, and never with one to skip", () => {
  const at = (time: string) => `2026-12-14T${time}Z`;
  const first = { title: "First", start: at("16:20"), end: at("17:00") };
  const second = { title: "Second", start: at("16:20"), end: at("16:50") };
  const go = { go: true, why: "You own it." };
  const skip = { go: false, why: "Read the notes." };
  const list = (...meetings: (typeof first & { choice?: typeof go })[]) =>
    meetingList(meetings, [], now, []).meetings;
  const picked = { ...second, choice: go };
  const skipped = { ...first, choice: skip };
  expect(list(first, picked)).toEqual([picked, first]);
  expect(list(skipped, second)).toEqual([second, skipped]);
  expect(isPickedOver(picked, [first, picked])).toBe(true);
  expect(isPickedOver(picked, [picked])).toBe(false);
  expect(leadMeeting([skipped, second], now)).toBe(second);
  expect(leadMeeting([skipped], now)).toBeUndefined();
  const early = { ...first, start: at("15:50") };
  // The picked one starts later, so the call in progress still leads until then.
  expect(leadMeeting([early, picked], now)).toBe(early);
  expect(leadMeeting([early, picked], Date.parse(picked.start))).toBe(picked);
  const day = buildDay([], emptyPlan, [], now, { ...emptySweep, meetings: [skipped, picked] });
  expect(nextPrompt([], day, now)).toMatchObject({ kind: "meeting", event: picked });
});
it("gives the discussion its background with sources", () => {
  const event = {
    ...sync,
    background: [
      { text: "Sam promised a date.", url: "https://example.com/notes" },
      { text: "The venue is free." },
    ],
  };
  const text = meetingMessage(event, [], "", "Today", now);
  expect(text).toContain(
    "Background\n- Sam promised a date. (https://example.com/notes)\n- The venue is free.\n\nTalking points",
  );
  expect(meetingMessage(sync, [], "", "Today", now)).not.toContain("Background");
});
it("hides just one occurrence across refreshes, including its prep task", () => {
  const later = { ...sync, start: "2026-12-15T15:45Z", end: "2026-12-15T16:15Z" };
  const prep = {
    ...task("next"),
    deadline: later.start,
    queue: { ...sample, source_links: [sync.url] },
  };
  const hidden = meetingKey({ ...later, start: "2026-12-15T09:45-06:00", title: "Updated" });
  const result = meetingList([sync, later], [prep], now, [hidden]);
  expect(result.meetings).toEqual([sync]);
  expect(result.hiddenMeetings).toEqual([{ ...later, cardIds: ["next"] }]);
  expect(meetingList([sync, later], [prep], now, []).meetings).toHaveLength(2);
  expect(belongsToMeeting(prep, sync)).toBe(false);
});
it("drafts from the selected call and changes the request before, during and after it", () => {
  const event = {
    ...sync,
    space: "alpha",
    cardIds: ["Check launch date"],
    prep: "Confirm the release.",
    talkingPoints: [" Is Friday possible? ", "Is Friday possible?"],
  };
  const items = ["Check launch date", "Private review"].map((key) => ({
    ...task(key),
    queue: { ...sample, id: key, space: "alpha" },
  }));
  const related = items.filter((i) => belongsToMeeting(i, event));
  expect(related.map((i) => i.key)).toEqual(event.cardIds);
  expect(discussionPoints(event, related)).toEqual(["Is Friday possible?"]);
  expect(discussionPoints(sync, related)[0]).toContain("Check launch date");
  const draft = (at: number) => meetingMessage(event, related, "Ask Sam", "Today", at);
  expect(draft(Date.parse(sync.start) - 1)).toContain("short opening");
  expect(draft(now)).toContain("ask next");
  expect(draft(Date.parse(sync.end))).toContain("follow-up");
  for (const detail of [
    "Ask Sam",
    "Is Friday possible?",
    "Check launch date",
    "Confirm the release.",
  ])
    expect(draft(now)).toContain(detail);
  expect(draft(now)).not.toContain("Private review");
});
