/* oxlint-disable t3code/no-untranslated-copy -- sample threads for tests and `#/home?fixtures=1`, not app copy */
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  presentThreadShell,
  type EnvironmentThreadShell,
  type PendingSubagentRequest,
} from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { CardRequests } from "./cardRequests.logic";
import type { CardActionResult, CardActions } from "./NeedsYouCard";

const FIXTURE_ENVIRONMENT_ID = EnvironmentId.make("env-fixture");
export const FIXTURE_NOW_MS = Date.parse("2026-12-10T18:00:00.000Z");

const MINUTE_MS = 60_000;
const PROVIDER = ProviderInstanceId.make("claudeAgent");

const PROJECTS: Record<string, string> = {
  "project-workspace": "workspace",
  "project-atelier": "atelier",
  "project-atlas": "atlas-reports",
};

export function fixtureProjectName(projectId: string): string | null {
  return PROJECTS[projectId] ?? null;
}

interface FixtureThreadInput {
  readonly id: string;
  readonly title: string;
  readonly projectId: keyof typeof PROJECTS;
  /** Minutes before now that the thread started waiting. */
  readonly minutesAgo: number;
  readonly status?: OrchestrationV2ThreadShell["status"];
  readonly request?: {
    readonly id: string;
    readonly kind: "command" | "user_input" | "file-change";
    readonly userOnly?: true;
  };
  readonly lastError?: string;
  readonly lastErrorClass?: "usage_limit";
  readonly guestMessages?: number;
  readonly preview?: string;
  readonly parentThreadId?: string;
  readonly archived?: true;
  readonly settled?: true;
  readonly snoozedForMinutes?: number;
  readonly subagentRequest?: PendingSubagentRequest;
  /** The Space group it belongs to (the ids in spaces/fixtures.ts), for the card's emoji. */
  readonly group?: { readonly id: string; readonly name: string };
}

const GROUPS = {
  atlas: { id: "grp-atlas", name: "Atlas" },
  beacon: { id: "grp-beacon", name: "Beacon" },
  roadmap: { id: "grp-roadmap", name: "Roadmap update" },
} as const;

function fixtureShell(input: FixtureThreadInput, nowMs: number): EnvironmentThreadShell {
  const at = (minutesAgo: number) => DateTime.makeUnsafe(nowMs - minutesAgo * MINUTE_MS);
  const since = at(input.minutesAgo);
  const threadId = ThreadId.make(input.id);
  const runId = RunId.make(`${input.id}-run`);
  const status = input.status ?? "running";
  const running = status === "running" || status === "waiting";
  const raw: OrchestrationV2ThreadShell = {
    id: threadId,
    projectId: ProjectId.make(input.projectId),
    title: input.title,
    providerInstanceId: PROVIDER,
    modelSelection: { instanceId: PROVIDER, model: "claude-opus-5-5" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage:
      input.parentThreadId === undefined
        ? { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null }
        : {
            rootThreadId: ThreadId.make(input.parentThreadId),
            parentThreadId: ThreadId.make(input.parentThreadId),
            relationshipToParent: "subagent",
          },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: runId,
    latestRunStartedAt: at(input.minutesAgo + 5),
    ...(running ? {} : { latestRunCompletedAt: since }),
    activeRunId: running ? runId : null,
    status,
    ...(input.lastError === undefined ? {} : { lastError: input.lastError }),
    ...(input.lastErrorClass === undefined ? {} : { lastErrorClass: input.lastErrorClass }),
    pendingRuntimeRequest:
      input.request === undefined
        ? null
        : {
            id: RuntimeRequestId.make(input.request.id),
            kind: input.request.kind,
            createdAt: since,
            blocking: true,
            ...(input.request.userOnly ? { userOnly: true } : {}),
          },
    ...(input.guestMessages === undefined ? {} : { pendingGuestMessageCount: input.guestMessages }),
    latestVisibleMessage:
      input.preview === undefined
        ? null
        : {
            id: MessageId.make(`${input.id}-message`),
            role: "assistant",
            text: input.preview,
            updatedAt: since,
          },
    latestUserMessageAt: at(input.minutesAgo + 6),
    hasActionableProposedPlan: false,
    itemCount: 12,
    visibleItemCount: 12,
    createdAt: at(input.minutesAgo + 60),
    updatedAt: since,
    archivedAt: input.archived ? since : null,
    settledOverride: input.settled ? "settled" : null,
    settledAt: input.settled ? since : null,
    ...(input.snoozedForMinutes === undefined
      ? {}
      : { snoozedUntil: at(-input.snoozedForMinutes), snoozedAt: at(input.minutesAgo - 1) }),
    lastVisitedAt: at(input.minutesAgo + 10),
    deletedAt: null,
    ...(input.group === undefined ? {} : { group: input.group }),
  };
  return presentThreadShell(FIXTURE_ENVIRONMENT_ID, raw, input.subagentRequest ?? null);
}

const NEEDS_YOU_THREADS: ReadonlyArray<FixtureThreadInput> = [
  {
    id: "fx-approval",
    title: "Preview the Beacon adoption report",
    projectId: "project-workspace",
    group: GROUPS.beacon,
    minutesAgo: 4,
    request: { id: "fx-approval-req", kind: "command" },
    preview: "The numbers are ready. I can build a local preview for review.",
  },
  {
    id: "fx-question",
    title: "Atlas dashboard layout",
    projectId: "project-atlas",
    group: GROUPS.atlas,
    minutesAgo: 12,
    request: { id: "fx-question-req", kind: "user_input" },
  },
  {
    id: "fx-multi",
    title: "Roadmap deck: which slides to refresh",
    projectId: "project-workspace",
    group: GROUPS.roadmap,
    minutesAgo: 30,
    request: { id: "fx-multi-req", kind: "user_input" },
  },
  {
    id: "fx-parent",
    title: "Atelier sidebar polish",
    projectId: "project-atelier",
    minutesAgo: 7,
    subagentRequest: "approval",
  },
  {
    id: "fx-secret",
    title: "Connect the Analytics account",
    projectId: "project-workspace",
    minutesAgo: 50,
    request: { id: "fx-secret-req", kind: "user_input", userOnly: true },
  },
  {
    id: "fx-guest",
    title: "Shared thread with Jules",
    projectId: "project-atelier",
    minutesAgo: 90,
    guestMessages: 2,
    status: "idle",
  },
  {
    id: "fx-failed",
    title: "Refresh the Beacon report",
    projectId: "project-workspace",
    group: GROUPS.beacon,
    minutesAgo: 20,
    status: "failed",
    lastError: "Analytics query timed out after 120s.",
  },
  {
    id: "fx-limited",
    title: "Collect highlights for annual review",
    projectId: "project-workspace",
    minutesAgo: 180,
    status: "failed",
    lastError: "Usage limit reached. Resets at 7:00 PM.",
    lastErrorClass: "usage_limit",
  },
];

/** Threads that must stay off Home: done, working, archived, settled, snoozed, and a child. */
const QUIET_THREADS: ReadonlyArray<FixtureThreadInput> = [
  { id: "fx-working", title: "Working thread", projectId: "project-atlas", minutesAgo: 1 },
  {
    id: "fx-done",
    title: "Finished thread",
    projectId: "project-atlas",
    minutesAgo: 2,
    status: "idle",
  },
  {
    id: "fx-archived",
    title: "Archived ask",
    projectId: "project-atlas",
    minutesAgo: 3,
    request: { id: "fx-archived-req", kind: "command" },
    archived: true,
  },
  {
    id: "fx-settled",
    title: "Settled failure",
    projectId: "project-atlas",
    minutesAgo: 5,
    status: "failed",
    lastError: "boom",
    settled: true,
  },
  {
    id: "fx-snoozed",
    title: "Snoozed failure",
    projectId: "project-atlas",
    minutesAgo: 6,
    status: "failed",
    lastError: "boom",
    snoozedForMinutes: 60,
  },
  {
    id: "fx-child",
    title: "Child asking its parent",
    projectId: "project-atelier",
    minutesAgo: 7,
    request: { id: "fx-child-req", kind: "command" },
    parentThreadId: "fx-parent",
  },
];

export function fixtureThreadShells(
  nowMs: number = FIXTURE_NOW_MS,
  options: { readonly includeQuiet?: boolean } = {},
): ReadonlyArray<EnvironmentThreadShell> {
  const inputs = options.includeQuiet
    ? [...NEEDS_YOU_THREADS, ...QUIET_THREADS]
    : NEEDS_YOU_THREADS;
  return inputs.map((input) => fixtureShell(input, nowMs));
}

const ref = (id: string) => ({
  environmentId: FIXTURE_ENVIRONMENT_ID,
  threadId: ThreadId.make(id),
});

export const FIXTURE_KEYS = {
  approval: threadKey(ref("fx-approval")),
  question: threadKey(ref("fx-question")),
  multi: threadKey(ref("fx-multi")),
  parent: threadKey(ref("fx-parent")),
  secret: threadKey(ref("fx-secret")),
  guest: threadKey(ref("fx-guest")),
  failed: threadKey(ref("fx-failed")),
  limited: threadKey(ref("fx-limited")),
} as const;

const FIXTURE_REQUESTS: Record<string, CardRequests> = {
  [FIXTURE_KEYS.approval]: {
    approvals: [
      {
        target: ref("fx-approval"),
        from: null,
        approval: {
          requestId: RuntimeRequestId.make("fx-approval-req"),
          requestKind: "command",
          createdAt: "2026-12-10T17:56:00.000Z",
          detail: "npm run report -- --preview",
          reason: "Builds a local preview of the weekly report for review.",
          responseCapability: "live",
        },
      },
    ],
    questions: [],
  },
  [FIXTURE_KEYS.question]: {
    approvals: [],
    questions: [
      {
        target: ref("fx-question"),
        from: null,
        input: {
          requestId: RuntimeRequestId.make("fx-question-req"),
          createdAt: "2026-12-10T17:48:00.000Z",
          responseCapability: "live",
          dismissible: false,
          questions: [
            {
              id: "layout",
              header: "Layout",
              question: "Which layout should the Atlas traffic chart use?",
              multiSelect: false,
              options: [
                { label: "Stacked bars", description: "One bar per week, web and mobile stacked." },
                { label: "Two lines", description: "Web and mobile as separate lines." },
                { label: "Table only", description: "Skip the chart." },
              ],
            },
          ],
        },
      },
    ],
  },
  [FIXTURE_KEYS.multi]: {
    approvals: [],
    questions: [
      {
        target: ref("fx-multi"),
        from: null,
        input: {
          requestId: RuntimeRequestId.make("fx-multi-req"),
          createdAt: "2026-12-10T17:30:00.000Z",
          responseCapability: "message",
          responseMode: "message",
          dismissible: true,
          questions: [
            {
              id: "slides",
              header: "Slides",
              question: "Which slides should I refresh?",
              multiSelect: true,
              options: [
                { label: "Beacon", description: "Adoption numbers." },
                { label: "Launch Kit", description: "Rollout status." },
                { label: "Editor", description: "Launch dates." },
              ],
            },
            {
              id: "tone",
              header: "Tone",
              question: "How formal should the notes be?",
              multiSelect: false,
              allowCustomAnswer: false,
              options: [
                { label: "Short bullets", description: "One line each." },
                { label: "Full sentences", description: "Speaker notes." },
              ],
            },
          ],
        },
      },
    ],
  },
  [FIXTURE_KEYS.parent]: {
    approvals: [
      {
        target: ref("fx-child"),
        from: "Explore subagent",
        approval: {
          requestId: RuntimeRequestId.make("fx-child-req"),
          requestKind: "file-change",
          createdAt: "2026-12-10T17:53:00.000Z",
          detail: "Edit apps/web/src/components/Sidebar.tsx (+2 lines)",
          responseCapability: "live",
        },
      },
    ],
    questions: [],
  },
  [FIXTURE_KEYS.secret]: { approvals: [], questions: [] },
};

export function fixtureRequests(key: string): CardRequests | null {
  return FIXTURE_REQUESTS[key] ?? null;
}

export type FixtureCall =
  | { readonly type: "approval"; readonly requestId: string; readonly decision: string }
  | { readonly type: "answer"; readonly requestId: string; readonly answers: unknown }
  | { readonly type: "message"; readonly text: string }
  | { readonly type: "snooze"; readonly until: string }
  | { readonly type: "settle" }
  | { readonly type: "open" };

/** Actions that succeed without a server and report each call. */
export function createFixtureActions(
  onCall: (call: FixtureCall) => void,
  options: { readonly fail?: string } = {},
): CardActions {
  const settle = async (call: FixtureCall): Promise<CardActionResult> => {
    onCall(call);
    await Promise.resolve();
    return options.fail === undefined ? { ok: true } : { ok: false, error: options.fail };
  };
  return {
    canOperate: true,
    openThread: () => onCall({ type: "open" }),
    respondToApproval: (approval, decision) =>
      settle({ type: "approval", requestId: approval.approval.requestId, decision }),
    respondToUserInput: (question, answers) =>
      settle({ type: "answer", requestId: question.input.requestId, answers }),
    sendMessage: (text) => settle({ type: "message", text }),
    snooze: (until) => onCall({ type: "snooze", until }),
    settle: () => onCall({ type: "settle" }),
  };
}
