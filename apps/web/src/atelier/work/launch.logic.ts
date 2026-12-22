// The pure half of the launcher: the model a new thread starts with, and the one `startTurn`
// input that creates a thread and sends its first message (`orchestration.launchThread`).

import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  RuntimeMode,
  ServerProvider,
  ServerSettings,
  ThreadGroup,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";

export type ProjectDefaults = Parameters<typeof resolveProjectSettings>[2];

export interface StickyModel {
  readonly provider: ProviderInstanceId | null;
  readonly byProvider: Partial<Record<ProviderInstanceId, ModelSelection>>;
}

/**
 * The model a new thread in `project` starts with, in useHandleNewThread's order: the project's
 * configured default, else the composer's last-used model, else the first ready provider's
 * default; then the usage-limit fallback when that one is out.
 */
export function defaultModelSelection(input: {
  readonly settings: ServerSettings | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly projectId: ProjectId;
  /** The project's own (legacy) defaults, read under the machine's per-project settings. */
  readonly project: ProjectDefaults;
  readonly sticky: StickyModel;
  readonly now: number;
}): ModelSelection | null {
  const { settings, providers, projectId } = input;
  const configured = settings
    ? (resolveProjectSettings(settings, projectId, input.project).settings.defaultModelSelection ??
      null)
    : null;
  const sticky =
    input.sticky.provider === null
      ? null
      : (input.sticky.byProvider[input.sticky.provider] ?? null);
  const base =
    configured ??
    sticky ??
    (settings ? resolveProjectDefaultProviderModelSelection(providers, settings, projectId) : null);
  return resolveNewThreadModelSelection({
    defaultSelection: base,
    fallbackSelection: settings?.fallbackModelSelection ?? null,
    providers,
    ...(settings ? { settings } : {}),
    projectId,
    now: input.now,
  }).selection;
}

/** The `startTurn` input that creates the thread and sends its first message in one request. */
export function buildLaunchCommand(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: StartThreadTurnInput["threadId"];
  readonly messageId: StartThreadTurnInput["message"]["messageId"];
  readonly text: string;
  readonly title: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly group: ThreadGroup | null;
  readonly attachments?: StartThreadTurnInput["message"]["attachments"];
  readonly createdAt: string;
}): { readonly environmentId: EnvironmentId; readonly input: StartThreadTurnInput } {
  return {
    environmentId: input.environmentId,
    input: {
      threadId: input.threadId,
      message: {
        messageId: input.messageId,
        role: "user",
        text: input.text,
        attachments: input.attachments ?? [],
      },
      modelSelection: input.modelSelection,
      titleSeed: input.title,
      runtimeMode: input.runtimeMode,
      interactionMode: "default",
      bootstrap: {
        createThread: {
          projectId: input.projectId,
          title: input.title,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode,
          interactionMode: "default",
          // The project's own checkout, like a local new thread; no worktree is prepared.
          branch: null,
          worktreePath: null,
          createdAt: input.createdAt,
          ...(input.group === null ? {} : { group: input.group }),
        },
      },
      createdAt: input.createdAt,
    },
  };
}
