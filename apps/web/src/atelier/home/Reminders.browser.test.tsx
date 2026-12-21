// Desktop reminders: once per item and time, and only when T3's notifications are on and allowed.
import { minuteTick } from "@t3tools/client-runtime/clock";
import { expect, it, vi } from "vite-plus/test";

import { render, stubGlobal } from "../../../test/render";
import { persistClientSettingsPatch } from "../../hooks/useSettings";
import { Reminders, ReminderNotices } from "./Reminders";
import type { Reminder } from "./reminders.logic";
import { emptySweep } from "./sweep.logic";

const at = Date.parse("2026-12-14T16:00:00Z");
const reply: Reminder = {
  key: "reply",
  at,
  title: "Reply to Robin.",
  body: "Send the draft.",
  opens: { card: "reply" },
};

class FakeNotification extends EventTarget {
  static permission: NotificationPermission = "granted";
  static requestPermission = vi.fn();
  static shown: FakeNotification[] = [];
  readonly close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    super();
    FakeNotification.shown.push(this);
  }
}

type Mode = "off" | "notifications" | "sound";
async function notifications(mode: Mode, permission: NotificationPermission = "granted") {
  const save = (notificationMode: Mode) =>
    persistClientSettingsPatch({ notificationMode }, async () => {});
  FakeNotification.shown = [];
  FakeNotification.permission = permission;
  FakeNotification.requestPermission.mockClear();
  localStorage.clear();
  await save(mode);
  const stub = stubGlobal("Notification", FakeNotification);
  return {
    shown: FakeNotification.shown,
    async [Symbol.asyncDispose]() {
      stub[Symbol.dispose]();
      await save("off");
      localStorage.clear();
    },
  };
}

it("shows a due reminder once, even after a reload, and opens its item on a click", async () => {
  await using desktop = await notifications("notifications");
  const onOpen = vi.fn();
  const ui = (due: Reminder[]) => <ReminderNotices due={due} onOpen={onOpen} />;
  await using screen = await render(ui([]));
  expect(desktop.shown).toHaveLength(0);
  await screen.rerender(ui([reply]));
  await screen.rerender(ui([{ ...reply }]));
  expect(desktop.shown.map(({ title, options }) => [title, options.body])).toEqual([
    ["Reply to Robin.", "Send the draft."],
  ]);
  await screen.unmount();
  await using again = await render(ui([reply]));
  expect(desktop.shown).toHaveLength(1);
  await again.rerender(ui([reply, { ...reply, key: "reply at noon" }]));
  expect(desktop.shown).toHaveLength(2);

  const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
  desktop.shown[0]!.dispatchEvent(new Event("click"));
  expect(focus).toHaveBeenCalledOnce();
  focus.mockRestore();
  expect(desktop.shown[0]!.close).toHaveBeenCalledOnce();
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ card: "reply" });
});

it("says when a call starts if there is no prep for it", async () => {
  await using desktop = await notifications("notifications");
  const call = { ...reply, body: undefined, start: "2026-12-14T16:10:00Z" };
  await using _screen = await render(<ReminderNotices due={[call]} onOpen={() => {}} />);
  expect(desktop.shown[0]!.options.body).toMatch(/^Starts at \d{1,2}:10 [AP]M$/);
});

it("stays quiet without the setting or the permission, and never asks for it", async () => {
  const cases: [Mode, NotificationPermission][] = [
    ["off", "granted"],
    ["sound", "granted"],
    ["notifications", "default"],
    ["notifications", "denied"],
  ];
  for (const [mode, permission] of cases) {
    await using desktop = await notifications(mode, permission);
    await using _screen = await render(<ReminderNotices due={[reply]} onOpen={() => {}} />);
    expect(desktop.shown, `${mode}, ${permission}`).toHaveLength(0);
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  }
});

it("is off in tests and in sample mode", async () => {
  await using desktop = await notifications("notifications");
  using _clock = vi.spyOn(minuteTick, "getSnapshot").mockReturnValue("2026-12-14T16:00");
  const time = new Date(at).toISOString();
  const brief = {
    ...emptySweep,
    at: time,
    guide: [{ id: "a", say: "Reply to Robin.", remindAt: time }],
  };
  await using _tests = await render(<Reminders brief={brief} />);
  await using _sample = await render(<Reminders brief={brief} enabled />, {
    router: "/home?fixtures=1",
  });
  expect(desktop.shown).toHaveLength(0);
});
