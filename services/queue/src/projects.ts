// What a project (a `spaces` row) knows beyond its chats: the user's part in it, who leads it, the
// goal, the next step and who has it, the next date, its links, and a log of what changed.
//
// Agents keep these fields fresh. Whatever the user set by hand stays: the row lists those fields
// in `user_set`, and an agent's write skips them. Clearing a field hands it back to the agents, and
// so does an agent's proof that the step the user wrote is finished.

import { bad, optEnum, optString, optStringArray, type Json } from "./validate.ts";

export const PROJECT_STATUSES = [
  "active",
  // Keeps coming and is never finished, such as answering questions.
  "ongoing",
  "paused",
  "done",
  // An agent found it and waits for the user's yes.
  "suggested",
  // The user said no, or stopped it. Kept so that no agent suggests it again.
  "dropped",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_ROLES = ["lead", "helping"] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export interface ProjectLink {
  url: string;
  label: string | null;
}

/** As stored. `removed` = the user took it off, so an agent can't put it back. */
export interface StoredLink extends ProjectLink {
  by: Writer;
  removed?: true;
}

export type Writer = "user" | "agent";

export interface ProjectFields {
  status: ProjectStatus;
  role: ProjectRole | null;
  /** Who leads it when the user doesn't. */
  led_by: string | null;
  goal: string | null;
  next_step: string | null;
  /** Who has the next step; null = the user. */
  next_who: string | null;
  /** YYYY-MM-DD. */
  due: string | null;
  /** What is due that day. */
  due_what: string | null;
  /** People, accounts and words that mark something as part of this project. */
  words: string[];
}

export const EMPTY_PROJECT: ProjectFields = {
  status: "active",
  role: null,
  led_by: null,
  goal: null,
  next_step: null,
  next_who: null,
  due: null,
  due_what: null,
  words: [],
};

/** Fields the user can take over from the agents, with the row's older ones. */
export const USER_FIELDS = [
  "name",
  "emoji",
  "section",
  "importance",
  "status",
  "role",
  "led_by",
  "goal",
  "next_step",
  "next_who",
  "due",
  "due_what",
] as const;
export type UserField = (typeof USER_FIELDS)[number];

/** These belong to one step, so finishing it frees them all. */
export const STEP_FIELDS = ["next_step", "next_who", "due", "due_what"] as const;

export const LOG_KINDS = ["next", "done", "date", "goal", "status", "link", "note"] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export interface LogEntry {
  what: LogKind;
  text: string;
  url: string | null;
}

const MAX_LINKS = 80;

function optLine(o: Json, key: string, max: number): string | null | undefined {
  const v = optString(o, key, max);
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : v;
}

function optDay(o: Json, key: string): string | null | undefined {
  const v = optString(o, key, 10);
  if (v === undefined || v === null) return v;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== v)
    throw bad(`${key} must be a real date, YYYY-MM-DD`);
  return v;
}

/** Only the project fields present in `o`. */
export function projectFields(o: Json): Partial<ProjectFields> {
  const out: Partial<ProjectFields> = {};
  const status = optEnum(o, "status", PROJECT_STATUSES);
  if (status === null) throw bad("status cannot be empty");
  if (status !== undefined) out.status = status;
  const role = optEnum(o, "role", PROJECT_ROLES);
  if (role !== undefined) out.role = role;
  for (const [key, max] of [
    ["led_by", 120],
    ["goal", 400],
    ["next_step", 300],
    ["next_who", 120],
    ["due_what", 160],
  ] as const) {
    const v = optLine(o, key, max);
    if (v !== undefined) out[key] = v;
  }
  const due = optDay(o, "due");
  if (due !== undefined) out.due = due;
  const words = optStringArray(o, "words", 80);
  if (words) out.words = [...new Set(words.map((w) => w.trim()).filter((w) => w !== ""))];
  return out;
}

export function optWriter(o: Json): Writer {
  return optEnum(o, "by", ["user", "agent"] as const) ?? "user";
}

// ----- links -----

function parseLink(raw: string, key: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw bad(`${key}: ${raw.slice(0, 120)} is not a link`);
  }
  if (url.protocol !== "https:" || url.username || url.password)
    throw bad(`${key}: links must start with https:// and carry no password`);
  return url.href;
}

/** Two links are the same page when only the case, a trailing slash or a fragment differ. */
export function linkKey(href: string): string {
  const url = new URL(href);
  const path = url.pathname.replace(/\/+$/, "").toLowerCase();
  // These put view settings in the query, never the page itself.
  const sameWithoutQuery = /(^|\.)(notion\.(so|com|site)|linear\.app|slack\.com)$/.test(url.host);
  return `${url.host}${path}${sameWithoutQuery ? "" : url.search}`;
}

export function optLinks(o: Json, key: string): ProjectLink[] | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > MAX_LINKS)
    throw bad(`${key} must be a list of at most ${MAX_LINKS} links`);
  return v.map((item) => {
    if (typeof item === "string") return { url: parseLink(item, key), label: null };
    const link = (typeof item === "object" && item !== null ? item : {}) as Json;
    if (typeof link.url !== "string") throw bad(`${key}: each link needs a url`);
    return { url: parseLink(link.url, key), label: optLine(link, "label", 160) ?? null };
  });
}

export const shownLinks = (links: readonly StoredLink[]): ProjectLink[] =>
  links.filter((l) => !l.removed).map(({ url, label }) => ({ url, label }));

/** Adds and removes links for one writer. `added` lists what is new on the project. */
export function changeLinks(
  links: readonly StoredLink[],
  by: Writer,
  add: readonly ProjectLink[],
  remove: readonly ProjectLink[],
): { links: StoredLink[]; added: ProjectLink[]; kept: string[] } {
  const next = links.map((l) => ({ ...l }));
  const added: ProjectLink[] = [];
  const kept: string[] = [];
  const at = (url: string) => next.findIndex((l) => linkKey(l.url) === linkKey(url));
  for (const { url } of remove) {
    const i = at(url);
    if (i < 0 || next[i].removed) continue;
    if (by === "user") next[i] = { ...next[i], removed: true };
    else if (next[i].by === "agent") next.splice(i, 1);
    else kept.push(url);
  }
  for (const link of add) {
    const i = at(link.url);
    if (i < 0) {
      next.push({ ...link, by });
      added.push(link);
    } else if (next[i].removed) {
      if (by === "agent") kept.push(link.url);
      else {
        next[i] = { ...link, label: link.label ?? next[i].label, by };
        added.push(link);
      }
    } else if (link.label !== null && (by === "user" || next[i].by === "agent")) {
      next[i].label = link.label;
    }
  }
  if (next.filter((l) => !l.removed).length > MAX_LINKS)
    throw bad(`a project can have at most ${MAX_LINKS} links`);
  return { links: next, added, kept };
}

// ----- who set what -----

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Applies one writer's changes. An agent's changes to fields the user set are left out and listed
 * in `kept`. A field the user sets becomes theirs; one they clear goes back to the agents.
 */
export function applyFields<T extends object>(
  before: T,
  changes: Partial<T>,
  by: Writer,
  userSet: readonly string[],
): { after: T; changed: string[]; kept: string[]; userSet: string[] } {
  const after = { ...before };
  const changed: string[] = [];
  const kept: string[] = [];
  const mine = new Set(userSet);
  for (const key of Object.keys(changes) as (keyof T & string)[]) {
    const value = changes[key];
    if (value === undefined || same(before[key], value)) continue;
    if (by === "agent" && mine.has(key)) {
      kept.push(key);
      continue;
    }
    after[key] = value as T[typeof key];
    changed.push(key);
    if (by === "user" && (USER_FIELDS as readonly string[]).includes(key)) {
      if (value === null) mine.delete(key);
      else mine.add(key);
    }
  }
  return { after, changed, kept, userSet: [...mine].sort() };
}

/** What the log keeps of a change. Names, emoji and order are not worth a line. */
export function logEntries(
  before: ProjectFields,
  after: ProjectFields,
  added: readonly ProjectLink[],
  finished: string | null,
): LogEntry[] {
  const out: LogEntry[] = [];
  const url = finished !== null && /^https:\/\//.test(finished) ? finished : null;
  if (finished !== null && before.next_step !== null)
    out.push({ what: "done", text: before.next_step, url });
  if (after.next_step !== null && after.next_step !== before.next_step)
    out.push({ what: "next", text: after.next_step, url: null });
  if (after.due !== null && (after.due !== before.due || after.due_what !== before.due_what))
    out.push({
      what: "date",
      text: [after.due, after.due_what].filter(Boolean).join(": "),
      url: null,
    });
  if (after.goal !== null && after.goal !== before.goal)
    out.push({ what: "goal", text: after.goal, url: null });
  if (after.status !== before.status) out.push({ what: "status", text: after.status, url: null });
  for (const link of added) out.push({ what: "link", text: link.label ?? link.url, url: link.url });
  return out;
}

/** Notes an agent leaves about what it did elsewhere, such as an issue it created. */
export function optNotes(o: Json): LogEntry[] {
  const v = o.notes;
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 20) throw bad("notes must be a list of at most 20 notes");
  return v.map((item) => {
    const note = (typeof item === "object" && item !== null ? item : { text: item }) as Json;
    const text = optLine(note, "text", 400);
    if (!text) throw bad("each note needs text");
    const url = optString(note, "url", 2000);
    return { what: "note", text, url: url ? parseLink(url, "notes") : null };
  });
}
