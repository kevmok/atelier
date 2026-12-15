// Needs the app's CSS: the title clamp, the header alignment and the icons' opacity are classes.
import "~/index.css";

import { CheckIcon } from "lucide-react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { CARD_ANCHOR_CLASS } from "../home/cardParts";
import { CardShell, Glyph, IconAction } from "./primitives";

const TITLE = "Tell Jules about the Atlas work so far (from the roadmap sync)";
const VERY_LONG_TITLE = `${TITLE}, then share the Beacon dashboard with the design team and ask who can review it by Friday`;

function Card({ title }: { title: string }) {
  return (
    <div style={{ width: 420 }}>
      <CardShell
        aria-label={title}
        tabIndex={-1}
        className={CARD_ANCHOR_CLASS}
        glyph={<Glyph emoji="🧭" />}
        title={title}
        actions={<IconAction label="Done" icon={<CheckIcon />} />}
      >
        <p>Sam needs a call before he books the interviews.</p>
      </CardShell>
      <button type="button">Outside</button>
    </div>
  );
}

function parts() {
  const article = document.querySelector<HTMLElement>("[data-atelier-card]")!;
  const heading = article.querySelector("h3")!;
  const done = article.querySelector<HTMLElement>('button[aria-label="Done"]')!;
  return { article, heading, done, actions: done.parentElement!, glyph: heading.previousSibling };
}

const center = (node: Element) => {
  const rect = node.getBoundingClientRect();
  return rect.top + rect.height / 2;
};

it("wraps a long title to two lines, with the glyph and icons on the first line", async () => {
  await using screen = await render(<Card title={TITLE} />);
  await expect.element(screen.getByRole("heading", { name: TITLE })).toBeVisible();
  const { heading, done, glyph } = parts();
  const lineHeight = Number.parseFloat(getComputedStyle(heading).lineHeight);
  const height = heading.getBoundingClientRect().height;
  expect(height).toBeGreaterThan(lineHeight * 1.5);
  expect(height).toBeLessThanOrEqual(Math.ceil(lineHeight * 2));
  // Nothing is cut: the whole title is on the two lines.
  expect(heading.scrollHeight).toBeLessThanOrEqual(heading.clientHeight + 1);

  const firstLine = heading.getBoundingClientRect().top + lineHeight / 2;
  expect(Math.abs(center(glyph as Element) - firstLine)).toBeLessThanOrEqual(1);
  expect(Math.abs(center(done) - firstLine)).toBeLessThanOrEqual(1);
});

it("cuts a title longer than two lines at the second line", async () => {
  await using screen = await render(<Card title={VERY_LONG_TITLE} />);
  await expect.element(screen.getByRole("heading", { name: VERY_LONG_TITLE })).toBeVisible();
  const { heading } = parts();
  const lineHeight = Number.parseFloat(getComputedStyle(heading).lineHeight);
  expect(heading.getBoundingClientRect().height).toBeLessThanOrEqual(Math.ceil(lineHeight * 2));
  expect(heading.scrollHeight).toBeGreaterThan(heading.clientHeight);
});

it("keeps a one-line header at its old 48px with everything centered", async () => {
  await using screen = await render(<Card title="Ship the report" />);
  await expect.element(screen.getByRole("heading", { name: "Ship the report" })).toBeVisible();
  const { heading, done } = parts();
  const header = heading.parentElement!;
  expect(header.getBoundingClientRect().height).toBe(48);
  expect(Math.abs(center(done) - center(header))).toBeLessThanOrEqual(1);
  expect(Math.abs(center(heading) - center(header))).toBeLessThanOrEqual(1);
});

it("shows the header icons only while the card is hovered or holds focus", async () => {
  await using screen = await render(<Card title={TITLE} />);
  await expect.element(screen.getByRole("heading", { name: TITLE })).toBeVisible();
  const { article, actions } = parts();
  const opacity = () => getComputedStyle(actions).opacity;
  expect(opacity()).toBe("0");

  await userEvent.hover(screen.getByText(/Sam needs a call/));
  await expect.poll(opacity).toBe("1");
  await userEvent.hover(screen.getByRole("button", { name: "Outside" }));
  await expect.poll(opacity).toBe("0");

  // Tabbing to an icon shows the group, with the pointer elsewhere.
  await userEvent.click(screen.getByRole("button", { name: "Outside" }));
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await expect.element(screen.getByRole("button", { name: "Done" })).toHaveFocus();
  expect(opacity()).toBe("1");
  await userEvent.keyboard("{Tab}");
  await expect.poll(opacity).toBe("0");

  // Selected from the keyboard: the card itself has focus, ringed, with its icons.
  article.focus();
  expect(article.matches(":focus-visible")).toBe(true);
  expect(getComputedStyle(article).outlineStyle).toBe("solid");
  expect(opacity()).toBe("1");
});
