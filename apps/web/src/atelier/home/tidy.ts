// Keeps the list of open chats short. An agent that swept the user's work says in the briefing
// which loose chats belong to a project and which chats are finished. T3 stops an agent from
// changing a chat with more access than its own, so the app does it, and nothing else: it groups a
// chat that has no group, and settles one that is idle and untouched since the agent read it.

import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import { ThreadId, type EnvironmentId, type ThreadGroup } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readThreadShells, waitForThreadShell } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { storageKeyFor } from "../profile";
import { spacesApi } from "../spaces/api";
import type { Space } from "../spaces/model";
import { spaceGroup } from "../spaces/spaces.logic";
import type { ChatMove, FinishedChat, Sweep } from "./sweep.logic";

const Filed = Schema.Array(Schema.String);
const filedKey = storageKeyFor("atelier:filed-chats");
const FILED_LIMIT = 300;
const SHELL_WAIT_MS = 10_000;

export interface FiledChat {
  readonly thread: EnvironmentThreadShell;
  readonly group: ThreadGroup;
}
export interface TidiedChats {
  readonly filed: ReadonlyArray<FiledChat>;
  readonly settled: ReadonlyArray<EnvironmentThreadShell>;
}

/** The moves that may happen. A chat filed once stays where the user has put it since. */
export function chatsToFile(
  moves: ReadonlyArray<ChatMove>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  spaces: ReadonlyArray<Pick<Space, "id" | "name" | "group_id" | "status">>,
  filed: ReadonlySet<string>,
): ReadonlyArray<FiledChat> {
  return moves.flatMap(({ thread_id, project_id }) => {
    const thread = threads.find(({ id }) => id === thread_id);
    const space = spaces.find(({ id }) => id === project_id);
    const group = space && spaceGroup(space);
    if (!thread || !group || filed.has(thread_id)) return [];
    if (thread.group || thread.archivedAt !== null || thread.deletedAt !== null) return [];
    if (space.status === "suggested" || space.status === "dropped") return [];
    return [{ thread, group }];
  });
}

/** The finished chats that may be settled: idle, not kept by the user, and unchanged since. */
export function chatsToSettle(
  finished: ReadonlyArray<FinishedChat>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  return finished.flatMap(({ thread_id, at }) => {
    const thread = threads.find(({ id }) => id === thread_id);
    if (!thread || thread.archivedAt !== null || thread.deletedAt !== null) return [];
    // "active" means the user reopened it, so it is theirs to settle.
    if (thread.settledOverride !== null || thread.autoSettleDisabledAt != null) return [];
    if (thread.pinnedAt != null || thread.snoozedUntil != null) return [];
    if (resolveThreadListRowStatus(thread) !== "ready") return [];
    if (thread.pendingBackgroundTasks.length > 0) return [];
    const read = Date.parse(at);
    const newer = [
      thread.latestUserMessageAt,
      thread.latestRun?.requestedAt,
      thread.latestRun?.completedAt,
      thread.lastVisitedAt,
    ].some((time) => time != null && Date.parse(time) > read);
    return newer ? [] : [thread];
  });
}

async function setGroup({ thread, group }: FiledChat, undo = false) {
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.setGroup,
    {
      environmentId: thread.environmentId,
      input: undo
        ? { threadId: thread.id, group: null, expectedGroup: group }
        : { threadId: thread.id, group, expectedGroup: null },
    },
    { reportFailure: false },
  );
  return result._tag === "Success";
}

async function settle({ environmentId, id }: EnvironmentThreadShell) {
  const target = { environmentId, input: { threadId: id } };
  const result = await runAtomCommand(appAtomRegistry, threadEnvironment.settle, target, {
    reportFailure: false,
  });
  return result._tag === "Success";
}

async function reopen({ environmentId, id }: EnvironmentThreadShell) {
  const target = { environmentId, input: { threadId: id, reason: "user" as const } };
  const result = await runAtomCommand(appAtomRegistry, threadEnvironment.unsettle, target, {
    reportFailure: false,
  });
  return result._tag === "Success";
}

/** Keeps the items `act` succeeded on. A failed one is asked for again in the next briefing. */
async function done<A>(items: ReadonlyArray<A>, act: (item: A) => Promise<boolean>) {
  const results = await Promise.all(items.map(act));
  return items.filter((_, index) => results[index]);
}

export async function tidyChats(
  { chats = [], settle: finished = [] }: Pick<Sweep, "chats" | "settle">,
  environmentId: EnvironmentId,
): Promise<TidiedChats> {
  const ids = new Set([...chats, ...finished].map(({ thread_id }) => ThreadId.make(thread_id)));
  if (ids.size === 0) return { filed: [], settled: [] };
  // The briefing can load before the chats do.
  await Promise.all(
    [...ids].map((threadId) => waitForThreadShell({ environmentId, threadId }, SHELL_WAIT_MS)),
  );
  const spaces = chats.length > 0 ? await spacesApi.list() : [];
  const threads = readThreadShells().filter((thread) => thread.environmentId === environmentId);
  const before = readLocalStorageValue(filedKey, [], Filed);
  const filed = await done(chatsToFile(chats, threads, spaces, new Set(before)), (chat) =>
    setGroup(chat),
  );
  if (filed.length > 0)
    writeLocalStorageValue(
      filedKey,
      (old) => [...old, ...filed.map(({ thread }) => thread.id)].slice(-FILED_LIMIT),
      [],
      Filed,
    );
  return { filed, settled: await done(chatsToSettle(finished, threads), settle) };
}

export async function undoTidying({ filed, settled }: TidiedChats): Promise<boolean> {
  const results = await Promise.all([
    ...filed.map((chat) => setGroup(chat, true)),
    ...settled.map(reopen),
  ]);
  return results.every(Boolean);
}
