// The rules behind a project's status, date, links and next step. Pure, so they are tested here.

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { addDays, centralDate } from "../queue/time.logic";
import type { ProjectLink, ProjectStatus, Space, SpacePatch } from "./model";
import { spaceMembers, threadActivity } from "./spaces.logic";

/** Still going: in the sidebar, on Home and in the pickers. */
export function isCurrent(space: Pick<Space, "status">): boolean {
  return space.status === "active" || space.status === "ongoing";
}

export const currentProjects = (spaces: ReadonlyArray<Space>) => spaces.filter(isCurrent);

/** An agent found it and waits for a yes or a no. */
export const suggestedProjects = (spaces: ReadonlyArray<Space>) =>
  spaces.filter((space) => space.status === "suggested");

/** Paused first, then done, then what the user said no to. */
export function restingProjects(spaces: ReadonlyArray<Space>): ReadonlyArray<Space> {
  const order = ["paused", "done", "dropped"];
  return spaces
    .filter((space) => order.includes(space.status))
    .toSorted((left, right) => order.indexOf(left.status) - order.indexOf(right.status));
}

/** A date this close, or past, moves its project up. */
const SOON_DAYS = 14;

export function dueSoon(space: Pick<Space, "due">, nowMs: number): boolean {
  return space.due !== null && space.due <= addDays(centralDate(nowMs), SOON_DAYS);
}

export interface ProjectRow {
  readonly space: Space;
  readonly running: number;
  readonly waiting: number;
}

/**
 * Home's projects: a date in the next two weeks first, by date, then the ones where a chat waits
 * on the user, then the user's own order.
 */
export function projectRows(
  spaces: ReadonlyArray<Space>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  now: string,
): ReadonlyArray<ProjectRow> {
  const nowMs = Date.parse(now);
  const rows = currentProjects(spaces).map((space) => {
    const activity = spaceMembers(space, threads).members.map((t) => threadActivity(t, now));
    return {
      space,
      running: activity.filter((a) => a === "running").length,
      waiting: activity.filter((a) => a === "attention").length,
    };
  });
  const day = ({ space }: ProjectRow) => (dueSoon(space, nowMs) ? space.due! : "9999");
  return rows.toSorted(
    (left, right) =>
      day(left).localeCompare(day(right)) ||
      Number(right.waiting > 0) - Number(left.waiting > 0) ||
      right.space.importance - left.space.importance ||
      left.space.name.localeCompare(right.space.name),
  );
}

/** What "Work on this" writes in the project's message box. The user reads it before it goes. */
export function workMessage(space: Space): string {
  const due = [space.due, space.due_what].filter(Boolean).join(": ");
  return [
    `Next step on ${space.name}: ${space.next_step ?? "work out what it is and tell me"}`,
    ...(due === "" ? [] : [`Due ${due}`]),
    ...(space.goal === null ? [] : [`The goal: ${space.goal}`]),
    ...(space.catchup === null ? [] : [`Where it stands: ${space.catchup}`]),
    ...(space.links.length === 0 ? [] : [`Links:\n${linksText(space.links)}`]),
    "Do as much of this as you can, then show me what's ready and what needs me. Don't send or post anything.",
  ].join("\n\n");
}

/** A new chat's first message: what the user typed, and the project an agent should read first. */
export function newChatMessage(space: Pick<Space, "id" | "name">, text: string): string {
  const about = `This is about my project ${space.name}. Read it first with list_projects (id: ${space.id}).`;
  return text.trim() === "" ? about : `${text.trim()}\n\n${about}`;
}

/** What the edit form holds. Every field is text, so an empty one hands it back to the agents. */
export interface ProjectForm {
  readonly role: Space["role"];
  readonly status: ProjectStatus;
  readonly led_by: string;
  readonly goal: string;
  readonly next_step: string;
  readonly next_who: string;
  readonly due: string;
  readonly due_what: string;
  readonly links: string;
}

export function projectForm(space: Space): ProjectForm {
  return {
    role: space.role,
    status: space.status,
    led_by: space.led_by ?? "",
    goal: space.goal ?? "",
    next_step: space.next_step ?? "",
    next_who: space.next_who ?? "",
    due: space.due ?? "",
    due_what: space.due_what ?? "",
    links: linksText(space.links),
  };
}

const FORM_TEXTS = ["led_by", "goal", "next_step", "next_who", "due", "due_what"] as const;

/** Only what the user changed, so a field they left alone stays the agents' to keep fresh. */
export function formChanges(space: Space, form: ProjectForm): SpacePatch {
  const was = projectForm(space);
  const texts = FORM_TEXTS.filter((key) => form[key].trim() !== was[key].trim());
  return {
    ...(form.role === was.role ? {} : { role: form.role }),
    ...(form.status === was.status ? {} : { status: form.status }),
    ...Object.fromEntries(texts.map((key) => [key, form[key].trim() || null])),
    ...(form.links === was.links ? {} : linkChanges(space.links, parseLinks(form.links).links)),
  };
}

/** One link per line, with its name before it: "Q1 plan https://...". */
export function linksText(links: ReadonlyArray<ProjectLink>): string {
  return links.map(({ url, label }) => (label === null ? url : `${label} ${url}`)).join("\n");
}

/** The links in the form's text, and the first line that holds none. */
export function parseLinks(text: string): {
  readonly links: ReadonlyArray<ProjectLink>;
  readonly unread: string | null;
} {
  const links: ProjectLink[] = [];
  let unread: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const at = /https:\/\/\S+/.exec(line);
    if (at === null || !URL.canParse(at[0])) {
      unread ??= line.trim();
      continue;
    }
    const label = line.replace(at[0], " ").replace(/\s+/g, " ").trim();
    links.push({ url: at[0], label: label === "" ? null : label });
  }
  return { links, unread };
}

/** The links to add and remove to get from one list to the other. */
export function linkChanges(
  before: ReadonlyArray<ProjectLink>,
  after: ReadonlyArray<ProjectLink>,
): Pick<SpacePatch, "add_links" | "remove_links"> {
  const was = new Map(before.map((link) => [link.url, link.label]));
  const is = new Set(after.map((link) => link.url));
  const add = after.filter((link) => !was.has(link.url) || was.get(link.url) !== link.label);
  const remove = before.filter((link) => !is.has(link.url));
  return {
    ...(add.length > 0 ? { add_links: add } : {}),
    ...(remove.length > 0 ? { remove_links: remove } : {}),
  };
}

/** A logged date, "2027-01-08: Robin needs the pick", in its two parts. */
export function loggedDate(text: string): { readonly date: string; readonly what: string } | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:: (.*))?$/.exec(text);
  return match === null ? null : { date: match[1]!, what: match[2] ?? "" };
}
