// Starts a T3 thread with its first message, the way the composer's new-thread send does:
// `threadEnvironment.startTurn` with `bootstrap.createThread`, which the client runtime sends as
// one `orchestration.launchThread` request (packages/client-runtime/src/operations/commands.ts).

import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  ProjectId,
  type ModelSelection,
  type ScopedThreadRef,
  type ThreadGroup,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT, useMessages } from "gt-react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { newMessageId, newThreadId } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readProject } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { prepareLeadAttachments, type LeadAttachment } from "../spaces/leadMessage";
import { buildLaunchCommand, defaultModelSelection, type StickyModel } from "./launch.logic";
import type { WorkProject } from "./work.logic";

export interface LaunchInput {
  readonly project: WorkProject;
  /** Null starts with the model T3 gives a new thread in that project. */
  readonly modelSelection: ModelSelection | null;
  readonly group: ThreadGroup | null;
  readonly text: string;
  /** Seeds the generated title. */
  readonly title: string;
  readonly attachments?: ReadonlyArray<LeadAttachment>;
}

export type LaunchResult =
  | { readonly ok: true; readonly ref: ScopedThreadRef }
  | { readonly ok: false; readonly error: string | null };

function readStickyModel(): StickyModel {
  const state = useComposerDraftStore.getState();
  return { provider: state.stickyActiveProvider, byProvider: state.stickyModelSelectionByProvider };
}

/** Launches real threads. Only the live work world uses it. */
export function useLiveThreadLauncher(): (input: LaunchInput) => Promise<LaunchResult> {
  const gt = useGT();
  const resolve = useMessages();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return async (input) => {
    const environmentId = EnvironmentId.make(input.project.environmentId);
    const projectId = ProjectId.make(input.project.id);
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return { ok: false, error: gt`This connection can't start threads in that project.` };
    }
    const settings = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
    const providers =
      appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)) ?? [];
    const project = readProject({ environmentId, projectId });
    const modelSelection =
      input.modelSelection ??
      defaultModelSelection({
        settings,
        providers,
        projectId,
        project,
        sticky: readStickyModel(),
        now: Date.now(),
      });
    if (modelSelection === null) {
      return { ok: false, error: gt`No provider is ready in that project. Set one up first.` };
    }
    const runtimeMode = settings
      ? resolveProjectSettings(settings, projectId, project).settings.defaultRuntimeMode
      : DEFAULT_RUNTIME_MODE;
    let attachments: Awaited<ReturnType<typeof prepareLeadAttachments>>;
    try {
      attachments = await prepareLeadAttachments(environmentId, input.attachments ?? []);
    } catch (cause) {
      return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
    }
    const threadId = newThreadId();
    const result = await startTurn(
      buildLaunchCommand({
        environmentId,
        projectId,
        threadId,
        messageId: newMessageId(),
        text: input.text,
        title: input.title,
        modelSelection,
        runtimeMode,
        group: input.group,
        attachments,
        createdAt: new Date().toISOString(),
      }),
    );
    if (result._tag === "Success") return { ok: true, ref: { environmentId, threadId } };
    if (isAtomCommandInterrupted(result)) return { ok: false, error: null };
    return {
      ok: false,
      error:
        thrownErrorMessage(squashAtomCommandFailure(result), resolve) ??
        gt`Couldn't start the thread.`,
    };
  };
}
