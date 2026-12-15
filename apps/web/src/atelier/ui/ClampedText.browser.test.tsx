// Needs the app's CSS: the clamp and the More link depend on line-clamp.
import "~/index.css";

import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ClampedText } from "./primitives";

const LONG =
  "Before Friday’s launch, review the Atlas dashboard, ask the support team to check the latest numbers, and invite two editors to test the new export process with a sample file.";

it("cuts long text to two lines with More, opens it, and closes it with Less", async () => {
  await using screen = await render(
    <div style={{ width: 320 }}>
      <ClampedText>{LONG}</ClampedText>
    </div>,
  );
  const more = screen.getByRole("button", { name: "More" });
  await expect.element(more).toBeVisible();
  const text = document.querySelector("p")!;
  const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight);
  expect(text.clientHeight).toBeLessThanOrEqual(Math.ceil(lineHeight * 2));

  await userEvent.click(more);
  const less = screen.getByRole("button", { name: "Less" });
  await expect.element(less).toBeVisible();
  expect(text.clientHeight).toBeGreaterThan(lineHeight * 2);

  await userEvent.click(less);
  await expect.element(screen.getByRole("button", { name: "More" })).toBeVisible();
});

it("shows no More when the text fits", async () => {
  await using screen = await render(
    <div style={{ width: 320 }}>
      <ClampedText>Ship the report.</ClampedText>
    </div>,
  );
  await expect.element(screen.getByText("Ship the report.")).toBeVisible();
  expect(screen.getByRole("button", { name: "More" }).query()).toBeNull();
});
