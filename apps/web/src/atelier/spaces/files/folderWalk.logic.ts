// Lists a Space folder one directory at a time, the way T3's file tree does
// (`projects.listEntries` with a `directoryPath`), so files git ignores still show:
// Space folders often sit in ignored places such as `.scratch/`.

import { compareSpaceFiles, toSpaceFile, type SpaceFile } from "./fileTypes.logic";

export interface WalkEntry {
  /** Path below the folder, `/`-separated, as `projects.listEntries` returns it. */
  readonly path: string;
  readonly kind: "file" | "directory";
}

/** Lists one directory below the folder; "" is the folder itself. Throws when it cannot. */
export type ListDirectory = (directoryPath: string) => Promise<ReadonlyArray<WalkEntry>>;

export interface WalkLimits {
  /** Directory levels below the folder that are read; the folder itself is 0. */
  readonly maxDepth: number;
  readonly maxFiles: number;
  readonly maxDirectories: number;
  readonly concurrency: number;
}

const DEFAULT_WALK_LIMITS: WalkLimits = {
  maxDepth: 4,
  maxFiles: 2_000,
  maxDirectories: 120,
  concurrency: 4,
};

export interface FolderWalk {
  readonly files: ReadonlyArray<SpaceFile>;
  /** A limit stopped the walk, so some files are not listed. */
  readonly truncated: boolean;
  /** Subdirectories that could not be read; the walk goes on without them. */
  readonly unreadableDirectories: number;
}

// Build output, dependencies and caches: never what someone filed in a Space.
const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "__pycache__",
  "venv",
  "dist",
  "build",
  "target",
  "coverage",
]);

/** Hidden entries (`.DS_Store`, `.git`, `.venv`) and build folders stay out of the list. */
function isSkippedEntry(name: string, kind: WalkEntry["kind"]): boolean {
  return name.startsWith(".") || (kind === "directory" && SKIPPED_DIRECTORIES.has(name));
}

/**
 * Reads the folder breadth first. The folder's own listing failing rejects (a missing folder);
 * a subdirectory failing is counted and skipped.
 */
export async function walkFolder(
  folder: string,
  list: ListDirectory,
  limits: WalkLimits = DEFAULT_WALK_LIMITS,
): Promise<FolderWalk> {
  const files: SpaceFile[] = [];
  // `full` stops the walk; `partial` (a level or directory limit) only skips what is past it.
  let full = false;
  let partial = false;
  let unreadableDirectories = 0;
  let directoriesRead = 0;
  let level: string[] = [""];

  const childrenOf = (directory: string, entries: ReadonlyArray<WalkEntry>) =>
    entries.filter((entry) => {
      const slash = entry.path.lastIndexOf("/");
      return (slash === -1 ? "" : entry.path.slice(0, slash)) === directory;
    });

  for (let depth = 0; level.length > 0 && !full; depth += 1) {
    const next: string[] = [];
    for (let start = 0; start < level.length && !full; start += limits.concurrency) {
      const batch = level.slice(start, start + limits.concurrency);
      const listings = await Promise.all(
        batch.map((directory) =>
          list(directory).then(
            (entries) => ({ directory, entries: childrenOf(directory, entries) }),
            (cause: unknown) => {
              if (directory === "") throw cause;
              unreadableDirectories += 1;
              return { directory, entries: [] as WalkEntry[] };
            },
          ),
        ),
      );
      directoriesRead += batch.length;
      for (const { entries } of listings) {
        for (const entry of entries) {
          const name = entry.path.slice(entry.path.lastIndexOf("/") + 1);
          if (isSkippedEntry(name, entry.kind)) continue;
          if (entry.kind === "directory") {
            if (depth + 1 > limits.maxDepth) partial = true;
            else next.push(entry.path);
            continue;
          }
          if (files.length >= limits.maxFiles) {
            full = true;
            break;
          }
          files.push(toSpaceFile(folder, entry.path));
        }
        if (full) break;
      }
    }
    const room = limits.maxDirectories - directoriesRead;
    if (next.length > room) {
      partial = true;
      next.length = Math.max(0, room);
    }
    level = next;
  }

  return {
    files: files.toSorted(compareSpaceFiles),
    truncated: full || partial,
    unreadableDirectories,
  };
}

/** True when a listing failed because the folder is not there (or is a file). */
export function isMissingFolderFailure(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null || !("failure" in cause)) return false;
  return (
    cause.failure === "workspace_root_not_found" || cause.failure === "workspace_root_not_directory"
  );
}

/** One Space folder as the Files tab shows it. */
export type FolderListing =
  | { readonly folder: string; readonly status: "loading" }
  | { readonly folder: string; readonly status: "missing" }
  | { readonly folder: string; readonly status: "error"; readonly message: string }
  | {
      readonly folder: string;
      readonly status: "ready";
      readonly files: ReadonlyArray<SpaceFile>;
      readonly truncated: boolean;
      /** A refresh is reading the folder again; `files` is the previous listing. */
      readonly refreshing: boolean;
    };
