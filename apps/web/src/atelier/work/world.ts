// Everything "Work on this" and quick capture read and do, from the running app or from fixtures.
// The dialogs take a `WorkWorld`, so `?fixtures=1`, the tests and the app share one code path.

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type ModelSelection,
  type ScopedThreadRef,
  type ThreadGroup,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { createContext, use, type ComponentType } from "react";
import { useStore } from "zustand";

import { randomUUID } from "../../lib/utils";
import { readThreadShell, useProjects, useQuietThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { readEnvironmentScope } from "../../state/session";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useThreadMessageSender } from "../LiveNeedsYouCard";
import type { CardActionResult } from "../NeedsYouCard";
import { useLiveQueueStore } from "../queue/liveQueue";
import type { QueueCard } from "../queue/model";
import { applyCard } from "../queue/store";
import { spacesApi } from "../spaces/api";
import type { Space } from "../spaces/model";
import { spaceGroup } from "../spaces/spaces.logic";
import { storeSpace, useLiveSpacesStore } from "../spaces/store";
import { workQueueApi, type WorkQueue } from "./api";
import { useLiveThreadLauncher, type LaunchInput, type LaunchResult } from "./launcher";
import { LiveModelField } from "./LiveModelField";
import { projectKey, type WorkProject } from "./work.logic";

export interface ModelFieldProps {
  readonly project: WorkProject;
  /** Null shows, and launches with, the model T3 gives a new thread in the project. */
  readonly value: ModelSelection | null;
  readonly onChange: (selection: ModelSelection) => void;
  readonly disabled?: boolean;
}

export interface WorkWorld {
  readonly fixtures: boolean;
  readonly primaryEnvironmentId?: string | null;
  readonly projects: ReadonlyArray<WorkProject>;
  readonly spaces: ReadonlyArray<Space>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** The provider and model picker; the live one is T3's own. */
  readonly ModelField: ComponentType<ModelFieldProps>;
  /** The Space's thread group, giving it one first when it has none. */
  readonly groupFor: (space: Space) => Promise<ThreadGroup | null>;
  readonly launch: (input: LaunchInput) => Promise<LaunchResult>;
  /** Queued after the thread's current run, like the composer's queue. */
  readonly send: (thread: EnvironmentThreadShell, text: string) => Promise<CardActionResult>;
  readonly queue: WorkQueue;
  /** A card the queue sent back, shown at once instead of after its SSE event. */
  readonly cardChanged: (card: QueueCard) => void;
  readonly openThread: (ref: ScopedThreadRef) => void;
}

const WorkWorldContext = createContext<WorkWorld | null>(null);

/** Tests and fixture pages hand the dialogs their world through this. */
export const WorkWorldProvider = WorkWorldContext.Provider;

/** A world set by a provider, or null for the running app's. */
export function useProvidedWorkWorld(): WorkWorld | null {
  return use(WorkWorldContext);
}

export { useFixtureRoute } from "../useFixtureRoute";

export function toWorkProject(project: ReturnType<typeof useProjects>[number]): WorkProject {
  return {
    key: projectKey(project.environmentId, project.id),
    environmentId: project.environmentId,
    id: project.id,
    title: project.title,
    workspaceRoot: project.workspaceRoot,
  };
}

/** The Space's thread group. One without a group gets it first, like when threads are added. */
export async function groupForSpace(
  store: ReturnType<typeof useLiveSpacesStore>,
  space: Space,
): Promise<ThreadGroup | null> {
  const group = spaceGroup(space);
  if (group !== null) return group;
  const next = await spacesApi.patch(space.id, { group_id: randomUUID() });
  storeSpace(store, next);
  return spaceGroup(next);
}

/** The user's projects, Spaces and threads; launches and sends are real. */
export function useLiveWorkWorld(): WorkWorld {
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const threads = useQuietThreadShells();
  const spacesStore = useLiveSpacesStore();
  const spaces = useStore(spacesStore, (state) => state.spaces);
  const queueStore = useLiveQueueStore();
  const launch = useLiveThreadLauncher();
  const sendThreadMessage = useThreadMessageSender();
  return {
    fixtures: false,
    primaryEnvironmentId,
    projects: projects.filter((project) => project.archivedAt == null).map(toWorkProject),
    spaces,
    threads,
    ModelField: LiveModelField,
    groupFor: (space) => groupForSpace(spacesStore, space),
    launch,
    send: async (thread, text) => {
      const ref = { environmentId: thread.environmentId, threadId: thread.id };
      if (!readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)) {
        return { ok: false, error: gt`This connection can't send messages to that thread.` };
      }
      return sendThreadMessage(ref, readThreadShell(ref) ?? thread, text);
    },
    queue: workQueueApi,
    cardChanged: (card) => applyCard(queueStore, card),
    openThread: (ref) =>
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
  };
}

export type WorkFixtureCall =
  | {
      readonly type: "launch";
      readonly projectKey: string;
      readonly model: string | null;
      readonly group: string | null;
      readonly text: string;
      readonly title: string;
    }
  | { readonly type: "send"; readonly threadId: string; readonly text: string }
  | { readonly type: "open-thread"; readonly threadId: string };

/** Sample data whose launches and sends only report the call; nothing leaves the page. */
export function createFixtureWorkWorld(input: {
  readonly projects: ReadonlyArray<WorkProject>;
  readonly spaces: ReadonlyArray<Space>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly ModelField: ComponentType<ModelFieldProps>;
  readonly queue: WorkQueue;
  readonly onCall?: (call: WorkFixtureCall) => void;
  readonly cardChanged?: (card: QueueCard) => void;
}): WorkWorld {
  const onCall = input.onCall ?? (() => {});
  let launched = 0;
  return {
    fixtures: true,
    projects: input.projects,
    spaces: input.spaces,
    threads: input.threads,
    ModelField: input.ModelField,
    groupFor: async (space) => spaceGroup(space),
    launch: async (launch) => {
      onCall({
        type: "launch",
        projectKey: launch.project.key,
        model: launch.modelSelection?.model ?? null,
        group: launch.group?.id ?? null,
        text: launch.text,
        title: launch.title,
      });
      launched += 1;
      return {
        ok: true,
        ref: {
          environmentId: EnvironmentId.make(launch.project.environmentId),
          threadId: ThreadId.make(`fx-launched-${launched}`),
        },
      };
    },
    send: async (thread, text) => {
      onCall({ type: "send", threadId: thread.id, text });
      return { ok: true };
    },
    queue: input.queue,
    cardChanged: input.cardChanged ?? (() => {}),
    openThread: (ref) => onCall({ type: "open-thread", threadId: ref.threadId }),
  };
}
