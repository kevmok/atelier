/* oxlint-disable t3code/no-untranslated-copy -- sample Spaces for tests and `?fixtures=1`, not app copy */
import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type ThreadGroup,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { fixtureThreadShells } from "../fixtures";
import { fixtureQueueCards, QUEUE_FIXTURE_IDS } from "../queue/fixtures";
import type { QueueCard } from "../queue/model";
import type { SpacesTransport } from "./api";
import { addDays, centralDate } from "../queue/time.logic";
import { applySpace, type ProjectLogEntry, type Space } from "./model";

const ENVIRONMENT_ID = EnvironmentId.make("env-fixture");
const PROVIDER = ProviderInstanceId.make("claudeAgent");
const MINUTE_MS = 60_000;

export const SPACE_FIXTURE_IDS = {
  atlas: "atlas",
  beacon: "beacon",
  mcp: "launch-kit",
  roadmap: "roadmap-update",
  personal: "workspace",
  suggested: "customer-survey",
  done: "winter-launch",
} as const;

export const SPACE_FIXTURE_THREADS = {
  atlasLead: "sp-atlas-lead",
  atlasQuestion: "fx-question",
  atlasCharts: "sp-atlas-charts",
  atlasFeedback: "sp-atlas-feedback",
  atlasOldLead: "sp-atlas-old-lead",
  atlasSubagent: "sp-atlas-subagent",
  beaconLead: "fx-failed",
  mcpLead: "sp-mcp-lead",
  roadmapNotes: "sp-roadmap-notes",
  loose: "sp-loose",
  looseOther: "sp-loose-other",
} as const;

const GROUPS = {
  atlas: { id: "grp-atlas", name: "Atlas" },
  beacon: { id: "grp-beacon", name: "Beacon" },
  mcp: { id: "grp-mcp", name: "Launch Kit" },
  roadmap: { id: "grp-roadmap", name: "Roadmap update" },
} as const satisfies Record<string, ThreadGroup>;

/** Former leads the overview hides unless they are working or asking. */
export const FIXTURE_FORMER_LEADS: Readonly<Record<string, ReadonlyArray<string>>> = {
  [SPACE_FIXTURE_IDS.atlas]: [SPACE_FIXTURE_THREADS.atlasOldLead],
};

interface ShellInput {
  readonly id: string;
  readonly title: string;
  readonly minutesAgo: number;
  readonly status?: OrchestrationV2ThreadShell["status"];
  readonly group?: ThreadGroup;
  readonly parent?: { readonly id: string; readonly kind: "fork" | "subagent" };
  readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink>;
  readonly preview?: string;
}

function shell(input: ShellInput, nowMs: number): EnvironmentThreadShell {
  const at = (minutesAgo: number) => DateTime.makeUnsafe(nowMs - minutesAgo * MINUTE_MS);
  const threadId = ThreadId.make(input.id);
  const runId = RunId.make(`${input.id}-run`);
  const status = input.status ?? "idle";
  const running = status === "running" || status === "waiting";
  const raw: OrchestrationV2ThreadShell = {
    id: threadId,
    projectId: ProjectId.make("project-workspace"),
    title: input.title,
    providerInstanceId: PROVIDER,
    modelSelection: { instanceId: PROVIDER, model: "claude-opus-5-5" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage:
      input.parent === undefined
        ? { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null }
        : {
            rootThreadId: ThreadId.make(input.parent.id),
            parentThreadId: ThreadId.make(input.parent.id),
            relationshipToParent: input.parent.kind,
          },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: runId,
    latestRunStartedAt: at(input.minutesAgo + 5),
    ...(running ? {} : { latestRunCompletedAt: at(input.minutesAgo) }),
    activeRunId: running ? runId : null,
    status,
    pendingRuntimeRequest: null,
    latestVisibleMessage:
      input.preview === undefined
        ? null
        : {
            id: MessageId.make(`${input.id}-message`),
            role: "assistant",
            text: input.preview,
            updatedAt: at(input.minutesAgo),
          },
    latestUserMessageAt: at(input.minutesAgo + 6),
    hasActionableProposedPlan: false,
    itemCount: 8,
    visibleItemCount: 8,
    createdAt: at(input.minutesAgo + 600),
    updatedAt: at(input.minutesAgo),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    // Visited after the run ended, so a finished run reads as seen, not as news.
    lastVisitedAt: at(Math.max(0, input.minutesAgo - 1)),
    deletedAt: null,
    ...(input.group === undefined ? {} : { group: input.group }),
    ...(input.pullRequests === undefined ? {} : { pullRequests: input.pullRequests }),
  };
  return presentThreadShell(ENVIRONMENT_ID, raw);
}

function pullRequest(
  nowMs: number,
  input: {
    repository: string;
    number: number;
    title: string;
    state?: "open" | "merged";
    additions?: number;
    deletions?: number;
    checksState?: "passing" | "failing" | "pending";
  },
): ThreadPullRequestLink {
  const at = new Date(nowMs - 90 * MINUTE_MS).toISOString();
  return {
    host: "git.example.invalid",
    repository: input.repository,
    number: input.number,
    url: `https://git.example.invalid/${input.repository}/pull/${input.number}`,
    source: "agent",
    linkedAt: at,
    snapshot: {
      state: input.state ?? "open",
      title: input.title,
      headBranch: `branch-${input.number}`,
      baseBranch: "main",
      isDraft: false,
      updatedAt: at,
      syncedAt: at,
      ...(input.additions === undefined ? {} : { additions: input.additions }),
      ...(input.deletions === undefined ? {} : { deletions: input.deletions }),
      ...(input.checksState === undefined ? {} : { checksState: input.checksState }),
    },
    stack: null,
  };
}

/** Threads for the sample Spaces, plus two loose threads the pickers offer. */
export function fixtureSpaceThreads(nowMs: number): ReadonlyArray<EnvironmentThreadShell> {
  const T = SPACE_FIXTURE_THREADS;
  const homeThreads = fixtureThreadShells(nowMs, { includeQuiet: true });
  const fromHome = (id: string, group: ThreadGroup) => {
    const thread = homeThreads.find((candidate) => candidate.id === id)!;
    return { ...thread, group, source: { ...thread.source, group } };
  };
  return [
    shell(
      {
        id: T.atlasLead,
        title: "Atlas traffic report for this week",
        minutesAgo: 2,
        status: "running",
        group: GROUPS.atlas,
        preview: "I’ve classified 60% of web tickets. Next up are the mobile tickets.",
      },
      nowMs,
    ),
    fromHome(T.atlasQuestion, GROUPS.atlas),
    shell(
      {
        id: T.atlasCharts,
        title: "Atlas chart review",
        minutesAgo: 95,
        group: GROUPS.atlas,
        preview: "The chart is ready for review. Taylor asked for weekly totals split by channel.",
        pullRequests: [
          pullRequest(nowMs, {
            repository: "example/atlas-dashboard",
            number: 128,
            title: "Traffic chart with weekly totals",
            additions: 412,
            deletions: 28,
            checksState: "passing",
          }),
          pullRequest(nowMs, {
            repository: "example/atlas-dashboard",
            number: 121,
            title: "Fix the web ticket filter",
            state: "merged",
          }),
        ],
      },
      nowMs,
    ),
    shell(
      {
        id: T.atlasFeedback,
        title: "Dashboard feedback call prep",
        minutesAgo: 240,
        group: GROUPS.atlas,
        parent: { id: T.atlasLead, kind: "fork" },
        preview: "Three questions for the call, ordered by what blocks the mobile report.",
      },
      nowMs,
    ),
    shell(
      {
        id: T.atlasOldLead,
        title: "Atlas traffic report for last week",
        minutesAgo: 60 * 24 * 2,
        group: GROUPS.atlas,
      },
      nowMs,
    ),
    shell(
      {
        id: T.atlasSubagent,
        title: "Classify mobile tickets",
        minutesAgo: 1,
        status: "running",
        parent: { id: T.atlasLead, kind: "subagent" },
      },
      nowMs,
    ),
    fromHome(T.beaconLead, GROUPS.beacon),
    shell(
      {
        id: T.mcpLead,
        title: "Launch Kit weekly report",
        minutesAgo: 6,
        status: "running",
        group: GROUPS.mcp,
      },
      nowMs,
    ),
    shell(
      { id: T.roadmapNotes, title: "Roadmap deck notes", minutesAgo: 300, group: GROUPS.roadmap },
      nowMs,
    ),
    shell({ id: T.loose, title: "Customer interview outline", minutesAgo: 30 }, nowMs),
    shell({ id: T.looseOther, title: "Pricing survey notes", minutesAgo: 400 }, nowMs),
  ];
}

const EMPTY_DETAILS = {
  status: "active",
  role: null,
  led_by: null,
  goal: null,
  next_step: null,
  next_who: null,
  due: null,
  due_what: null,
  links: [],
  checked_at: null,
} as const satisfies Partial<Space>;

export function fixtureSpaces(nowMs: number): ReadonlyArray<Space> {
  const day = (days: number) => addDays(centralDate(nowMs), days);
  const at = (minutesAgo: number) => new Date(nowMs - minutesAgo * MINUTE_MS).toISOString();
  const space = (input: Partial<Space> & Pick<Space, "id" | "name" | "importance">): Space => ({
    ...EMPTY_DETAILS,
    emoji: null,
    section: null,
    group_id: null,
    lead_thread_id: null,
    folders: [],
    catchup: null,
    catchup_at: null,
    created_at: at(60 * 24 * 7),
    updated_at: at(30),
    open_cards: 0,
    ...input,
  });
  return [
    space({
      id: SPACE_FIXTURE_IDS.atlas,
      name: "Atlas",
      emoji: "💾",
      section: "work",
      importance: 0.9,
      group_id: GROUPS.atlas.id,
      lead_thread_id: SPACE_FIXTURE_THREADS.atlasLead,
      folders: ["/demo/atlas/reports", "/demo/atlas/notes"],
      catchup:
        "The weekly report needs a decision on chart layout. Web tickets are 60% complete. The mobile team still owes us a traffic export.",
      catchup_at: at(40),
      open_cards: 2,
      role: "lead",
      goal: "One weekly report the whole team reads",
      next_step: "Choose the chart layout for the weekly report",
      due: day(3),
      due_what: "Taylor presents it",
      links: [
        { url: "https://linear.app/example/project/atlas-reports-0a1b2c3d", label: null },
        { url: "https://www.notion.so/example/Atlas-plan-1234", label: "Atlas plan" },
        { url: "https://example.slack.com/archives/C0ATLAS01", label: "#atlas" },
      ],
      checked_at: at(20),
    }),
    space({
      id: SPACE_FIXTURE_IDS.beacon,
      name: "Beacon",
      emoji: "🛠️",
      section: "work",
      catchup: "The analytics export timed out. A retry is queued for this afternoon.",
      catchup_at: at(25),
      role: "helping",
      led_by: "Robin",
      next_step: "Send the export file",
      next_who: "Robin",
      importance: 0.8,
      group_id: GROUPS.beacon.id,
      lead_thread_id: SPACE_FIXTURE_THREADS.beaconLead,
      open_cards: 1,
    }),
    space({
      id: SPACE_FIXTURE_IDS.mcp,
      name: "Launch Kit",
      emoji: "🔌",
      section: "work",
      catchup: "The launch checklist is almost done. Two teams still need to review it.",
      catchup_at: at(12),
      importance: 0.7,
      group_id: GROUPS.mcp.id,
      lead_thread_id: SPACE_FIXTURE_THREADS.mcpLead,
    }),
    space({
      id: SPACE_FIXTURE_IDS.roadmap,
      name: "Roadmap update",
      emoji: "🗺️",
      section: "work",
      status: "ongoing",
      importance: 0.5,
      group_id: GROUPS.roadmap!.id,
    }),
    space({
      id: SPACE_FIXTURE_IDS.personal,
      name: "Workspace",
      emoji: "🎨",
      section: "personal",
      importance: 0.3,
    }),
    space({
      id: SPACE_FIXTURE_IDS.suggested,
      name: "Customer survey",
      emoji: "🧪",
      status: "suggested",
      role: "helping",
      led_by: "Sky",
      catchup:
        "Sky's plan asks you to pick the five customers to ask, and you commented on it today.",
      catchup_at: at(60),
      importance: 0.5,
      due: day(6),
      due_what: "Five customers picked",
      links: [{ url: "https://www.notion.so/example/Survey-plan-5678", label: "Survey plan" }],
    }),
    space({
      id: SPACE_FIXTURE_IDS.done,
      name: "Winter launch",
      emoji: "🌱",
      status: "done",
      importance: 0.2,
    }),
  ];
}

/** What changed on a sample project, newest first. */
export function fixtureProjectLog(spaceId: string, nowMs: number): ReadonlyArray<ProjectLogEntry> {
  if (spaceId !== SPACE_FIXTURE_IDS.atlas) return [];
  const entry = (
    id: number,
    minutesAgo: number,
    rest: Pick<ProjectLogEntry, "by" | "what" | "text"> & { readonly url?: string },
  ): ProjectLogEntry => ({
    id,
    at: new Date(nowMs - minutesAgo * MINUTE_MS).toISOString(),
    url: null,
    ...rest,
  });
  return [
    entry(4, 20, {
      by: "agent",
      what: "note",
      text: "Created DEMO-12: Choose the chart layout",
      url: "https://linear.app/example/issue/DEMO-12",
    }),
    entry(3, 21, {
      by: "agent",
      what: "next",
      text: "Choose the chart layout for the weekly report",
    }),
    entry(2, 22, {
      by: "agent",
      what: "date",
      text: `${addDays(centralDate(nowMs), 3)}: Taylor presents it`,
    }),
    entry(1, 90, { by: "user", what: "done", text: "Collect the web tickets" }),
  ];
}

/** Home's sample cards, two of them filed under Atlas and one under Beacon. */
export function fixtureSpaceCards(nowMs: number): ReadonlyArray<QueueCard> {
  const spaceOf: Record<string, string> = {
    [QUEUE_FIXTURE_IDS.ask]: SPACE_FIXTURE_IDS.atlas,
    [QUEUE_FIXTURE_IDS.meeting]: SPACE_FIXTURE_IDS.atlas,
    [QUEUE_FIXTURE_IDS.agent]: SPACE_FIXTURE_IDS.beacon,
  };
  return fixtureQueueCards(nowMs).map((card) => ({ ...card, space_id: spaceOf[card.id] ?? null }));
}

export type SpacesFixtureCall =
  | { readonly type: "create"; readonly body: unknown }
  | { readonly type: "patch"; readonly id: string; readonly body: unknown }
  | { readonly type: "remove"; readonly id: string };

/** An in-memory queue for Spaces: writes change its copy and answer like the server. */
export function createMemorySpacesTransport(
  spaces: ReadonlyArray<Space>,
  onCall: (call: SpacesFixtureCall) => void = () => {},
): SpacesTransport {
  let current = spaces;
  const slug = (name: string) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "space";
  return {
    list: () => Promise.resolve(current),
    create: (draft) => {
      onCall({ type: "create", body: draft });
      const at = new Date().toISOString();
      const space: Space = {
        ...EMPTY_DETAILS,
        id: slug(draft.name),
        name: draft.name,
        emoji: draft.emoji ?? null,
        section: draft.section ?? null,
        group_id: draft.group_id,
        lead_thread_id: draft.lead_thread_id,
        folders: draft.folders,
        importance: draft.importance,
        catchup: null,
        catchup_at: null,
        created_at: at,
        updated_at: at,
        open_cards: null,
      };
      current = applySpace(current, space);
      return Promise.resolve(space);
    },
    patch: (id, patch) => {
      onCall({ type: "patch", id, body: patch });
      const existing = current.find((space) => space.id === id);
      if (!existing) return Promise.reject(new Error(`No Space ${id}`));
      const { add_links = [], remove_links = [], finished, ...fields } = patch;
      const gone = new Set([...add_links, ...remove_links].map(({ url }) => url));
      const next: Space = {
        ...existing,
        ...(finished === undefined
          ? {}
          : { next_step: null, next_who: null, due: null, due_what: null }),
        ...fields,
        links: [...existing.links.filter(({ url }) => !gone.has(url)), ...add_links],
        open_cards: null,
        updated_at: new Date().toISOString(),
      };
      current = applySpace(current, next);
      return Promise.resolve(next);
    },
    remove: (id) => {
      onCall({ type: "remove", id });
      current = current.filter((space) => space.id !== id);
      return Promise.resolve();
    },
  };
}
