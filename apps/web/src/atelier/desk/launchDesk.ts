// Starts the Desk thread. Like work/launcher.ts's useLiveThreadLauncher (same model choice, same
// one-request `orchestration.launchThread`), but without a title seed: a seed equal to the title
// tells the server to replace it with a generated one, and Desk keeps the name "Desk".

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
import type { LaunchResult } from "../work/launcher";
import { buildLaunchCommand, defaultModelSelection } from "../work/launch.logic";
import type { WorkProject } from "../work/work.logic";

/** Launches the Desk thread in `project` with `text` as its first message. */
export function useDeskLauncher(): (project: WorkProject, text: string) => Promise<LaunchResult> {
  const gt = useGT();
  const resolve = useMessages();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return async (target, text) => {
    const environmentId = EnvironmentId.make(target.environmentId);
    const projectId = ProjectId.make(target.id);
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return { ok: false, error: gt`This connection can't start threads in that project.` };
    }
    const settings = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
    const providers =
      appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)) ?? [];
    const project = readProject({ environmentId, projectId });
    const draftState = useComposerDraftStore.getState();
    const modelSelection = defaultModelSelection({
      settings,
      providers,
      projectId,
      project,
      sticky: {
        provider: draftState.stickyActiveProvider,
        byProvider: draftState.stickyModelSelectionByProvider,
      },
      now: Date.now(),
    });
    if (modelSelection === null) {
      return { ok: false, error: gt`No provider is ready in that project. Set one up first.` };
    }
    const runtimeMode = settings
      ? resolveProjectSettings(settings, projectId, project).settings.defaultRuntimeMode
      : DEFAULT_RUNTIME_MODE;
    const threadId = newThreadId();
    const command = buildLaunchCommand({
      environmentId,
      projectId,
      threadId,
      messageId: newMessageId(),
      text,
      title: gt({ context: "name of the user's assistant thread" })`Desk`,
      modelSelection,
      runtimeMode,
      group: null,
      createdAt: new Date().toISOString(),
    });
    const { titleSeed: _seed, ...input } = command.input;
    const result = await startTurn({ environmentId: command.environmentId, input });
    if (result._tag === "Success") return { ok: true, ref: { environmentId, threadId } };
    if (isAtomCommandInterrupted(result)) return { ok: false, error: null };
    return {
      ok: false,
      error:
        thrownErrorMessage(squashAtomCommandFailure(result), resolve) ?? gt`Couldn't start Desk.`,
    };
  };
}
