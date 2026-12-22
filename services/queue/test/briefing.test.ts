import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openDb } from "../src/db.ts";
import { createStore } from "../src/store.ts";
import { HttpError } from "../src/validate.ts";

const empty = { at: "", meetings: [], outcomes: [], replies: [], waiting: [] };
const wait = { card: "queue:1", person: "Kit", date: "2030-01-09", since: "2030-01-07T14:00:00Z" };
const meeting = {
  title: "Seed swap",
  start: "2030-01-08T10:00:00+01:00",
  end: "2030-01-08T10:30:00+01:00",
  prep: "Confirm the venue.",
  talkingPoints: ["Can we borrow tables?"],
  cardIds: [wait.card],
  url: "https://calendar.google.com/calendar/event?eid=example",
  space: "orchard",
};
const outcome = { title: "Get ready for the swap", cards: [wait.card] };
const step = {
  id: "seed-labels",
  card: wait.card,
  say: "Send Kit the label list.",
  how: "The draft is ready. Add the two new seeds.",
  minutes: 5,
  remindAt: "2030-01-08T09:30:00+01:00",
};
const reply = {
  card: wait.card,
  person: wait.person,
  url: "https://example.slack.com/archives/C0FAKE0001/p1900000000000500",
};

test("partial saves preserve other sections and only a Home refresh advances at or sends an event", (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  const events: unknown[] = [];
  let clock = Date.parse("2030-01-08T07:00:00Z");
  const store = createStore({
    db,
    now: () => clock,
    emit: (type, data) => events.push({ type, data }),
  });
  assert.deepEqual(store.getBriefing(), empty);
  const initial = { ...empty, waiting: [wait] };
  assert.deepEqual(store.patchBriefing({ waiting: [wait] }), initial);
  assert.deepEqual(events, []);

  const published = { meetings: [meeting], outcomes: [outcome], calendarUnavailable: false };
  const first = { ...initial, ...published, at: new Date(clock).toISOString() };
  assert.deepEqual(store.patchBriefing(published), first);
  assert.deepEqual(events, [{ type: "briefing.updated", data: {} }]);

  clock += 60000;
  assert.deepEqual(store.patchBriefing({ waiting: [] }), { ...first, waiting: [] });
  assert.equal(events.length, 1);
  const next = { ...first, waiting: [], replies: [reply], at: new Date(clock).toISOString() };
  assert.deepEqual(store.patchBriefing({ replies: [reply] }), next);
  assert.deepEqual(store.getBriefing(), next);
  assert.deepEqual(events[1], { type: "briefing.updated", data: {} });

  const updated = store.patchBriefing({ meetings: [], waiting: [wait], calendarUnavailable: true });
  assert.deepEqual(updated, { ...next, meetings: [], waiting: [wait], calendarUnavailable: true });
  assert.equal(events.length, 3);
});

test("a guide and meeting advice are saved whole, and only a new guide moves guideAt", (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  let clock = Date.parse("2030-01-08T07:00:00Z");
  const store = createStore({ db, now: () => clock });
  const guide = [
    step,
    { id: "swap-prep", meeting: meeting.url, say: "Get ready for the swap." },
    { id: "water", say: "Water the seedlings." },
  ];
  const advised = {
    ...meeting,
    choice: { go: true, why: "You are bringing the tables." },
    background: [
      { text: "Kit asked for two tables.", url: "https://example.com/notes/swap" },
      { text: "The hall opens at nine." },
    ],
  };
  const first = store.patchBriefing({ guide, meetings: [advised] });
  assert.deepEqual(first.guide, guide);
  assert.deepEqual(first.meetings, [advised]);
  assert.equal(first.guideAt, new Date(clock).toISOString());

  clock += 60000;
  const next = store.patchBriefing({ meetings: [meeting] });
  assert.deepEqual(next, {
    ...first,
    at: new Date(clock).toISOString(),
    meetings: [meeting],
  });
  const cleared = store.patchBriefing({ guide: [] });
  assert.deepEqual(cleared.guide, []);
  assert.equal(cleared.guideAt, next.at);
});

test("a build idea is saved whole, and only a new one moves buildAt", (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  let clock = Date.parse("2030-01-08T07:00:00Z");
  const store = createStore({ db, now: () => clock });
  const build = [
    {
      id: "seed-map",
      title: "Draw the seed map",
      why: "Every bin question comes back to it.",
      first: "List the ten bins people ask about.",
      minutes: 90,
      thread: "sample-seeds",
      url: "https://example.com/notes/map",
      brief: "Help me draw the seed map.",
    },
    { id: "swap-talk", title: "Write the swap talk", why: "It opens the season." },
  ];
  const first = store.patchBriefing({ build });
  assert.deepEqual(first.build, build);
  assert.equal(first.buildAt, new Date(clock).toISOString());
  clock += 60000;
  assert.equal(store.patchBriefing({ guide: [step] }).buildAt, first.buildAt);
  assert.deepEqual(store.patchBriefing({ build: [] }).build, []);
});

test("the local brief survives reopening SQLite and stays separate from Desk settings", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atelier-brief-"));
  const file = join(dir, "queue.db");
  const db = openDb(file);
  const store = createStore({ db });
  const settings = store.patchSettings({ desk_thread_id: "sample-desk" });
  const saved = store.patchBriefing({ meetings: [meeting], waiting: [wait] });
  db.close();
  const reopened = openDb(file);
  t.after(() => {
    reopened.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const restored = createStore({ db: reopened });
  assert.deepEqual(restored.getBriefing(), saved);
  assert.deepEqual(restored.getSettings(), settings);
  restored.patchSettings({ desk_thread_id: null });
  assert.deepEqual(restored.getBriefing(), saved);
});

test("invalid and oversized sections cannot partially overwrite the brief or notify subscribers", (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  let events = 0;
  const store = createStore({
    db,
    emit: () => {
      events++;
    },
  });
  const before = store.patchBriefing({ outcomes: [outcome], waiting: [wait] });
  const idea = { id: "map", title: "Draw the seed map", why: "Every bin question needs it." };
  const huge = { ...meeting, talkingPoints: Array(20).fill("x".repeat(1000)) };
  for (const patch of [
    null,
    [],
    {},
    { at: "2030-01-07T14:00:00Z" },
    { signalsAt: wait.since },
    { guideAt: wait.since },
    { guide: null },
    { guide: Array.from({ length: 6 }, (_, i) => ({ ...step, id: `step-${i}` })) },
    { guide: [step, step] },
    { guide: [{ ...step, id: "" }] },
    { guide: [{ ...step, say: " " }] },
    { guide: [{ ...step, meeting: meeting.url }] },
    { guide: [{ id: "call", say: "Get ready.", meeting: "http://example.com/call" }] },
    { guide: [{ ...step, minutes: 0 }] },
    { guide: [{ ...step, minutes: 2.5 }] },
    { guide: [{ ...step, minutes: "5" }] },
    { guide: [{ ...step, remindAt: "09:30" }] },
    { guide: [{ ...step, done: true }] },
    { buildAt: wait.since },
    { build: null },
    { build: [idea, { ...idea, id: "b" }, { ...idea, id: "c" }, { ...idea, id: "d" }] },
    { build: [idea, idea] },
    { build: [{ id: "map", title: "Draw the seed map" }] },
    { build: [{ ...idea, minutes: 0 }] },
    { build: [{ ...idea, url: "http://example.com" }] },
    { build: [{ ...idea, done: true }] },
    { signals: [{ card: "a", state: "done" }] },
    {
      signals: [
        { card: "a", state: "waiting" },
        { card: "a", state: "optional" },
      ],
    },
    { unavailable: [""] },
    { calendarUnavailable: "true" },
    { calendarUnavailable: null },
    { meetings: null },
    { meetings: [null] },
    { meetings: [{ ...meeting, sampleNotes: "unexpected field" }] },
    { meetings: [{ ...meeting, start: "2030-02-30T00:00:00Z" }] },
    { meetings: [{ ...meeting, start: "2030-01-07T14:00" }] },
    { meetings: [{ ...meeting, start: "2030-01-07T24:00:00Z" }] },
    { meetings: [{ ...meeting, end: meeting.start }] },
    { meetings: [{ ...meeting, title: " " }] },
    { meetings: [{ ...meeting, url: "javascript:alert(1)" }] },
    { meetings: [{ ...meeting, prep: "x".repeat(6001) }] },
    { meetings: [{ ...meeting, cardIds: [""] }] },
    { meetings: [{ ...meeting, choice: true }] },
    { meetings: [{ ...meeting, choice: { go: "yes", why: "You own it." } }] },
    { meetings: [{ ...meeting, choice: { go: false } }] },
    { meetings: [{ ...meeting, background: ["Kit asked."] }] },
    { meetings: [{ ...meeting, background: [{ text: "Kit asked.", url: "ftp://example.com" }] }] },
    {
      meetings: [{ ...meeting, background: [{ text: "x", url: "https://me:pw@example.com" }] }],
    },
    { meetings: [{ ...meeting, background: Array(11).fill({ text: "Kit asked." }) }] },
    { meetings: [{ ...meeting, talkingPoints: Array(21).fill("Point") }] },
    { meetings: Array(101).fill(meeting) },
    { meetings: Array(60).fill(huge) },
    { outcomes: [{ title: "Missing cards" }] },
    { outcomes: [{ ...outcome, unknown: true }] },
    { replies: [{ ...reply, url: "https://sample@example.com" }] },
    { replies: [{ ...reply, unexpected: "text" }] },
    { replies: Array(501).fill(reply) },
    { outcomes: [], waiting: [{ ...wait, since: "tomorrow" }] },
    { outcomes: [], waiting: [{ ...wait, date: "2030-02-29" }] },
    { outcomes: [], waiting: [{ ...wait, unrecognized: true }] },
  ]) {
    assert.throws(
      () => store.patchBriefing(patch),
      (err) => err instanceof HttpError && err.status === 400,
    );
  }
  assert.deepEqual(store.getBriefing(), before);
  assert.equal(events, 1);
});

test("card times are saved by card, and a time that is not whole minutes is refused", (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  const store = createStore({ db, now: () => Date.parse("2030-01-08T07:00:00Z") });
  assert.deepEqual(store.patchBriefing({ minutes: { a: 15, b: 480 } }).minutes, { a: 15, b: 480 });
  assert.deepEqual(store.patchBriefing({ meetings: [] }).minutes, { a: 15, b: 480 });
  for (const minutes of [{ a: 0 }, { a: 7.5 }, { a: 481 }, { a: "15" }, null, [15]]) {
    assert.throws(() => store.patchBriefing({ minutes }), HttpError);
  }
  assert.deepEqual(store.patchBriefing({ minutes: {} }).minutes, {});
});
