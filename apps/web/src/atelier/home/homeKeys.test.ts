import { describe, expect, it } from "vite-plus/test";

import { homeKeyAction } from "./homeKeys";

const key = (value: string, extra: Partial<KeyboardEvent> = {}) => ({
  key: value,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  repeat: false,
  isComposing: false,
  keyCode: 0,
  ...extra,
});

describe("homeKeyAction", () => {
  it("maps Home's keys", () => {
    expect(homeKeyAction(key("j"), false)).toEqual({ type: "move", step: 1 });
    expect(homeKeyAction(key("k"), false)).toEqual({ type: "move", step: -1 });
    expect(homeKeyAction(key("e"), false)).toEqual({ type: "command", command: "done" });
    expect(homeKeyAction(key("s"), false)).toEqual({ type: "command", command: "snooze" });
    expect(homeKeyAction(key("d"), false)).toEqual({ type: "command", command: "dismiss" });
    expect(homeKeyAction(key("c"), false)).toEqual({ type: "command", command: "copy" });
    expect(homeKeyAction(key("?"), false)).toEqual({ type: "help" });
    expect(homeKeyAction(key("Escape"), false)).toEqual({ type: "release" });
    expect(homeKeyAction(key("x"), false)).toBe(null);
    // Shift+J is not j.
    expect(homeKeyAction(key("J"), false)).toBe(null);
  });

  it("takes Enter only on the card itself, where no button owns it", () => {
    expect(homeKeyAction(key("Enter"), true)).toEqual({ type: "command", command: "work" });
    expect(homeKeyAction(key("Enter"), false)).toBe(null);
  });

  it("leaves modified keys, IME composition and held commands alone", () => {
    expect(homeKeyAction(key("e", { metaKey: true }), true)).toBe(null);
    expect(homeKeyAction(key("j", { ctrlKey: true }), true)).toBe(null);
    expect(homeKeyAction(key("s", { altKey: true }), true)).toBe(null);
    expect(homeKeyAction(key("j", { isComposing: true }), true)).toBe(null);
    expect(homeKeyAction(key("Enter", { keyCode: 229 }), true)).toBe(null);
    // Holding j keeps moving; holding e marks one card done, not the next ones too.
    expect(homeKeyAction(key("j", { repeat: true }), false)).toEqual({ type: "move", step: 1 });
    expect(homeKeyAction(key("e", { repeat: true }), true)).toBe(null);
  });
});
