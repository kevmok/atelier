import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { deriveThreadRelationshipGraph } from "@t3tools/client-runtime/state/thread-relationships";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { ThreadGroup, ThreadPullRequestLink } from "@t3tools/contracts";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";

import type { QueueCard } from "../queue/model";
import type { Space, SpaceSection } from "./model";

/** The statuses that put a thread on Home: the same set as needsYou.logic.ts. */
const ATTENTION_STATUSES: ReadonlySet<ThreadListStatus> = new Set([
  "approval",
  "input",
  "request",
  "failed",
  "limited",
]);

/** A Space's state at a glance: someone needs the user, something is running, or neither. */
export type SpaceActivity = "attention" | "running" | "idle";

const ACTIVITY_RANK: Record<SpaceActivity, number> = { attention: 0, running: 1, idle: 2 };

function isLive(thread: EnvironmentThreadShell): boolean {
  return thread.archivedAt === null && thread.deletedAt === null;
}

export interface SpaceMembers {
  /** The group's live threads, plus the lead when it sits outside the group. */
  readonly members: ReadonlyArray<EnvironmentThreadShell>;
  readonly lead: EnvironmentThreadShell | null;
  /** The lead exists but is not in the group (assignment failed, or Thread groups are off). */
  readonly leadOutsideGroup: boolean;
}

/** A Space's threads: those whose group is the Space's group, never archived or deleted ones. */
export function spaceMembers(
  space: Pick<Space, "group_id" | "lead_thread_id">,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): SpaceMembers {
  const members =
    space.group_id === null
      ? []
      : threads.filter((thread) => isLive(thread) && thread.group?.id === space.group_id);
  const lead =
    space.lead_thread_id === null
      ? null
      : (threads.find((thread) => isLive(thread) && thread.id === space.lead_thread_id) ?? null);
  const leadOutsideGroup = lead !== null && !members.includes(lead);
  return {
    members: leadOutsideGroup && lead !== null ? [lead, ...members] : members,
    lead,
    leadOutsideGroup,
  };
}

/** What one thread adds to its Space's dot. Snoozed and settled asks wait quietly, like Home. */
export function threadActivity(thread: EnvironmentThreadShell, now: string): SpaceActivity {
  const status = resolveThreadListRowStatus(thread);
  if (ATTENTION_STATUSES.has(status)) {
    const quiet = thread.settledOverride === "settled" || effectiveSnoozed(thread, { now });
    return quiet ? "idle" : "attention";
  }
  if (status === "working" || status === "preparing") return "running";
  // "waiting" is also an idle session; only a run blocked on another thread is still running.
  if (status === "waiting" && thread.runtime?.status === "running") return "running";
  return "idle";
}

/** Attention if any member needs the user, else running if any member runs, else idle. */
export function spaceActivity(
  members: ReadonlyArray<EnvironmentThreadShell>,
  now: string,
): SpaceActivity {
  let best: SpaceActivity = "idle";
  for (const thread of members) {
    const activity = threadActivity(thread, now);
    if (ACTIVITY_RANK[activity] < ACTIVITY_RANK[best]) best = activity;
    if (best === "attention") break;
  }
  return best;
}

export type SpaceChatRole = "lead" | "former-lead" | "member";

export interface SpaceChatLineage {
  readonly kind: "fork" | "subagent";
  readonly parentTitle: string | null;
  /** The parent is itself in this Space. */
  readonly parentInSpace: boolean;
}

export interface SpaceChat {
  readonly thread: EnvironmentThreadShell;
  readonly role: SpaceChatRole;
  readonly status: ThreadListStatus;
  readonly activity: SpaceActivity;
  readonly lineage: SpaceChatLineage | null;
  /** Forks and subagents started from this thread, in or out of the Space. */
  readonly children: number;
  readonly runningChildren: number;
}

/**
 * The overview's Active chats: the lead first, then whoever needs the user, then running, then the
 * rest by recent activity. A former lead stays out unless it is working or asking.
 */
export function spaceChats(input: {
  readonly members: SpaceMembers;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly formerLeadIds: ReadonlyArray<string>;
  readonly now: string;
}): ReadonlyArray<SpaceChat> {
  const { members, threads, now } = input;
  const formerLeads = new Set(input.formerLeadIds);
  const byId = new Map(threads.map((thread) => [thread.id as string, thread]));
  const memberIds = new Set(members.members.map((thread) => thread.id as string));
  const graph = deriveThreadRelationshipGraph({
    threads: threads.map((thread) => thread.source),
    projection: null,
  });
  const chats: SpaceChat[] = [];
  for (const thread of members.members) {
    const role: SpaceChatRole =
      thread === members.lead ? "lead" : formerLeads.has(thread.id) ? "former-lead" : "member";
    const activity = threadActivity(thread, now);
    if (role === "former-lead" && activity === "idle") continue;
    let lineage: SpaceChatLineage | null = null;
    let children = 0;
    let runningChildren = 0;
    for (const edge of graph.edges) {
      if (edge.kind === "transfer") continue;
      if (edge.targetThreadId === thread.id && lineage === null) {
        const parent = byId.get(edge.sourceThreadId) ?? null;
        lineage = {
          kind: edge.kind === "subagent" ? "subagent" : "fork",
          parentTitle: parent?.title ?? null,
          parentInSpace: memberIds.has(edge.sourceThreadId),
        };
      } else if (edge.sourceThreadId === thread.id) {
        const child = byId.get(edge.targetThreadId);
        if (child !== undefined && !isLive(child)) continue;
        children += 1;
        if (child !== undefined && threadActivity(child, now) === "running") runningChildren += 1;
      }
    }
    chats.push({
      thread,
      role,
      status: resolveThreadListRowStatus(thread),
      activity,
      lineage,
      children,
      runningChildren,
    });
  }
  return chats.toSorted(
    (left, right) =>
      Number(right.role === "lead") - Number(left.role === "lead") ||
      ACTIVITY_RANK[left.activity] - ACTIVITY_RANK[right.activity] ||
      right.thread.updatedAt.localeCompare(left.thread.updatedAt),
  );
}

/** Former leads after `newLead` takes over: the old lead joins them, the new one leaves them. */
export function nextFormerLeads(
  formerLeadIds: ReadonlyArray<string>,
  oldLead: string | null,
  newLead: string | null,
): ReadonlyArray<string> {
  const next = formerLeadIds.filter((id) => id !== newLead && id !== oldLead);
  return oldLead !== null && oldLead !== newLead ? [...next, oldLead] : next;
}

/** A Project name as a T3 group name: no control characters, at most 80 characters. */
export function spaceGroupName(name: string): string {
  const clean = Array.from(name.replace(/\p{Cc}+/gu, " ").trim());
  return clean.length > 80 ? clean.slice(0, 80).join("").trimEnd() : clean.join("");
}

export function spaceGroup(space: Pick<Space, "group_id" | "name">): ThreadGroup | null {
  return space.group_id === null ? null : { id: space.group_id, name: spaceGroupName(space.name) };
}

/** The same group by id and name, as the server's `thread.group.set` compares them. */
export function sameThreadGroup(
  left: ThreadGroup | null | undefined,
  right: ThreadGroup | null | undefined,
): boolean {
  return left?.id === right?.id && left?.name === right?.name;
}

/** The name of the Space each thread leads, by thread id, leaving out the Space `except`. */
export function spaceLeads(
  spaces: ReadonlyArray<Pick<Space, "id" | "name" | "lead_thread_id">>,
  except?: string,
): ReadonlyMap<string, string> {
  const leads = new Map<string, string>();
  for (const space of spaces) {
    if (space.id !== except && space.lead_thread_id !== null) {
      leads.set(space.lead_thread_id, space.name);
    }
  }
  return leads;
}

/** Threads a picker offers: top-level, live, not excluded, matching the query, newest first. */
export function pickableThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: {
    readonly exclude?: ReadonlySet<string>;
    readonly query?: string;
    readonly limit?: number;
  },
): ReadonlyArray<EnvironmentThreadShell> {
  const query = options.query?.trim().toLowerCase() ?? "";
  return threads
    .filter(
      (thread) =>
        isLive(thread) &&
        thread.lineage.relationshipToParent !== "subagent" &&
        !options.exclude?.has(thread.id) &&
        (query === "" || thread.title.toLowerCase().includes(query)),
    )
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, options.limit ?? 50);
}

export interface SpacePullRequests {
  readonly thread: EnvironmentThreadShell;
  readonly pullRequests: ReadonlyArray<ThreadPullRequestLink>;
}

/** Each member's open pull requests. A link with no snapshot yet counts as open. */
export function spacePullRequests(
  members: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<SpacePullRequests> {
  return members.flatMap((thread) => {
    const pullRequests = visibleThreadPullRequests(thread.pullRequests).filter(
      (link) => link.snapshot === null || link.snapshot.state === "open",
    );
    return pullRequests.length === 0 ? [] : [{ thread, pullRequests }];
  });
}

export function spaceQueueCards(
  cards: ReadonlyArray<QueueCard>,
  spaceId: string,
): ReadonlyArray<QueueCard> {
  return cards.filter((card) => card.space_id === spaceId);
}

/** One folder per line; blanks and repeats dropped. */
export function parseFolders(text: string): ReadonlyArray<string> {
  return [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== ""),
    ),
  ];
}

export const IMPORTANCE_LEVELS = [1, 0.75, 0.5, 0.25] as const;
export type ImportanceLevel = (typeof IMPORTANCE_LEVELS)[number];

/** The named level a stored importance shows as; a value between levels takes the nearest. */
export function importanceLevel(importance: number): ImportanceLevel {
  return IMPORTANCE_LEVELS.reduce((best, level) =>
    Math.abs(level - importance) < Math.abs(best - importance) ? level : best,
  );
}

/**
 * A Space's open decisions. The live card list (`cards`, null until it loads) counts as cards
 * change; the Space row's `open_cards` only refreshes with the Space, so it is the fallback.
 */
export function openCardCount(
  space: Pick<Space, "id" | "open_cards">,
  cards: ReadonlyArray<QueueCard> | null,
): number {
  return cards === null ? (space.open_cards ?? 0) : spaceQueueCards(cards, space.id).length;
}

/** What a Space's index row and title pills count: who needs the user and what is running. */
export interface SpaceCounts {
  /** Member threads asking for the user, plus the Space's open decisions. */
  readonly needYou: number;
  readonly running: number;
}

export function spaceCounts(
  members: ReadonlyArray<EnvironmentThreadShell>,
  openCards: number,
  now: string,
): SpaceCounts {
  let attention = 0;
  let running = 0;
  for (const thread of members) {
    const activity = threadActivity(thread, now);
    if (activity === "attention") attention += 1;
    else if (activity === "running") running += 1;
  }
  return { needYou: attention + openCards, running };
}

export interface SpaceSectionGroup {
  readonly section: SpaceSection;
  readonly spaces: ReadonlyArray<Space>;
}

/** Work, then Personal, keeping the list's order inside each; a Space with no section is Work. */
export function spaceSections(spaces: ReadonlyArray<Space>): ReadonlyArray<SpaceSectionGroup> {
  const work = spaces.filter((space) => space.section !== "personal");
  const personal = spaces.filter((space) => space.section === "personal");
  const groups: SpaceSectionGroup[] = [];
  if (work.length > 0) groups.push({ section: "work", spaces: work });
  if (personal.length > 0) groups.push({ section: "personal", spaces: personal });
  return groups;
}

/** The emoji the dialogs offer before the user types their own. */
export const SPACE_EMOJI_PRESETS = [
  "⚔️",
  "💾",
  "🔌",
  "🛠️",
  "🗺️",
  "🎨",
  "📣",
  "🌱",
  "🧪",
  "💼",
] as const;

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

/** The first character of `text` when it is an emoji (flags and ZWJ sequences count as one). */
export function firstEmoji(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed);
  const first = segments[Symbol.iterator]().next().value?.segment;
  return first !== undefined && EMOJI.test(first) ? first : null;
}

/** The thread's latest visible message on one line, for a chat row; null when it has none. */
export function chatPreview(thread: EnvironmentThreadShell): string | null {
  const text = thread.source.latestVisibleMessage?.text;
  if (typeof text !== "string") return null;
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") return null;
  return line.length > 240 ? `${line.slice(0, 240).trimEnd()}…` : line;
}

export function pullRequestTotal(groups: ReadonlyArray<SpacePullRequests>): number {
  return groups.reduce((total, group) => total + group.pullRequests.length, 0);
}
