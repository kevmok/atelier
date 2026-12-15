import { describe, expect, it } from "vite-plus/test";

import {
  classifySpaceFile,
  displayHostPath,
  filterSpaceFiles,
  joinFolderPath,
  normalizeSpaceFolders,
  spaceFileChips,
  toSpaceFile,
} from "./fileTypes.logic";

const FOLDER = "/Users/example/atlas";
const files = [
  "Recap.md",
  "notes/2026-12-09 sync.md",
  "product-usage.csv",
  "charts/web-usage.png",
  "charts/mobile-usage.png",
  "Traffic report.pdf",
  "deck.pptx",
  "run.py",
].map((path) => toSpaceFile(FOLDER, path));

describe("classifySpaceFile", () => {
  it("sorts each extension into its chip, ignoring case", () => {
    expect(
      [
        "a.md",
        "b.DOCX",
        "report.html",
        "c.csv",
        "d.xlsx",
        "e.pdf",
        "f.PNG",
        "g.svg",
        "h.mov",
        "i.m4a",
        "j.ts",
        "k.json",
        "l.ipynb",
      ].map(classifySpaceFile),
    ).toEqual([
      "docs",
      "docs",
      "docs",
      "sheets",
      "sheets",
      "pdfs",
      "images",
      "images",
      "video",
      "audio",
      "code",
      "code",
      "code",
    ]);
  });

  it("reads known extensionless names as code and anything unknown as other", () => {
    expect(classifySpaceFile("Dockerfile")).toBe("code");
    expect(classifySpaceFile("archive.zip")).toBe("other");
    expect(classifySpaceFile("README")).toBe("other");
    // A dotfile has no extension: `.env` is not an "env" file type.
    expect(classifySpaceFile("sub/.env")).toBe("other");
    expect(classifySpaceFile("trailing.")).toBe("other");
  });
});

describe("toSpaceFile", () => {
  it("splits a listing path into name, directory and absolute path", () => {
    expect(toSpaceFile(`${FOLDER}/`, "notes/2026-12-09 sync.md")).toEqual({
      folder: `${FOLDER}/`,
      relativePath: "notes/2026-12-09 sync.md",
      absolutePath: `${FOLDER}/notes/2026-12-09 sync.md`,
      name: "2026-12-09 sync.md",
      directory: "notes",
      category: "docs",
    });
  });

  it("joins Windows folders with backslashes", () => {
    expect(joinFolderPath("C:\\Users\\example\\notes", "a/b.md")).toBe(
      "C:\\Users\\example\\notes\\a\\b.md",
    );
    expect(joinFolderPath("/", "etc/hosts")).toBe("/etc/hosts");
  });
});

describe("spaceFileChips", () => {
  it("has a chip only for types present, in chip order, with counts", () => {
    expect(spaceFileChips(files, "")).toEqual([
      { category: "docs", count: 3 },
      { category: "sheets", count: 1 },
      { category: "pdfs", count: 1 },
      { category: "images", count: 2 },
      { category: "code", count: 1 },
    ]);
  });

  it("keeps every chip while a search narrows the counts", () => {
    expect(spaceFileChips(files, "usage")).toEqual([
      { category: "docs", count: 0 },
      { category: "sheets", count: 1 },
      { category: "pdfs", count: 0 },
      { category: "images", count: 2 },
      { category: "code", count: 0 },
    ]);
  });

  it("has no chips for no files", () => {
    expect(spaceFileChips([], "")).toEqual([]);
  });
});

describe("filterSpaceFiles", () => {
  const names = (filter: Parameters<typeof filterSpaceFiles>[1]) =>
    filterSpaceFiles(files, filter).map((file) => file.relativePath);

  it("narrows by type and by every word of the query, in any case", () => {
    expect(names({ query: "", category: "images" })).toEqual([
      "charts/web-usage.png",
      "charts/mobile-usage.png",
    ]);
    expect(names({ query: "CHARTS mobile", category: null })).toEqual(["charts/mobile-usage.png"]);
    expect(names({ query: "sync", category: "docs" })).toEqual(["notes/2026-12-09 sync.md"]);
    expect(names({ query: "sync", category: "pdfs" })).toEqual([]);
    expect(names({ query: "   ", category: null })).toHaveLength(files.length);
  });
});

describe("displayHostPath", () => {
  it("shortens the home folder to ~ and leaves other paths alone", () => {
    expect(displayHostPath("/Users/example/Documents/Atlas")).toBe("~/Documents/Atlas");
    expect(displayHostPath("/home/example")).toBe("~");
    expect(displayHostPath("/Users/Shared/x")).toBe("/Users/Shared/x");
    expect(displayHostPath("/Volumes/share")).toBe("/Volumes/share");
  });
});

describe("normalizeSpaceFolders", () => {
  it("drops blanks, trailing separators and repeats", () => {
    expect(normalizeSpaceFolders(["/a/b/", " /a/b", "", "  ", "/c", "/"])).toEqual([
      "/a/b",
      "/c",
      "/",
    ]);
  });
});
