import "~/index.css";

import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render, stubGlobal } from "../../../../test/render";

const { openExternal, spaceListeners } = vi.hoisted(() => ({
  openExternal: vi.fn(async (_url: string) => {}),
  spaceListeners: new Set<() => void>(),
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- existing browser fixture captures links without opening the user's browser
vi.mock(import("~/browser/useOpenInSystemBrowser"), () => ({
  useOpenInSystemBrowser: () => openExternal,
}));
// Thursday 2026-12-10, 12:00 Central: dates this year show without one.
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- existing fixture compares dates to the meeting year
vi.mock(import("~/hooks/useNowMinute"), () => ({ useNowMinute: () => "2026-12-10T18:00" }));
// Stands in for the queue's shared SSE connection, so a test can send `space.updated`.
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- existing fixture supplies queue events without a live connection
vi.mock(import("../../queue/liveQueue"), async (original) => ({
  ...(await original()),
  onLiveSpaceUpdated: (listener: () => void) => {
    spaceListeners.add(listener);
    return () => spaceListeners.delete(listener);
  },
}));

import { ATELIER_API } from "../../config";
import { SpaceMeetingsTab } from "../SpaceMeetingsTab";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const MEETINGS = [
  {
    id: 1,
    space_id: "atlas",
    title: "Traffic review kickoff",
    date: "2026-12-02",
    recap: null,
    decisions: [],
    link: null,
    created_at: "2026-12-02T20:00:00Z",
    updated_at: "2026-12-02T20:00:00Z",
  },
  {
    id: 2,
    space_id: "atlas",
    title: "Dashboard feedback call",
    date: "2026-12-09T21:30:00Z",
    recap:
      "Ops liked the **traffic charts**.\n\n- web report ships Friday\n- mobile report waits on data",
    decisions: ["Keep both charts in the mobile report", "Send web report to Maya"],
    link: "https://notes.example.invalid/shared/abc123",
    created_at: "2026-12-09T22:00:00Z",
    updated_at: "2026-12-09T22:00:00Z",
  },
];

/**
 * Stands in for the queue server behind `fetch`; each answer is taken from `answers` in turn,
 * the last one repeating. The app's own startup requests go where they always go.
 */
function mockQueue(spaceId: string, answers: Array<() => Response | Promise<Response>>) {
  const paths: string[] = [];
  const passThrough = globalThis.fetch;
  const stub = stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== new URL(ATELIER_API).origin) return passThrough(input, init);
      paths.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (url.pathname !== `/spaces/${spaceId}/meetings`) return json(404, {});
      const answer = answers[Math.min(paths.length - 1, answers.length - 1)]!;
      return answer();
    }),
  );
  return { paths, [Symbol.dispose]: () => stub[Symbol.dispose]() };
}

it("lists meetings newest first with Central dates, the recap, decisions and the link", async () => {
  using queue = mockQueue("atlas-list", [() => json(200, { meetings: MEETINGS })]);
  await using screen = await render(<SpaceMeetingsTab spaceId="atlas-list" />);

  const cards = screen.getByRole("article");
  await expect.element(cards.first()).toHaveAccessibleName("Dashboard feedback call");
  await expect.element(cards.nth(1)).toHaveAccessibleName("Traffic review kickoff");

  const call = screen.getByRole("article", { name: "Dashboard feedback call" });
  await expect.element(call.getByText("Wed, Dec 9, 3:30 PM CST")).toBeVisible();
  await expect.element(call.getByText("traffic charts")).toBeVisible();
  await expect
    .element(call.getByRole("listitem").filter({ hasText: "web report ships Friday" }))
    .toBeVisible();
  await expect.element(call.getByText("Keep both charts in the mobile report")).toBeVisible();
  await expect.element(call.getByText("Send web report to Maya")).toBeVisible();
  await expect
    .element(
      screen.getByRole("article", { name: "Traffic review kickoff" }).getByText("Wed, Dec 2"),
    )
    .toBeVisible();

  await userEvent.click(call.getByRole("button", { name: "Open notes.example.invalid" }));
  expect(openExternal).toHaveBeenCalledWith("https://notes.example.invalid/shared/abc123");
  expect(queue.paths).toEqual(["GET /spaces/atlas-list/meetings"]);
});

it("says when the sweep has not written any recaps yet", async () => {
  using _queue = mockQueue("atlas-empty", [() => json(200, { meetings: [] })]);
  await using screen = await render(<SpaceMeetingsTab spaceId="atlas-empty" />);
  await expect
    .element(screen.getByText("Meeting recaps appear here after the sweep runs."))
    .toBeVisible();
});

it("shows an unreachable queue and loads again on Try again", async () => {
  using queue = mockQueue("atlas-retry", [
    () => Promise.reject(new TypeError("Failed to fetch")),
    () => json(200, { meetings: MEETINGS }),
  ]);
  await using screen = await render(<SpaceMeetingsTab spaceId="atlas-retry" />);

  await expect.element(screen.getByText("Couldn't load meetings.")).toBeVisible();
  await expect
    .element(screen.getByText(`The queue at ${ATELIER_API} isn't answering.`))
    .toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await expect
    .element(screen.getByRole("article", { name: "Dashboard feedback call" }))
    .toBeVisible();
  expect(queue.paths).toHaveLength(2);
});

it("reads again on Refresh and on the queue's space.updated event", async () => {
  using queue = mockQueue("atlas-live", [
    () => json(200, { meetings: [] }),
    () => json(200, { meetings: [MEETINGS[0]] }),
    () => json(200, { meetings: MEETINGS }),
  ]);
  await using screen = await render(<SpaceMeetingsTab spaceId="atlas-live" />);
  await expect
    .element(screen.getByText("Meeting recaps appear here after the sweep runs."))
    .toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Refresh meetings" }));
  await expect
    .element(screen.getByRole("article", { name: "Traffic review kickoff" }))
    .toBeVisible();

  for (const listener of spaceListeners) listener();
  await expect
    .element(screen.getByRole("article", { name: "Dashboard feedback call" }))
    .toBeVisible();
  expect(queue.paths).toHaveLength(3);
});
