// Sorting, classifying and filtering the files a Space's folders hold. No React, no T3 calls.

export type SpaceFileCategory =
  | "docs"
  | "sheets"
  | "pdfs"
  | "images"
  | "video"
  | "audio"
  | "code"
  | "other";

/** Chip order. */
const SPACE_FILE_CATEGORIES: ReadonlyArray<SpaceFileCategory> = [
  "docs",
  "sheets",
  "pdfs",
  "images",
  "video",
  "audio",
  "code",
  "other",
];

const EXTENSIONS: Record<Exclude<SpaceFileCategory, "other">, ReadonlyArray<string>> = {
  // HTML counts as a document: in a Space it is a report or a saved page, not source.
  docs: [
    "md",
    "mdx",
    "markdown",
    "mdown",
    "mkd",
    "txt",
    "rtf",
    "doc",
    "docx",
    "odt",
    "pages",
    "html",
    "htm",
    "epub",
    "ppt",
    "pptx",
    "odp",
    "key",
  ],
  sheets: ["csv", "tsv", "xls", "xlsx", "xlsm", "ods", "numbers"],
  pdfs: ["pdf"],
  images: [
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "svg",
    "heic",
    "heif",
    "avif",
    "bmp",
    "tif",
    "tiff",
    "ico",
  ],
  video: ["mp4", "mov", "m4v", "webm", "mkv", "avi", "mpg", "mpeg"],
  audio: ["mp3", "wav", "m4a", "aac", "flac", "ogg", "oga", "opus", "aif", "aiff"],
  code: [
    "ts",
    "tsx",
    "js",
    "jsx",
    "mjs",
    "cjs",
    "mts",
    "cts",
    "py",
    "pyi",
    "ipynb",
    "rb",
    "go",
    "rs",
    "java",
    "kt",
    "kts",
    "swift",
    "c",
    "h",
    "cc",
    "cpp",
    "hpp",
    "cs",
    "php",
    "sh",
    "bash",
    "zsh",
    "fish",
    "ps1",
    "sql",
    "graphql",
    "gql",
    "json",
    "jsonc",
    "jsonl",
    "ndjson",
    "yaml",
    "yml",
    "toml",
    "ini",
    "xml",
    "css",
    "scss",
    "sass",
    "less",
    "vue",
    "svelte",
    "lua",
    "r",
    "dart",
    "ex",
    "exs",
    "proto",
    "diff",
    "patch",
  ],
};

const CATEGORY_BY_EXTENSION = new Map<string, SpaceFileCategory>(
  Object.entries(EXTENSIONS).flatMap(([category, extensions]) =>
    extensions.map((extension) => [extension, category as SpaceFileCategory] as const),
  ),
);

const CODE_FILE_NAMES = new Set(["dockerfile", "makefile", "gemfile", "rakefile", "justfile"]);

/** The last path segment. Handles both separators, so a Windows host path works too. */
export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
}

/** `/Users/alex/notes` reads as `~/notes`. */
export function displayHostPath(path: string): string {
  return path.replace(/^\/(?:Users\/(?!Shared(?:\/|$))[^/]+|home\/[^/]+)(?=\/|$)/, "~");
}

/** Lowercase extension without the dot; "" for none, and for dotfiles such as `.env`. */
export function fileExtension(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

export function classifySpaceFile(path: string): SpaceFileCategory {
  const extension = fileExtension(path);
  if (extension === "") {
    return CODE_FILE_NAMES.has(baseName(path).toLowerCase()) ? "code" : "other";
  }
  return CATEGORY_BY_EXTENSION.get(extension) ?? "other";
}

export interface SpaceFile {
  /** The Space folder the file was found in, as configured. */
  readonly folder: string;
  /** Path below `folder`, with `/` separators. */
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly name: string;
  /** Parent folder below `folder`; "" for a file at the top. */
  readonly directory: string;
  readonly category: SpaceFileCategory;
}

/** Joins a configured folder and a listing path; the folder keeps its own separator style. */
export function joinFolderPath(folder: string, relativePath: string): string {
  const root = folder.length > 1 ? folder.replace(/[\\/]+$/, "") : folder;
  const separator = /^[a-zA-Z]:\\|^\\\\/.test(root) ? "\\" : "/";
  const tail = separator === "\\" ? relativePath.replaceAll("/", "\\") : relativePath;
  return root.endsWith(separator) ? `${root}${tail}` : `${root}${separator}${tail}`;
}

export function toSpaceFile(folder: string, relativePath: string): SpaceFile {
  const slash = relativePath.lastIndexOf("/");
  return {
    folder,
    relativePath,
    absolutePath: joinFolderPath(folder, relativePath),
    name: slash === -1 ? relativePath : relativePath.slice(slash + 1),
    directory: slash === -1 ? "" : relativePath.slice(0, slash),
    category: classifySpaceFile(relativePath),
  };
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Top-level files first, then each subfolder's, each group by name. */
export function compareSpaceFiles(left: SpaceFile, right: SpaceFile): number {
  if (left.directory !== right.directory) {
    if (left.directory === "") return -1;
    if (right.directory === "") return 1;
    return collator.compare(left.directory, right.directory);
  }
  return collator.compare(left.name, right.name);
}

/** Trimmed, without trailing separators or repeats, in the order given. */
export function normalizeSpaceFolders(folders: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of folders) {
    const trimmed = raw.trim();
    const folder = trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") || trimmed : trimmed;
    if (folder === "" || seen.has(folder)) continue;
    seen.add(folder);
    out.push(folder);
  }
  return out;
}

/** Every word of the query must appear in the file's path below its folder. */
function matchesSpaceFileQuery(file: SpaceFile, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = file.relativePath.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export interface SpaceFileFilter {
  readonly query: string;
  /** null shows every type. */
  readonly category: SpaceFileCategory | null;
}

export function filterSpaceFiles(
  files: ReadonlyArray<SpaceFile>,
  filter: SpaceFileFilter,
): ReadonlyArray<SpaceFile> {
  return files.filter(
    (file) =>
      (filter.category === null || file.category === filter.category) &&
      matchesSpaceFileQuery(file, filter.query),
  );
}

export interface SpaceFileChip {
  readonly category: SpaceFileCategory;
  /** Files of this type that match the search. */
  readonly count: number;
}

/**
 * One chip per type the Space holds, in chip order. Which chips show depends on every file;
 * the counts follow the search, so a chip can read 0 while a search hides its files.
 */
export function spaceFileChips(
  files: ReadonlyArray<SpaceFile>,
  query: string,
): ReadonlyArray<SpaceFileChip> {
  const present = new Set<SpaceFileCategory>();
  const counts = new Map<SpaceFileCategory, number>();
  for (const file of files) {
    present.add(file.category);
    if (matchesSpaceFileQuery(file, query)) {
      counts.set(file.category, (counts.get(file.category) ?? 0) + 1);
    }
  }
  return SPACE_FILE_CATEGORIES.filter((category) => present.has(category)).map((category) => ({
    category,
    count: counts.get(category) ?? 0,
  }));
}
