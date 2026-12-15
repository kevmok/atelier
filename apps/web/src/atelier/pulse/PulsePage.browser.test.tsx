import type { UsageSummaryInput } from "@t3tools/contracts";
import { useEffect } from "react";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { useUsageWindow } from "./PulsePage";

function WindowProbe({
  nowMs,
  onWindow,
}: {
  nowMs: number;
  onWindow: (window: UsageSummaryInput) => void;
}) {
  const usageWindow = useUsageWindow(nowMs);
  // Runs once per window object, so each call is a new usage query.
  useEffect(() => onWindow(usageWindow), [usageWindow, onWindow]);
  return <span>{usageWindow.untilDay}</span>;
}

it("keeps one usage window all day and moves to the next day after midnight", async () => {
  const windows: UsageSummaryInput[] = [];
  const onWindow = (window: UsageSummaryInput) => void windows.push(window);
  // Local wall-clock times, so the day turns at midnight wherever the test runs.
  const morning = new Date(2026, 11, 10, 9, 0).getTime();
  const lateNight = new Date(2026, 11, 10, 23, 59).getTime();
  const afterMidnight = new Date(2026, 11, 11, 0, 1).getTime();

  await using screen = await render(<WindowProbe nowMs={morning} onWindow={onWindow} />, {
    router: false,
  });
  await expect.element(screen.getByText("2026-12-10")).toBeVisible();

  await screen.rerender(<WindowProbe nowMs={lateNight} onWindow={onWindow} />);
  expect(windows).toHaveLength(1);

  await screen.rerender(<WindowProbe nowMs={afterMidnight} onWindow={onWindow} />);
  await expect.element(screen.getByText("2026-12-11")).toBeVisible();
  expect(windows.map((window) => [window.sinceDay, window.untilDay])).toEqual([
    ["2026-12-04", "2026-12-10"],
    ["2026-12-05", "2026-12-11"],
  ]);
});
