import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadGroup } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { toastManager } from "../../components/ui/toast";
import { randomUUID } from "../../lib/utils";
import { QueueRequestError } from "../queue/api";
import type { Space, SpacePatch, SpaceSection } from "./model";
import { sameThreadGroup, spaceGroup, spaceGroupName } from "./spaces.logic";
import { dropSpace, storeSpace } from "./store";
import type { SpacesWorld } from "./world";

const isQueueRequestError = Schema.is(QueueRequestError);

export interface NewSpaceInput {
  readonly name: string;
  readonly emoji: string | null;
  readonly section: SpaceSection;
  readonly lead: EnvironmentThreadShell | null;
  readonly folders: ReadonlyArray<string>;
  readonly importance: number;
}

export interface SpaceEdit {
  readonly name: string;
  readonly folders: ReadonlyArray<string>;
  /** Sent only when they change, so an older queue that lacks them still saves the rest. */
  readonly importance?: number;
  readonly emoji?: string | null;
  readonly section?: SpaceSection;
  /** The project's own fields the user changed. */
  readonly details?: SpacePatch;
}

/**
 * Space management: the queue row and the T3 group change together. The queue write goes first,
 * so a failed group change leaves a Space whose lead still shows (as outside the group).
 *
 * A thread is in one Space at a time: when another Space's lead joins or leads this one, that
 * Space's lead is cleared, so its composer stops messaging a thread that now belongs here.
 */
export function useSpaceOperations(world: SpacesWorld) {
  const gt = useGT();
  const fail = (title: string, cause: unknown) => {
    toastManager.add({
      type: "error",
      title,
      description:
        isQueueRequestError(cause) && !cause.reachable
          ? gt`The queue server isn't reachable.`
          : isQueueRequestError(cause) && cause.status === 409
            ? gt`A project with that name already exists.`
            : cause instanceof Error
              ? cause.message
              : String(cause),
    });
  };

  const patch = async (space: Space, changes: SpacePatch, title: string) => {
    try {
      const next = await world.transport.patch(space.id, changes);
      storeSpace(world.store, next);
      return next;
    } catch (cause) {
      fail(title, cause);
      return null;
    }
  };

  /** The Space's group, creating one first when the Space has none yet. */
  const ensureGroup = async (space: Space) => {
    const group = spaceGroup(space);
    if (group !== null) return { space, group };
    const next = await patch(space, { group_id: randomUUID() }, gt`Couldn't update the project`);
    if (next === null) return null;
    return { space: next, group: spaceGroup(next)! };
  };

  /** The shell as the view has it now: a thread picked earlier may have changed group since. */
  const fresh = (thread: EnvironmentThreadShell) =>
    world.threads.find(
      (candidate) => candidate.environmentId === thread.environmentId && candidate.id === thread.id,
    ) ?? thread;

  /**
   * Moves threads into `group`, skipping those already in it: the server checks `expectedGroup`
   * before its same-group no-op, so resending one that moved would fail. Returns whether all
   * moved, and the threads now in the group.
   */
  const join = async (group: ThreadGroup, threads: ReadonlyArray<EnvironmentThreadShell>) => {
    const current = threads.map(fresh);
    const changes = current
      .filter((thread) => !sameThreadGroup(thread.group, group))
      .map((thread) => ({ thread, group }));
    const failed = changes.length === 0 ? [] : await world.setGroups(changes);
    const failedThreads = new Set(failed.map((change) => change.thread));
    return {
      ok: failed.length === 0,
      joined: current.filter((thread) => !failedThreads.has(thread)),
    };
  };

  /** Clears the lead of every other Space that `threads` led; false if a clear failed. */
  const releaseLeads = async (spaceId: string, threads: ReadonlyArray<EnvironmentThreadShell>) => {
    const ids = new Set<string>(threads.map((thread) => thread.id));
    const sources = world.spaces.filter(
      (other) =>
        other.id !== spaceId && other.lead_thread_id !== null && ids.has(other.lead_thread_id),
    );
    const results = await Promise.all(
      sources.map((source) =>
        patch(
          source,
          { lead_thread_id: null },
          gt`Couldn't clear the lead of ${{ name: source.name }}`,
        ),
      ),
    );
    return results.every((result) => result !== null);
  };

  /** Makes one change and says so, with Undo. */
  const change = async (space: Space, changes: SpacePatch, title: string, undo: SpacePatch) => {
    if ((await patch(space, changes, gt`Couldn't update the project`)) === null) return;
    const toastId = toastManager.add({
      type: "success",
      title,
      description: space.name,
      timeout: 8000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          void patch(space, undo, gt`Couldn't update the project`);
        },
      },
    });
  };

  return {
    /** The next step is done. Agents look for the one after it. */
    finishStep: (space: Space) =>
      change(space, { finished: "user" }, gt`Step done`, {
        next_step: space.next_step,
        next_who: space.next_who,
        due: space.due,
        due_what: space.due_what,
      }),

    /** The user's answer to "is this yours?". A no is kept, so no agent asks again. */
    confirm: (space: Space, yours: boolean) =>
      change(
        space,
        { status: yours ? "active" : "dropped" },
        yours ? gt`Added to your projects` : gt`Won't be suggested again`,
        { status: "suggested" },
      ),

    create: async (input: NewSpaceInput): Promise<Space | null> => {
      const name = input.name.trim();
      const group = { id: randomUUID(), name: spaceGroupName(name) };
      let space: Space;
      try {
        space = await world.transport.create({
          name,
          emoji: input.emoji,
          section: input.section,
          group_id: group.id,
          lead_thread_id: input.lead?.id ?? null,
          folders: input.folders,
          importance: input.importance,
        });
      } catch (cause) {
        fail(gt`Couldn't create the project`, cause);
        return null;
      }
      storeSpace(world.store, space);
      if (input.lead !== null) {
        await join(group, [input.lead]);
        // The new Space leads it now, whether or not the group change went through.
        await releaseLeads(space.id, [input.lead]);
      }
      return space;
    },

    addThreads: async (space: Space, threads: ReadonlyArray<EnvironmentThreadShell>) => {
      if (threads.length === 0) return true;
      const target = await ensureGroup(space);
      if (target === null) return false;
      const { ok, joined } = await join(target.group, threads);
      const released = await releaseLeads(space.id, joined);
      return ok && released;
    },

    remove: async (thread: EnvironmentThreadShell) =>
      (await world.setGroups([{ thread: fresh(thread), group: null }])).length === 0,

    /** The new lead joins the group if it is outside; the old lead stays as a member. */
    setLead: async (space: Space, thread: EnvironmentThreadShell) => {
      if (space.lead_thread_id === thread.id) return true;
      const next = await patch(space, { lead_thread_id: thread.id }, gt`Couldn't change the lead`);
      if (next === null) return false;
      world.recordLeadChange(space.id, space.lead_thread_id, thread.id);
      const released = await releaseLeads(space.id, [thread]);
      if (space.group_id !== null && thread.group?.id === space.group_id) return released;
      const target = await ensureGroup(next);
      if (target === null) return false;
      const { ok } = await join(target.group, [thread]);
      return ok && released;
    },

    /**
     * A new name renames the T3 group on every member, archived ones too, as T3's rename does.
     * Each member is compared with the saved name, so Save again retries any a failure skipped.
     */
    edit: async (space: Space, edit: SpaceEdit) => {
      const name = edit.name.trim();
      const next = await patch(
        space,
        {
          name,
          folders: edit.folders,
          ...(edit.importance === undefined ? {} : { importance: edit.importance }),
          ...(edit.emoji === undefined ? {} : { emoji: edit.emoji }),
          ...(edit.section === undefined ? {} : { section: edit.section }),
          ...edit.details,
        },
        gt`Couldn't save the project`,
      );
      if (next === null) return false;
      const group = spaceGroup(next);
      if (group === null) return true;
      const stale = world.threads.filter(
        (thread) => thread.group?.id === group.id && thread.group.name !== group.name,
      );
      if (stale.length === 0) return true;
      return (await world.setGroups(stale.map((thread) => ({ thread, group })))).length === 0;
    },

    /** Only the queue row goes; the threads keep their T3 group, which T3 can ungroup. */
    delete: async (space: Space) => {
      try {
        await world.transport.remove(space.id);
      } catch (cause) {
        fail(gt`Couldn't delete the project`, cause);
        return false;
      }
      dropSpace(world.store, space.id);
      return true;
    },
  };
}
