import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, useMessages } from "gt-react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { projectEnvironment } from "~/state/projects";
import {
  isMissingFolderFailure,
  walkFolder,
  type FolderListing,
  type ListDirectory,
} from "./folderWalk.logic";
import type { SpaceFile } from "./fileTypes.logic";

type FolderOutcome =
  | {
      readonly status: "ready";
      readonly files: ReadonlyArray<SpaceFile>;
      readonly truncated: boolean;
    }
  | { readonly status: "missing" }
  | { readonly status: "error"; readonly cause: unknown };

type FolderKey = readonly [environmentId: EnvironmentId, folder: string];

// A walk outlives a tab switch for this long, so coming back shows the list at once.
const WALK_IDLE_TTL_MS = 2 * 60_000;

const refreshCountAtom = Atom.family((key: string) =>
  Atom.make(0).pipe(Atom.keepAlive, Atom.withLabel(`atelier-space-folder-refresh:${key}`)),
);

const folderWalkAtom = Atom.family((key: string) => {
  const [environmentId, folder] = JSON.parse(key) as FolderKey;
  return Atom.make((get) => {
    // Bumped by Refresh; the walk reads every directory again.
    get(refreshCountAtom(key));
    // Absolute host folders are fine here: `cwd` only has to be an existing directory.
    const list: ListDirectory = async (directoryPath) => {
      const result = await executeAtomQuery(
        get.registry,
        projectEnvironment.listEntries({ environmentId, input: { cwd: folder, directoryPath } }),
        { refresh: true, reportFailure: false, reportDefect: false },
      );
      if (result._tag === "Success") return result.value.entries;
      throw Cause.squash(result.cause);
    };
    return Effect.promise((): Promise<FolderOutcome> =>
      walkFolder(folder, list).then(
        (walk) => ({ status: "ready", files: walk.files, truncated: walk.truncated }),
        (cause: unknown) =>
          isMissingFolderFailure(cause) ? { status: "missing" } : { status: "error", cause },
      ),
    );
  }).pipe(Atom.setIdleTTL(WALK_IDLE_TTL_MS), Atom.withLabel(`atelier-space-folder:${key}`));
});

const folderWalksAtom = Atom.family((key: string) => {
  const [environmentId, folders] = JSON.parse(key) as [EnvironmentId, ReadonlyArray<string>];
  return Atom.make((get) =>
    folders.map((folder) =>
      get(folderWalkAtom(JSON.stringify([environmentId, folder] satisfies FolderKey))),
    ),
  ).pipe(Atom.withLabel(`atelier-space-folders:${key}`));
});

const NO_WALKS_ATOM = Atom.make<ReadonlyArray<AsyncResult.AsyncResult<FolderOutcome>>>([]).pipe(
  Atom.withLabel("atelier-space-folders:none"),
);

/**
 * The Space's folders listed through T3's own server (`projects.listEntries`) on `environmentId`,
 * the primary environment, which is the machine the folders live on.
 */
export function useSpaceFolderListings(
  environmentId: EnvironmentId | null,
  folders: ReadonlyArray<string>,
): { readonly listings: ReadonlyArray<FolderListing>; readonly refresh: () => void } {
  const resolve = useMessages();
  const access = useFilesystemReadAccess(environmentId, resolve);
  const enabled = environmentId !== null && access.canReadFiles;
  const walks = useAtomValue(
    enabled ? folderWalksAtom(JSON.stringify([environmentId, folders])) : NO_WALKS_ATOM,
  );
  const blocked =
    environmentId === null || access.isPending
      ? null
      : access.canReadFiles
        ? null
        : (access.error ?? resolve(msg("This connection cannot read host files.")));

  const listings = folders.map((folder, index): FolderListing => {
    if (blocked !== null) return { folder, status: "error", message: blocked };
    const walk = enabled ? walks[index] : undefined;
    if (walk === undefined || walk._tag === "Initial") return { folder, status: "loading" };
    if (walk._tag === "Failure") {
      return {
        folder,
        status: "error",
        message:
          thrownErrorMessage(Cause.squash(walk.cause), resolve) ??
          resolve(msg("Unable to load folder.")),
      };
    }
    const outcome = walk.value;
    if (outcome.status === "ready") {
      return {
        folder,
        status: "ready",
        files: outcome.files,
        truncated: outcome.truncated,
        refreshing: walk.waiting,
      };
    }
    if (outcome.status === "missing") return { folder, status: "missing" };
    return {
      folder,
      status: "error",
      message: thrownErrorMessage(outcome.cause, resolve) ?? resolve(msg("Unable to load folder.")),
    };
  });

  const refresh = () => {
    if (environmentId === null) return;
    for (const folder of folders) {
      const atom = refreshCountAtom(JSON.stringify([environmentId, folder] satisfies FolderKey));
      appAtomRegistry.set(atom, appAtomRegistry.get(atom) + 1);
    }
  };

  return { listings, refresh };
}
