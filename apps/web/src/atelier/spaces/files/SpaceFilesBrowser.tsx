import type { EnvironmentId } from "@t3tools/contracts";
import { msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  FileAudioIcon,
  FileCodeIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileTypeIcon,
  FileVideoIcon,
  FolderIcon,
  FolderXIcon,
  SearchIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { useFileContextMenuHandler } from "~/fileContextMenu";
import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { PillTabs, Section } from "../../ui";
import type { FolderListing } from "./folderWalk.logic";
import {
  baseName,
  displayHostPath,
  filterSpaceFiles,
  spaceFileChips,
  type SpaceFile,
  type SpaceFileCategory,
} from "./fileTypes.logic";

// Loaded when a file is first opened: the previewers are the heavy part of this tab.
const SpaceFilePreview = lazy(() =>
  import("./SpaceFilePreview").then((module) => ({ default: module.SpaceFilePreview })),
);

/** Rows a folder shows before "Show more"; long lists stay cheap to render. */
export const FOLDER_ROW_PAGE = 200;

const CATEGORY_ICONS: Record<SpaceFileCategory, LucideIcon> = {
  docs: FileTextIcon,
  sheets: FileSpreadsheetIcon,
  pdfs: FileTypeIcon,
  images: FileImageIcon,
  video: FileVideoIcon,
  audio: FileAudioIcon,
  code: FileCodeIcon,
  other: FileIcon,
};

function categoryLabel(category: SpaceFileCategory, resolve: MessageResolver): string {
  switch (category) {
    case "docs":
      return resolve(msg({ context: "file type filter" })`Docs`);
    case "sheets":
      return resolve(msg({ context: "file type filter" })`Sheets`);
    case "pdfs":
      return resolve(msg({ context: "file type filter" })`PDFs`);
    case "images":
      return resolve(msg({ context: "file type filter" })`Images`);
    case "video":
      return resolve(msg({ context: "file type filter" })`Video`);
    case "audio":
      return resolve(msg({ context: "file type filter" })`Audio`);
    case "code":
      return resolve(msg({ context: "file type filter" })`Code`);
    case "other":
      return resolve(msg({ context: "file type filter" })`Other`);
  }
}

export interface SpaceFilesBrowserProps {
  readonly initialPath?: string | undefined;
  readonly listings: ReadonlyArray<FolderListing>;
  /** Where the files are read and opened; null while the app is still connecting. */
  readonly environmentId: EnvironmentId | null;
  readonly onRefresh: () => void;
}

export function SpaceFilesBrowser(props: SpaceFilesBrowserProps) {
  const { listings } = props;
  const gt = useGT();
  const resolve = useMessages();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SpaceFileCategory | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(props.initialPath ?? null);
  const showContextMenu = useFileContextMenuHandler(props.environmentId);

  const allFiles = listings.flatMap((listing) => (listing.status === "ready" ? listing.files : []));
  const chips = spaceFileChips(allFiles, query);
  // A type filter whose files all went away (after a refresh) stops filtering.
  const activeCategory = chips.some((chip) => chip.category === category) ? category : null;
  const filter = { query, category: activeCategory };
  const filtering = query.trim() !== "" || activeCategory !== null;
  const matchCount = filterSpaceFiles(allFiles, filter).length;
  const selected = allFiles.find((file) => file.absolutePath === selectedPath) ?? null;
  const refreshing = listings.some(
    (listing) => listing.status === "loading" || (listing.status === "ready" && listing.refreshing),
  );
  const anyReady = listings.some((listing) => listing.status === "ready");

  const total = chips.reduce((sum, chip) => sum + chip.count, 0);
  const filterTabs = [
    { id: "all" as const, label: <T>All</T>, count: total },
    ...chips.map((chip) => ({
      id: chip.category,
      label: categoryLabel(chip.category, resolve),
      count: chip.count,
    })),
  ];

  return (
    // Sized by the space the tab gets (the page column), not the window.
    <div className="@container/space-files flex min-w-0 flex-col">
      <Section
        title={<T>Files</T>}
        count={anyReady ? allFiles.length : null}
        action={
          <div className="flex items-center gap-2">
            {/* Kept mounted so screen readers announce the first count too. */}
            <span className="text-meta tabular-nums text-muted-foreground" aria-live="polite">
              {filtering && anyReady
                ? gt`${plural({ count: matchCount }, { one: part`${{ count: matchCount }} match`, other: part`${{ count: matchCount }} matches` })}`
                : null}
            </span>
            <InputGroup className="w-52">
              <InputGroupAddon>
                <SearchIcon aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={gt`Search files`}
                placeholder={gt`Search files`}
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query !== "") {
                    event.preventDefault();
                    setQuery("");
                  }
                }}
              />
            </InputGroup>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Refresh files`}
              onClick={props.onRefresh}
            >
              <RefreshIcon refreshing={refreshing} />
            </Button>
          </div>
        }
      >
        {chips.length > 0 ? (
          // A filled tray sets the filters apart from the Space's own tabs above them.
          <div className="w-fit max-w-full rounded-xl bg-accent/40 p-1">
            <PillTabs
              tabs={filterTabs}
              value={activeCategory ?? "all"}
              onChange={(next) => setCategory(next === "all" ? null : next)}
              label={gt`File types`}
            />
          </div>
        ) : null}

        <div
          className={cn(
            "mt-2 grid min-h-0 gap-5",
            "@xl/space-files:h-[min(68vh,48rem)] @xl/space-files:min-h-96 @xl/space-files:grid-cols-[minmax(16rem,2fr)_minmax(0,3fr)]",
          )}
        >
          <div
            className="isolate max-h-[28rem] min-h-0 overflow-y-auto @xl/space-files:max-h-none"
            data-testid="space-files-list"
          >
            {listings.map((listing) => (
              <FolderSection
                key={listing.folder}
                listing={listing}
                files={
                  listing.status === "ready" ? filterSpaceFiles(listing.files, filter) : undefined
                }
                filtering={filtering}
                selectedPath={selected?.absolutePath ?? null}
                onSelect={setSelectedPath}
                onFileContextMenu={(file, event) =>
                  showContextMenu(
                    {
                      environmentId: props.environmentId,
                      filePath: file.relativePath,
                      workspaceRoot: file.folder,
                    },
                    event,
                  )
                }
                onRetry={props.onRefresh}
              />
            ))}
            {filtering && anyReady && matchCount === 0 ? (
              <div className="flex flex-col items-start gap-3 py-6 text-body text-muted-foreground">
                <p>
                  <T>No files match.</T>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    setCategory(null);
                  }}
                >
                  <T>Clear filters</T>
                </Button>
              </div>
            ) : null}
          </div>

          <div
            className={cn(
              "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card",
              selected ? "h-[70vh] @xl/space-files:h-auto" : "hidden @xl/space-files:flex",
            )}
          >
            {selected && props.environmentId !== null ? (
              <Suspense
                fallback={
                  <div className="flex flex-1 items-center justify-center">
                    <Spinner size="md" tone="muted" />
                  </div>
                }
              >
                <SpaceFilePreview
                  file={selected}
                  environmentId={props.environmentId}
                  onClose={() => setSelectedPath(null)}
                />
              </Suspense>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-body text-muted-foreground">
                <FileIcon aria-hidden className="size-6 text-muted-foreground/60" />
                <T>Select a file to preview it.</T>
              </div>
            )}
          </div>
        </div>
      </Section>
    </div>
  );
}

function FolderSection(props: {
  readonly listing: FolderListing;
  /** The folder's files that pass the filter; undefined until it is listed. */
  readonly files: ReadonlyArray<SpaceFile> | undefined;
  readonly filtering: boolean;
  readonly selectedPath: string | null;
  readonly onSelect: (path: string) => void;
  /** Opens the native file menu (Open, Reveal, Open with) for a row. */
  readonly onFileContextMenu: (file: SpaceFile, event: React.MouseEvent) => void;
  readonly onRetry: () => void;
}) {
  const { listing, files } = props;
  const [shown, setShown] = useState(FOLDER_ROW_PAGE);
  // While filtering, a folder with nothing to show steps aside so matches sit together.
  if (props.filtering && files !== undefined && files.length === 0) return null;
  const name = baseName(listing.folder) || listing.folder;
  const visible = files?.slice(0, shown) ?? [];
  const hidden = (files?.length ?? 0) - visible.length;

  return (
    <section aria-label={name} className="pb-3 last:pb-0">
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-background px-2.5 py-2">
        {listing.status === "missing" ? (
          <FolderXIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        {/* Long names and paths truncate; the tooltip has the whole path. */}
        <SharedTooltipTrigger
          render={<div className="flex min-w-0 flex-1 items-baseline gap-2" />}
          label={listing.folder}
          variant="path"
        >
          <h3 className="min-w-0 max-w-3/5 shrink-0 truncate text-meta font-medium text-foreground">
            {name}
          </h3>
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
            {displayHostPath(listing.folder)}
          </span>
        </SharedTooltipTrigger>
        {files !== undefined ? (
          <span className="shrink-0 text-meta tabular-nums text-muted-foreground">
            {files.length}
          </span>
        ) : null}
      </header>

      {listing.status === "loading" ? (
        <div className="flex flex-col gap-2.5 px-2.5 py-3" aria-busy="true">
          <span className="sr-only">
            <T>Loading files…</T>
          </span>
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="flex items-center gap-2">
              <Skeleton className="size-4 shrink-0" />
              <Skeleton className={cn("h-3", row % 2 === 0 ? "w-2/3" : "w-1/2")} />
            </div>
          ))}
        </div>
      ) : listing.status === "missing" ? (
        <div className="px-2.5 py-2 text-body">
          <p className="text-foreground">
            <T>Folder not found</T>
          </p>
          <p className="mt-0.5 text-meta text-muted-foreground">
            <T>It may have moved or been renamed. Fix the path in Edit project.</T>
          </p>
        </div>
      ) : listing.status === "error" ? (
        <div className="flex items-start gap-2 px-2.5 py-2 text-body">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="flex min-w-0 flex-col items-start gap-2">
            <p className="text-muted-foreground">{listing.message}</p>
            <Button type="button" variant="outline" size="xs" onClick={props.onRetry}>
              <T>Try again</T>
            </Button>
          </div>
        </div>
      ) : (
        <>
          {listing.truncated ? (
            <p className="mx-2.5 mb-1 text-meta text-muted-foreground">
              <T>Large folder: only part of it is listed.</T>
            </p>
          ) : null}
          {listing.files.length === 0 ? (
            <p className="px-2.5 py-2 text-body text-muted-foreground">
              <T>No files in this folder.</T>
            </p>
          ) : (
            <ul className="flex flex-col gap-px">
              {visible.map((file) => (
                <FileRow
                  key={file.relativePath}
                  file={file}
                  selected={file.absolutePath === props.selectedPath}
                  onSelect={() => props.onSelect(file.absolutePath)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    props.onFileContextMenu(file, event);
                  }}
                />
              ))}
            </ul>
          )}
          {hidden > 0 ? (
            <div className="px-1 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setShown((count) => count + FOLDER_ROW_PAGE)}
              >
                <T>
                  Show more (<Var>{hidden}</Var> hidden)
                </T>
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function FileRow(props: {
  readonly file: SpaceFile;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const { file } = props;
  const Icon = CATEGORY_ICONS[file.category];
  return (
    <li>
      <button
        type="button"
        aria-pressed={props.selected}
        data-selected={props.selected || undefined}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-start text-body outline-none",
          "transition-colors duration-150 ease-out hover:bg-accent/40",
          "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          "data-selected:bg-accent data-selected:text-accent-foreground",
        )}
        onClick={props.onSelect}
        onContextMenu={props.onContextMenu}
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{file.name}</span>
        {file.directory !== "" ? (
          <span className="ms-auto max-w-2/5 shrink-0 truncate text-meta text-muted-foreground">
            {file.directory}
          </span>
        ) : null}
      </button>
    </li>
  );
}
