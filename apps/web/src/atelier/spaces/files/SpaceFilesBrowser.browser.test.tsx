import "~/index.css";

import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../../test/render";

// The T3 server is not running: the previewer's asset URLs come from blobs made here, and every
// URL request is recorded so the test can check which asset the file was asked for as.
const { requestedResources, contentByPath } = vi.hoisted(() => ({
  requestedResources: [] as Array<Record<string, unknown>>,
  contentByPath: new Map<string, string>(),
}));

const refreshers = new WeakMap<object, () => Promise<string | null>>();
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- existing browser fixture serves the preview from blobs without a T3 file server
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlRefresh: (_environmentId, resource) => {
    if (!resource) return async () => null;
    let callback = refreshers.get(resource);
    if (!callback) {
      callback = async () => {
        requestedResources.push({ ...resource });
        const path = "path" in resource && typeof resource.path === "string" ? resource.path : "";
        return URL.createObjectURL(new Blob([contentByPath.get(path) ?? ""]));
      };
      refreshers.set(resource, callback);
    }
    return callback;
  },
}));

import { SpaceFilesTab } from "../SpaceFilesTab";
import { toSpaceFile } from "./fileTypes.logic";
import type { FolderListing } from "./folderWalk.logic";
import { spaceFileAssetResource } from "./SpaceFilePreview";
import { FOLDER_ROW_PAGE, SpaceFilesBrowser } from "./SpaceFilesBrowser";

const ENVIRONMENT_ID = EnvironmentId.make("space-files-test");
const ATLAS = "/Users/example/Documents/Atlas";
const OLD = "/Users/example/Downloads/old-space";
const LOADING = "/Users/example/Projects/traffic";

contentByPath.set(
  `${ATLAS}/Recap.md`,
  "# Atlas recap\n\nOur review found **14** automation candidates.\n",
);

const atlasFiles = [
  "Recap.md",
  "notes/2026-12-09 sync.md",
  "product-usage.csv",
  "charts/web-usage.png",
  "Traffic report.pdf",
  "run.py",
].map((path) => toSpaceFile(ATLAS, path));

function ready(folder: string, files = atlasFiles, truncated = false): FolderListing {
  return { folder, status: "ready", files, truncated, refreshing: false };
}

// The desktop window: list and preview side by side.
await page.viewport(1280, 900);

function renderBrowser(listings: ReadonlyArray<FolderListing>, onRefresh = () => {}) {
  return render(
    <div className="bg-background p-4 text-foreground">
      <SpaceFilesBrowser listings={listings} environmentId={ENVIRONMENT_ID} onRefresh={onRefresh} />
    </div>,
  );
}

const fileRow = (name: string | RegExp) => page.getByRole("button", { name });
/** A filter tab's name: its label, then its count. */
const chip = (label: string, count: number) => new RegExp(`^${label}\\s*${count}$`);

it("lists each folder's files with chips only for the types present", async () => {
  await using screen = await renderBrowser([ready(ATLAS)]);

  await expect.element(screen.getByRole("heading", { name: "Atlas" })).toBeVisible();
  await expect.element(fileRow(/^Recap\.md/)).toBeVisible();
  await expect.element(fileRow(/2026-12-09 sync\.md\s*notes/)).toBeVisible();

  await expect.element(screen.getByRole("heading", { name: "Files" })).toBeVisible();
  const chips = screen.getByRole("tablist", { name: "File types" });
  await expect
    .element(chips.getByRole("tab", { name: chip("All", 6) }))
    .toHaveAttribute("aria-selected", "true");
  for (const [label, count] of [
    ["Docs", 2],
    ["Sheets", 1],
    ["PDFs", 1],
    ["Images", 1],
    ["Code", 1],
  ] as const) {
    await expect.element(chips.getByRole("tab", { name: chip(label, count) })).toBeVisible();
  }
  expect(chips.getByRole("tab", { name: /Video|Audio|Other/ }).elements()).toHaveLength(0);
});

it("filters by type chip and by search, and clears both", async () => {
  await using screen = await renderBrowser([ready(ATLAS)]);
  const chips = screen.getByRole("tablist", { name: "File types" });

  await userEvent.click(chips.getByRole("tab", { name: chip("Images", 1) }));
  await expect
    .element(chips.getByRole("tab", { name: chip("Images", 1) }))
    .toHaveAttribute("aria-selected", "true");
  await expect.element(fileRow(/web-usage\.png/)).toBeVisible();
  expect(fileRow(/^Recap\.md/).elements()).toHaveLength(0);

  await userEvent.click(chips.getByRole("tab", { name: /^All/ }));
  await userEvent.type(screen.getByRole("searchbox", { name: "Search files" }), "sync");
  await expect.element(fileRow(/2026-12-09 sync\.md/)).toBeVisible();
  expect(fileRow(/run\.py/).elements()).toHaveLength(0);
  await expect.element(screen.getByText("1 match")).toBeVisible();
  // Counts follow the search; the chips themselves stay.
  await expect.element(chips.getByRole("tab", { name: chip("Docs", 1) })).toBeVisible();
  await expect.element(chips.getByRole("tab", { name: chip("Code", 0) })).toBeVisible();

  await userEvent.click(chips.getByRole("tab", { name: chip("Code", 0) }));
  await expect.element(screen.getByText("No files match.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  await expect.element(fileRow(/run\.py/)).toBeVisible();
  await expect.element(fileRow(/^Recap\.md/)).toBeVisible();
});

it("opens a file in T3's previewer, asking for text as a download", async () => {
  requestedResources.length = 0;
  await using screen = await renderBrowser([ready(ATLAS)]);
  await expect.element(screen.getByText("Select a file to preview it.")).toBeVisible();

  await userEvent.click(fileRow(/^Recap\.md/));

  await expect
    .element(screen.getByRole("heading", { name: "Atlas recap", level: 1 }))
    .toBeVisible();
  await expect.element(screen.getByText("14")).toBeVisible();
  await expect.element(fileRow(/^Recap\.md/)).toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByRole("button", { name: "Open in editor" })).toBeVisible();
  expect(requestedResources[0]).toEqual({
    _tag: "draft-workspace-file",
    cwd: ATLAS,
    path: `${ATLAS}/Recap.md`,
    disposition: "attachment",
  });

  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  await expect.element(screen.getByText("Select a file to preview it.")).toBeVisible();
});

it("asks for types the server renders inline without a download", () => {
  const resource = (path: string) => spaceFileAssetResource(toSpaceFile(ATLAS, path));
  expect(resource("Traffic report.pdf")).toEqual({
    _tag: "draft-workspace-file",
    cwd: ATLAS,
    path: `${ATLAS}/Traffic report.pdf`,
  });
  expect(resource("charts/web-usage.png")).not.toHaveProperty("disposition");
  expect(resource("deck.pptx")).not.toHaveProperty("disposition");
  expect(resource("product-usage.csv")).toHaveProperty("disposition", "attachment");
  expect(resource("README")).toHaveProperty("disposition", "attachment");
});

it("shows a missing folder, a loading folder and a failed one", async () => {
  const onRefresh = vi.fn();
  await using screen = await renderBrowser(
    [
      ready(ATLAS),
      { folder: OLD, status: "missing" },
      { folder: LOADING, status: "loading" },
      { folder: "/Volumes/share", status: "error", message: "Permission denied." },
    ],
    onRefresh,
  );

  const missing = screen.getByRole("region", { name: "old-space" });
  await expect.element(missing.getByText("Folder not found")).toBeVisible();
  await expect
    .element(missing.getByText("It may have moved or been renamed. Fix the path in Edit project."))
    .toBeVisible();
  await expect.element(missing.getByText("~/Downloads/old-space")).toBeVisible();

  const loading = screen.getByRole("region", { name: "traffic" });
  await expect.element(loading.getByText("Loading files…")).toBeInTheDocument();

  const failed = screen.getByRole("region", { name: "share" });
  await expect.element(failed.getByText("Permission denied.")).toBeVisible();
  await userEvent.click(failed.getByRole("button", { name: "Try again" }));
  expect(onRefresh).toHaveBeenCalledOnce();
});

it("caps a large folder's rows and says when the folder was only partly listed", async () => {
  const many = Array.from({ length: FOLDER_ROW_PAGE + 50 }, (_, index) =>
    toSpaceFile(ATLAS, `exports/row-${String(index).padStart(3, "0")}.csv`),
  );
  await using screen = await renderBrowser([ready(ATLAS, many, true)]);

  await expect.element(screen.getByText("Large folder: only part of it is listed.")).toBeVisible();
  const rows = screen.getByTestId("space-files-list").getByRole("listitem");
  await expect.poll(() => rows.elements().length).toBe(FOLDER_ROW_PAGE);

  await userEvent.click(screen.getByRole("button", { name: "Show more (50 hidden)" }));
  await expect.poll(() => rows.elements().length).toBe(FOLDER_ROW_PAGE + 50);
});

it("asks for folders when the Space has none", async () => {
  await using screen = await render(<SpaceFilesTab folders={["", "  "]} />);
  await expect.element(screen.getByText("No folders yet")).toBeVisible();
  await expect
    .element(screen.getByText("Add folders in Edit project to see their files here."))
    .toBeVisible();
});
