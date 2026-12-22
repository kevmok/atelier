import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../test/render";
import { usePendingUserInputAnswers } from "../questionAttachments";
import type { CardRequests } from "./cardRequests.logic";
import {
  createFixtureActions,
  FIXTURE_KEYS,
  FIXTURE_NOW_MS,
  fixtureRequests,
  fixtureThreadShells,
  type FixtureCall,
} from "./fixtures";
import { selectNeedsYou } from "./needsYou.logic";
import { NeedsYouCard } from "./NeedsYouCard";
import { useSentReceipts, type SentReceipt } from "./receipts";

function setup(
  key: string,
  options: {
    readonly fail?: string;
    /** Stands in for the fixture's requests; null renders a card past the live-card limit. */
    readonly requests?: CardRequests | null;
  } = {},
) {
  useSentReceipts.setState({}, true);
  usePendingUserInputAnswers.setState({}, true);
  const entry = selectNeedsYou(fixtureThreadShells(FIXTURE_NOW_MS), {
    now: new Date(FIXTURE_NOW_MS).toISOString(),
    delegatedUnderParent: new Set(),
  }).find((candidate) => candidate.key === key)!;
  const calls: FixtureCall[] = [];
  const requests = options.requests === undefined ? fixtureRequests(key) : options.requests;
  const card = (
    <NeedsYouCard
      entry={entry}
      projectName="workspace"
      live={requests !== null}
      requests={requests}
      actions={createFixtureActions((call) => calls.push(call), options)}
    />
  );
  return { card, calls, entry };
}

/** The single-choice fixture question, with a suggested answer and maybe other options. */
function suggestedQuestion(
  options?: ReadonlyArray<{ label: string; description: string }>,
): CardRequests {
  const fixture = fixtureRequests(FIXTURE_KEYS.question)!;
  const question = fixture.questions[0]!;
  const layout = question.input.questions[0]!;
  return {
    ...fixture,
    questions: [
      {
        ...question,
        input: {
          ...question.input,
          questions: [
            {
              ...layout,
              initialAnswer: "Stacked bars, web on top",
              ...(options === undefined ? {} : { options }),
            },
          ],
        },
      },
    ],
  };
}

it("approves in place and flips to a sent receipt", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.approval);
  await using screen = await render(card);
  await expect.element(screen.getByText(/npm run report/)).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Approve" }));

  expect(calls).toEqual([{ type: "approval", requestId: "fx-approval-req", decision: "accept" }]);
  await expect.element(screen.getByText("Decision sent")).toBeVisible();
});

it("answers a single-choice question with one click", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.question);
  await using screen = await render(card);

  await userEvent.click(screen.getByRole("button", { name: "Two lines" }));

  expect(calls).toEqual([
    { type: "answer", requestId: "fx-question-req", answers: { layout: "Two lines" } },
  ]);
  await expect.element(screen.getByText("Answer sent")).toBeVisible();
});

it("sends typed text as the answer when the thread is waiting on a question", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.question);
  await using screen = await render(card);

  await userEvent.click(screen.getByRole("button", { name: "Other…" }));
  await userEvent.keyboard("Use a heatmap{Enter}");

  expect(calls).toEqual([
    { type: "answer", requestId: "fx-question-req", answers: { layout: "Use a heatmap" } },
  ]);
  await expect.element(screen.getByText("Answer sent")).toBeVisible();
});

it("sends a suggested answer as it stands", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.question, { requests: suggestedQuestion() });
  await using screen = await render(card);

  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));

  expect(calls).toEqual([
    {
      type: "answer",
      requestId: "fx-question-req",
      answers: { layout: "Stacked bars, web on top" },
    },
  ]);
  await expect.element(screen.getByText("Answer sent")).toBeVisible();
});

it("replaces a suggested answer with typed text, even with no options to pick", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.question, { requests: suggestedQuestion([]) });
  await using screen = await render(card);
  await expect.element(screen.getByRole("button", { name: "Send answer" })).toBeEnabled();

  await userEvent.click(screen.getByRole("button", { name: "Stacked bars, web on top" }));
  await expect.element(screen.getByRole("textbox", { name: /Reply to/ })).toHaveFocus();
  await userEvent.keyboard("Two lines, mobile dashed{Enter}");

  expect(calls).toEqual([
    {
      type: "answer",
      requestId: "fx-question-req",
      answers: { layout: "Two lines, mobile dashed" },
    },
  ]);
});

it("collects a multi-question answer before sending it", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.multi);
  await using screen = await render(card);
  const send = screen.getByRole("button", { name: "Send answer" });

  await userEvent.click(screen.getByRole("button", { name: "Beacon" }));
  await userEvent.click(screen.getByRole("button", { name: "Launch Kit" }));
  await expect.element(send).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Short bullets" }));
  expect(calls).toEqual([]);
  await userEvent.click(send);

  expect(calls).toEqual([
    {
      type: "answer",
      requestId: "fx-multi-req",
      answers: { slides: ["Beacon", "Launch Kit"], tone: "Short bullets" },
    },
  ]);
});

it("queues a reply without touching a pending approval", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.approval);
  await using screen = await render(card);
  // The field stays out of the way until Reply opens it, focused.
  expect(screen.getByRole("textbox", { name: /Reply to/ }).query()).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await expect.element(screen.getByRole("textbox", { name: /Reply to/ })).toHaveFocus();
  await userEvent.keyboard("Wait for the numbers first{Enter}");

  expect(calls).toEqual([{ type: "message", text: "Wait for the numbers first" }]);
  await expect.element(screen.getByText(/Queued:/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  // Sending closes the field again.
  await expect.element(screen.getByRole("textbox", { name: /Reply to/ })).not.toBeInTheDocument();
});

it("keeps an approval card open after a reply when the card isn't live", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.approval, { requests: null });
  await using screen = await render(card);

  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await userEvent.keyboard("Hold the preview{Enter}");

  expect(calls).toEqual([{ type: "message", text: "Hold the preview" }]);
  await expect.element(screen.getByText(/Queued:/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open chat to respond" })).toBeVisible();
  await expect.element(screen.getByText("Message queued")).not.toBeInTheDocument();
});

it("drops a receipt older than a day", async () => {
  // The minute clock the card checks expiry on reads the fixture time.
  using _timers = fakeTimers({ now: FIXTURE_NOW_MS });
  const { card, entry } = setup(FIXTURE_KEYS.failed);
  const receipt = (at: number): Record<string, SentReceipt> => ({
    [entry.key]: {
      signature: entry.signature,
      kind: "message",
      requestId: null,
      text: "Retry",
      at,
    },
  });
  const day = 24 * 60 * 60 * 1000;
  useSentReceipts.setState(receipt(FIXTURE_NOW_MS - day - 60_000), true);
  await using screen = await render(card);
  await expect.element(screen.getByText("Analytics query timed out after 120s.")).toBeVisible();
  await expect.element(screen.getByText("Message queued")).not.toBeInTheDocument();

  useSentReceipts.setState(receipt(FIXTURE_NOW_MS - 60_000), true);
  await expect.element(screen.getByText("Message queued")).toBeVisible();
});

it("shows what a push hooks approval runs", async () => {
  const fixture = fixtureRequests(FIXTURE_KEYS.approval)!;
  const approval = fixture.approvals[0]!;
  const { card } = setup(FIXTURE_KEYS.approval, {
    requests: {
      ...fixture,
      approvals: [
        {
          ...approval,
          approval: {
            ...approval.approval,
            detail: "Run this repository's push hooks on report-site?",
            pushHooks: {
              branch: "report-site",
              files: [".husky/pre-push"],
              commands: [{ name: "lint", command: "vp run check:changed" }],
            },
          },
        },
      ],
    },
  });
  await using screen = await render(card);

  await expect.element(screen.getByText("Run this repository's push hooks?")).toBeVisible();
  await expect.element(screen.getByText("report-site", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(".husky/pre-push")).toBeVisible();
  await expect.element(screen.getByText("vp run check:changed")).toBeVisible();
});

it("routes a child's approval to the child thread", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.parent);
  await using screen = await render(card);
  await expect.element(screen.getByText(/Explore subagent/)).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Decline" }));

  expect(calls).toEqual([{ type: "approval", requestId: "fx-child-req", decision: "decline" }]);
});

it("keeps typed text away from a secret card", async () => {
  const { card } = setup(FIXTURE_KEYS.secret);
  await using screen = await render(card);

  await expect.element(screen.getByRole("button", { name: "Reply" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Open chat to respond" })).toBeVisible();
});

it("shows the failure and keeps the card when a send fails", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.failed, { fail: "Socket closed." });
  await using screen = await render(card);
  await expect.element(screen.getByText("Analytics query timed out after 120s.")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await userEvent.keyboard("Retry with a smaller window{Enter}");

  expect(calls).toEqual([{ type: "message", text: "Retry with a smaller window" }]);
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Socket closed.");
  await expect.element(screen.getByText("Message queued")).not.toBeInTheDocument();
  // A failed send keeps the field open with the text, so Alex can try again.
  await expect
    .element(screen.getByRole("textbox", { name: /Reply to/ }))
    .toHaveValue("Retry with a smaller window");
});

it("closes the reply field on Escape and keeps what was typed", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.failed);
  await using screen = await render(card);

  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await userEvent.keyboard("Half a thought");
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("textbox", { name: /Reply to/ })).not.toBeInTheDocument();
  expect(calls).toEqual([]);
  // Focus goes back to the pill that opened the field, not to the page.
  await expect.element(screen.getByRole("button", { name: "Reply" })).toHaveFocus();

  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await expect
    .element(screen.getByRole("textbox", { name: /Reply to/ }))
    .toHaveValue("Half a thought");
});

it("shows the ask with its Space, crumb and labelled panel", async () => {
  const { card } = setup(FIXTURE_KEYS.approval);
  await using screen = await render(card);

  await expect.element(screen.getByText("needs your ok")).toBeVisible();
  await expect.element(screen.getByText("Run command")).toBeVisible();
  await expect.element(screen.getByText(/local preview of the weekly report/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open chat" })).toBeVisible();
});

it("snoozes and settles the thread from the header", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.failed);
  await using screen = await render(card);

  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(calls).toEqual([{ type: "settle" }]);

  await userEvent.click(screen.getByRole("button", { name: "Snooze" }));
  await userEvent.click(page.getByRole("menuitem", { name: "1 hour" }));
  expect(calls.at(-1)).toMatchObject({ type: "snooze" });
});

/** The element Home's shortcut for `name` clicks, inside the one card on screen. */
function cardCommand(name: string) {
  return document.querySelector<HTMLElement>(`[data-atelier-card] [data-card-command="${name}"]`);
}

it("settles, snoozes and opens the chat from its command elements", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.failed);
  await using screen = await render(card);
  await expect.element(screen.getByText("Analytics query timed out after 120s.")).toBeVisible();
  // Thread cards have no dismiss and no draft.
  expect(cardCommand("dismiss")).toBeNull();
  expect(cardCommand("copy")).toBeNull();

  cardCommand("snooze")!.click();
  await expect.element(page.getByRole("menuitem", { name: "1 hour" })).toBeVisible();
  await expect.poll(() => document.activeElement?.closest('[role="menu"]') != null).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("menuitem", { name: "1 hour" })).not.toBeInTheDocument();

  cardCommand("work")!.click();
  cardCommand("done")!.click();
  expect(calls).toEqual([{ type: "open" }, { type: "settle" }]);
});

it("opens the chat, never approves, from an approval card's main action", async () => {
  const { card, calls } = setup(FIXTURE_KEYS.approval);
  await using screen = await render(card);
  await expect.element(screen.getByRole("button", { name: "Approve" })).toBeVisible();

  expect(cardCommand("work")?.textContent).toBe("Open chat");
  cardCommand("work")!.click();
  expect(calls).toEqual([{ type: "open" }]);
});

it("puts the card's age at the end of the crumb, not in the header", async () => {
  using _timers = fakeTimers({ now: FIXTURE_NOW_MS });
  const { card, entry } = setup(FIXTURE_KEYS.approval);
  await using screen = await render(card);
  await expect.element(screen.getByText("needs your ok")).toBeVisible();
  const article = document.querySelector("[data-atelier-card]")!;
  const crumb = screen.getByText("needs your ok").element().closest("p")!;
  const age = crumb.querySelector(".tabular-nums")!;
  expect(age.textContent).toMatch(/^(now|\d+[mhdw])$/);
  expect(crumb.textContent?.endsWith(age.textContent!)).toBe(true);
  expect(article.querySelector("header")!.textContent).toBe(entry.thread.title);
});
