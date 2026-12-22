import "~/index.css";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { CardChange } from "../queue/model";
import { DeskAnswer } from "./DeskAnswer";

const change = (id: number, extra: Partial<CardChange> = {}): CardChange => ({
  id,
  cardId: `card-${id}`,
  title: `Send the seed list ${id}`,
  what: "hold",
  said: "not now",
  deadline: null,
  undone: false,
  ...extra,
});

it("shows what Desk said and each change with its own Undo", async () => {
  const calls: string[] = [];
  const answer = (
    <DeskAnswer
      ask="hold the seeds and drop the bins"
      reply={{ state: "done", text: "Seeds are **on hold**.", streaming: false }}
      changes={[change(1), change(2, { what: "drop" }), change(3, { undone: true })]}
      onUndo={({ id }) => calls.push(`undo ${id}`)}
      onOpen={() => calls.push("open")}
      onClose={() => calls.push("close")}
    />
  );
  await using screen = await render(answer);
  const panel = screen.getByRole("region", { name: "Desk's answer" });
  await expect.element(panel.getByText("on hold", { exact: true })).toBeVisible();
  await expect.element(panel.getByText("Put on hold")).toBeVisible();
  await expect.element(panel.getByText("Taken off")).toBeVisible();
  await expect.element(panel.getByText("Undone")).toBeVisible();
  expect(panel.getByRole("button", { name: /^Undo/ }).all()).toHaveLength(2);
  await userEvent.click(panel.getByRole("button", { name: "Undo: Send the seed list 2" }));
  await userEvent.click(panel.getByRole("button", { name: "Open chat" }));
  await userEvent.click(panel.getByRole("button", { name: "Close" }));
  expect(calls).toEqual(["undo 2", "open", "close"]);
});

it("says when Desk is still working, waits or stopped", async () => {
  const states = [
    ["working", "Desk is working on it…"],
    ["waiting", "Desk is waiting. Open the chat to see for what."],
    ["failed", "Desk stopped before it finished. Open the chat to see why."],
  ] as const;
  for (const [state, line] of states) {
    await using screen = await render(
      <DeskAnswer
        ask="hold the seeds"
        reply={{ state, text: null, streaming: false }}
        changes={[]}
        onUndo={() => {}}
        onOpen={() => {}}
        onClose={() => {}}
      />,
    );
    await expect.element(screen.getByRole("status")).toHaveTextContent(line);
  }
});
