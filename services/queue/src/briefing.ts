// A single local Home snapshot. Only the queue assigns its refresh timestamp.
import type { DatabaseSync } from "node:sqlite";
import { isoNow } from "./time.ts";
import { asObject, bad, type Json, reqString } from "./validate.ts";

interface Meeting {
  title: string;
  start: string;
  end?: string;
  talkingPoints?: string[];
  cardIds?: string[];
  space?: string;
  url?: string;
  prep?: string;
  choice?: { go: boolean; why: string };
  background?: { text: string; url?: string }[];
}

interface GuideItem {
  id: string;
  card?: string;
  meeting?: string;
  say: string;
  how?: string;
  minutes?: number;
  remindAt?: string;
}

/** One piece of real work to make or decide today, with everything needed to start it. */
interface BuildIdea {
  id: string;
  title: string;
  why: string;
  first?: string;
  minutes?: number;
  card?: string;
  thread?: string;
  url?: string;
  brief?: string;
}

export interface Briefing {
  at: string;
  buildAt?: string;
  build?: BuildIdea[];
  guideAt?: string;
  guide?: GuideItem[];
  calendarUnavailable?: boolean;
  unavailable?: string[];
  minutes?: Record<string, number>;
  chats?: { thread_id: string; project_id: string }[];
  settle?: { thread_id: string; at: string; why?: string }[];
  signalsAt?: string;
  signals?: { card: string; state: "overdue" | "optional" | "waiting" }[];
  meetings: Meeting[];
  outcomes: { title: string; cards: string[] }[];
  replies: { card: string; person: string; url: string }[];
  waiting: { card: string; person: string; date: string; since: string }[];
}

function object(value: unknown, field: string, allowed: string[]): Json {
  if (value == null) throw bad(`${field} must be an object`);
  const item = asObject(value, field);
  const unknown = Object.keys(item).find((key) => !allowed.includes(key));
  if (unknown !== undefined) throw bad(`unknown ${field} field: ${unknown}`);
  return item;
}

function list<T>(value: unknown, field: string, max: number, read: (v: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max)
    throw bad(`${field} must be an array of at most ${max} items`);
  return value.map(read);
}

function texts(value: unknown, field: string, max = 100, length = 300): string[] {
  return list(value, field, max, (v) => reqString({ [field]: v }, field, length));
}

function calendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
function timestamp(item: Json, key: string): string {
  const value = reqString(item, key, 40);
  if (
    !TIMESTAMP.test(value) ||
    !calendarDate(value.slice(0, 10)) ||
    !Number.isFinite(Date.parse(value))
  )
    throw bad(`${key} must be an ISO date-time with Z or a UTC offset`);
  return value;
}

function link(item: Json, key = "url"): string {
  const value = reqString(item, key, 4096);
  const url = URL.parse(value);
  if (
    !/^https:\/\/[^\s]+$/i.test(value) ||
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password
  )
    throw bad(`${key} must be an HTTPS link without credentials`);
  return value;
}

function meeting(value: unknown): Meeting {
  const o = object(value, "meeting", [
    "title",
    "start",
    "end",
    "talkingPoints",
    "cardIds",
    "space",
    "url",
    "prep",
    "choice",
    "background",
  ]);
  const out: Meeting = { title: reqString(o, "title", 500), start: timestamp(o, "start") };
  if ("end" in o) {
    out.end = timestamp(o, "end");
    if (Date.parse(out.end) <= Date.parse(out.start)) throw bad("end must be after start");
  }
  if ("talkingPoints" in o) out.talkingPoints = texts(o.talkingPoints, "talkingPoints", 20, 1000);
  if ("cardIds" in o) out.cardIds = texts(o.cardIds, "cardIds");
  if ("space" in o) out.space = reqString(o, "space", 300);
  if ("url" in o) out.url = link(o);
  if ("prep" in o) out.prep = reqString(o, "prep", 6000);
  if ("choice" in o) {
    const choice = object(o.choice, "choice", ["go", "why"]);
    if (typeof choice.go !== "boolean") throw bad("go must be boolean");
    out.choice = { go: choice.go, why: reqString(choice, "why", 500) };
  }
  if ("background" in o) {
    out.background = list(o.background, "background", 10, (value) => {
      const fact = object(value, "background item", ["text", "url"]);
      const text = reqString(fact, "text", 500);
      return "url" in fact ? { text, url: link(fact) } : { text };
    });
  }
  return out;
}

function duration(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 480)
    throw bad("minutes must be a whole number from 1 to 480");
  return value as number;
}

function guide(value: unknown): GuideItem[] {
  const seen = new Set<string>();
  return list(value, "guide", 5, (entry) => {
    const o = object(entry, "guide item", [
      "id",
      "card",
      "meeting",
      "say",
      "how",
      "minutes",
      "remindAt",
    ]);
    const out: GuideItem = { id: reqString(o, "id", 300), say: reqString(o, "say", 300) };
    if (seen.has(out.id)) throw bad("guide ids must be unique");
    seen.add(out.id);
    if ("card" in o && "meeting" in o)
      throw bad("a guide item opens a card or a meeting, not both");
    if ("card" in o) out.card = reqString(o, "card", 300);
    if ("meeting" in o) out.meeting = link(o, "meeting");
    if ("how" in o) out.how = reqString(o, "how", 1000);
    if ("minutes" in o) out.minutes = duration(o.minutes);
    if ("remindAt" in o) out.remindAt = timestamp(o, "remindAt");
    return out;
  });
}

function build(value: unknown): BuildIdea[] {
  const seen = new Set<string>();
  return list(value, "build", 3, (entry) => {
    const o = object(entry, "build idea", [
      "id",
      "title",
      "why",
      "first",
      "minutes",
      "card",
      "thread",
      "url",
      "brief",
    ]);
    const out: BuildIdea = {
      id: reqString(o, "id", 300),
      title: reqString(o, "title", 200),
      why: reqString(o, "why", 500),
    };
    if (seen.has(out.id)) throw bad("build ids must be unique");
    seen.add(out.id);
    if ("first" in o) out.first = reqString(o, "first", 500);
    if ("minutes" in o) out.minutes = duration(o.minutes);
    if ("card" in o) out.card = reqString(o, "card", 300);
    if ("thread" in o) out.thread = reqString(o, "thread", 300);
    if ("url" in o) out.url = link(o);
    if ("brief" in o) out.brief = reqString(o, "brief", 6000);
    return out;
  });
}

/** At most 20 entries, one for each thread. */
function chats<T extends { thread_id: string }>(
  value: unknown,
  field: string,
  read: (entry: unknown) => T,
): T[] {
  const entries = list(value, field, 20, read);
  if (new Set(entries.map((entry) => entry.thread_id)).size !== entries.length)
    throw bad(`only one ${field} entry per thread`);
  return entries;
}

function validate(body: unknown): Partial<Briefing> {
  const o = object(body, "briefing", [
    "build",
    "calendarUnavailable",
    "unavailable",
    "signals",
    "guide",
    "minutes",
    "chats",
    "settle",
    "meetings",
    "outcomes",
    "replies",
    "waiting",
  ]);
  if (!Object.keys(o).length) throw bad("supply at least one briefing section");
  const patch: Partial<Briefing> = {};
  if ("unavailable" in o) patch.unavailable = texts(o.unavailable, "unavailable", 50, 100);
  if ("signals" in o) {
    const seen = new Set<string>();
    patch.signals = list(o.signals, "signals", 500, (value) => {
      const entry = object(value, "signal", ["card", "state"]);
      const card = reqString(entry, "card", 300);
      if (seen.has(card)) throw bad("only one signal per card");
      seen.add(card);
      const state = entry.state;
      if (state !== "overdue" && state !== "waiting" && state !== "optional")
        throw bad("invalid signal state");
      return { card, state };
    });
  }
  if ("calendarUnavailable" in o) {
    if (typeof o.calendarUnavailable !== "boolean")
      throw bad("calendarUnavailable must be boolean");
    patch.calendarUnavailable = o.calendarUnavailable;
  }
  if ("guide" in o) patch.guide = guide(o.guide);
  if ("build" in o) patch.build = build(o.build);
  if ("minutes" in o) {
    if (o.minutes == null) throw bad("minutes must be an object");
    const entries = Object.entries(asObject(o.minutes, "minutes"));
    if (entries.length > 500) throw bad("minutes must have at most 500 cards");
    patch.minutes = Object.fromEntries(
      entries.map(([card, value]) => [
        reqString({ "minutes card": card }, "minutes card", 300),
        duration(value),
      ]),
    );
  }
  if ("chats" in o) {
    patch.chats = chats(o.chats, "chats", (value) => {
      const entry = object(value, "chat", ["thread_id", "project_id"]);
      return {
        thread_id: reqString(entry, "thread_id", 300),
        project_id: reqString(entry, "project_id", 300),
      };
    });
  }
  if ("settle" in o) {
    patch.settle = chats(o.settle, "settle", (value) => {
      const entry = object(value, "finished chat", ["thread_id", "at", "why"]);
      return {
        thread_id: reqString(entry, "thread_id", 300),
        at: timestamp(entry, "at"),
        ...("why" in entry ? { why: reqString(entry, "why", 200) } : {}),
      };
    });
  }
  if ("meetings" in o) patch.meetings = list(o.meetings, "meetings", 100, meeting);
  if ("outcomes" in o) {
    patch.outcomes = list(o.outcomes, "outcomes", 50, (value) => {
      const entry = object(value, "outcome", ["title", "cards"]);
      return { title: reqString(entry, "title", 500), cards: texts(entry.cards, "cards") };
    });
  }
  if ("replies" in o) {
    patch.replies = list(o.replies, "replies", 500, (value) => {
      const entry = object(value, "reply", ["card", "person", "url"]);
      return {
        card: reqString(entry, "card", 300),
        person: reqString(entry, "person", 300),
        url: link(entry),
      };
    });
  }
  if ("waiting" in o) {
    patch.waiting = list(o.waiting, "waiting", 500, (value) => {
      const entry = object(value, "wait", ["card", "person", "date", "since"]);
      const date = reqString(entry, "date", 10);
      if (!calendarDate(date)) throw bad("date must be a valid YYYY-MM-DD");
      return {
        card: reqString(entry, "card", 300),
        person: reqString(entry, "person", 300),
        date,
        since: timestamp(entry, "since"),
      };
    });
  }
  return patch;
}

export function createBriefing(opts: {
  db: DatabaseSync;
  now: () => number;
  emit: (event: string, data: Record<string, unknown>) => void;
  tx: <T>(fn: () => T) => T;
}) {
  const read = opts.db.prepare("SELECT body FROM home_briefing WHERE id = 1");
  const write = opts.db.prepare(
    `INSERT INTO home_briefing (id, body) VALUES (1, ?)
     ON CONFLICT(id) DO UPDATE SET body = excluded.body`,
  );

  function getBriefing(): Briefing {
    const row = read.get();
    return row
      ? JSON.parse(row.body as string)
      : { at: "", meetings: [], outcomes: [], replies: [], waiting: [] };
  }

  function patchBriefing(body: unknown): Briefing {
    const patch = validate(body);
    const refresh = Object.keys(patch).some((key) => key !== "waiting");
    const brief = opts.tx(() => {
      const next = { ...getBriefing(), ...patch };
      if (refresh) next.at = isoNow(opts.now());
      // Saving a meeting must not make an old card assessment or an old guide current again.
      if (patch.signals) next.signalsAt = next.at;
      if (patch.guide) next.guideAt = next.at;
      if (patch.build) next.buildAt = next.at;
      const encoded = JSON.stringify(next);
      if (Buffer.byteLength(encoded) > 1024 * 1024) throw bad("briefing exceeds 1 MiB");
      write.run(encoded);
      return next;
    });
    // Broadcast only after commit. Never stream private meeting or reply contents.
    if (refresh) opts.emit("briefing.updated", {});
    return brief;
  }

  return { getBriefing, patchBriefing };
}
