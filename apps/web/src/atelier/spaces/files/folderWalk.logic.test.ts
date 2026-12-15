import { describe, expect, it } from "vite-plus/test";

import {
  isMissingFolderFailure,
  walkFolder,
  type ListDirectory,
  type WalkEntry,
} from "./folderWalk.logic";

/** A folder tree as directory path -> entries, served the way `projects.listEntries` does. */
function fakeLister(tree: Record<string, ReadonlyArray<WalkEntry>>, failing: string[] = []) {
  const reads: string[] = [];
  const list: ListDirectory = async (directoryPath) => {
    reads.push(directoryPath);
    if (failing.includes(directoryPath)) throw new Error(`cannot read ${directoryPath}`);
    return tree[directoryPath] ?? [];
  };
  return { list, reads };
}

const file = (path: string): WalkEntry => ({ path, kind: "file" });
const dir = (path: string): WalkEntry => ({ path, kind: "directory" });

describe("walkFolder", () => {
  it("reads subfolders, skips hidden and build entries, and sorts top-level files first", async () => {
    const { list, reads } = fakeLister({
      "": [file("b.md"), file(".DS_Store"), dir("notes"), dir(".git"), dir("node_modules")],
      notes: [file("notes/z.md"), dir("notes/raw")],
      "notes/raw": [file("notes/raw/a.pdf")],
    });
    const walk = await walkFolder("/space", list);
    expect(walk.files.map((entry) => entry.relativePath)).toEqual([
      "b.md",
      "notes/z.md",
      "notes/raw/a.pdf",
    ]);
    expect(walk.truncated).toBe(false);
    expect(reads.toSorted()).toEqual(["", "notes", "notes/raw"]);
  });

  it("stops at the file limit and says the list is partial", async () => {
    const { list } = fakeLister({
      "": [file("1.md"), file("2.md"), file("3.md")],
    });
    const walk = await walkFolder("/space", list, {
      maxDepth: 4,
      maxFiles: 2,
      maxDirectories: 10,
      concurrency: 2,
    });
    expect(walk.files).toHaveLength(2);
    expect(walk.truncated).toBe(true);
  });

  it("does not read below the level limit but keeps the files above it", async () => {
    const { list, reads } = fakeLister({
      "": [dir("a"), file("top.md")],
      a: [dir("a/b"), file("a/one.md")],
      "a/b": [file("a/b/deep.md")],
    });
    const walk = await walkFolder("/space", list, {
      maxDepth: 1,
      maxFiles: 100,
      maxDirectories: 10,
      concurrency: 4,
    });
    expect(walk.files.map((entry) => entry.relativePath)).toEqual(["top.md", "a/one.md"]);
    expect(walk.truncated).toBe(true);
    expect(reads).not.toContain("a/b");
  });

  it("caps how many directories it reads", async () => {
    const { list, reads } = fakeLister({
      "": [dir("a"), dir("b"), dir("c")],
    });
    const walk = await walkFolder("/space", list, {
      maxDepth: 4,
      maxFiles: 100,
      maxDirectories: 3,
      concurrency: 4,
    });
    expect(reads).toHaveLength(3);
    expect(walk.truncated).toBe(true);
  });

  it("skips a subfolder it cannot read and rejects when the folder itself cannot be read", async () => {
    const { list } = fakeLister({ "": [dir("locked"), file("ok.md")] }, ["locked"]);
    const walk = await walkFolder("/space", list);
    expect(walk.files.map((entry) => entry.relativePath)).toEqual(["ok.md"]);
    expect(walk.unreadableDirectories).toBe(1);

    const missing = fakeLister({}, [""]);
    await expect(walkFolder("/gone", missing.list)).rejects.toThrow("cannot read");
  });
});

describe("isMissingFolderFailure", () => {
  it("is true only for a folder that is not there or is a file", () => {
    expect(isMissingFolderFailure({ failure: "workspace_root_not_found" })).toBe(true);
    expect(isMissingFolderFailure({ failure: "workspace_root_not_directory" })).toBe(true);
    expect(isMissingFolderFailure({ failure: "directory_list_failed" })).toBe(false);
    expect(isMissingFolderFailure(new Error("offline"))).toBe(false);
    expect(isMissingFolderFailure(null)).toBe(false);
  });
});
