import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { PillTabs } from "./primitives";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "chats", label: "Chats", count: 4 },
  { id: "files", label: "Files" },
] as const;

type TabId = (typeof TABS)[number]["id"];

function Tabs() {
  const [value, setValue] = useState<TabId>("overview");
  return <PillTabs label="Project sections" tabs={TABS} value={value} onChange={setValue} />;
}

describe("PillTabs", () => {
  it("is one tab stop; arrow keys, Home and End move and select", async () => {
    await using screen = await render(<Tabs />);
    const overview = screen.getByRole("tab", { name: "Overview" });
    const chats = screen.getByRole("tab", { name: /^Chats/ });
    const files = screen.getByRole("tab", { name: "Files" });
    await expect.element(overview).toHaveAttribute("tabindex", "0");
    await expect.element(chats).toHaveAttribute("tabindex", "-1");

    await userEvent.click(overview);
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(chats).toHaveFocus();
    await expect.element(chats).toHaveAttribute("aria-selected", "true");

    await userEvent.keyboard("{End}");
    await expect.element(files).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(overview).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(files).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Home}");
    await expect.element(overview).toHaveAttribute("aria-selected", "true");
  });
});
