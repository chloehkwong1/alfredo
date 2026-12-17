import { describe, expect, it } from "vitest";
import { keepsDefaultKeybinding } from "./keybindings";

describe("keepsDefaultKeybinding", () => {
  it("keeps moving the cursor with an arrow key", () => {
    expect(keepsDefaultKeybinding("cursorDown", ["DownArrow"])).toBe(true);
  });

  it("keeps selecting with an arrow key and modifiers", () => {
    expect(keepsDefaultKeybinding("cursorWordLeftSelect", ["LeftArrow"])).toBe(true);
  });

  it("keeps Home, End, Page Up and Page Down", () => {
    expect(keepsDefaultKeybinding("cursorHome", ["Home"])).toBe(true);
    expect(keepsDefaultKeybinding("cursorEndSelect", ["End"])).toBe(true);
    expect(keepsDefaultKeybinding("cursorPageUp", ["PageUp"])).toBe(true);
    expect(keepsDefaultKeybinding("scrollPageDown", ["PageDown"])).toBe(true);
  });

  it("drops a cursor command on a letter key (⌃F moves right on a Mac; it is Alfredo's search)", () => {
    expect(keepsDefaultKeybinding("cursorRight", ["KeyF"])).toBe(false);
  });

  it("drops a command that is not moving or scrolling, even on an arrow key", () => {
    expect(keepsDefaultKeybinding("editor.action.insertCursorBelow", ["DownArrow"])).toBe(false);
  });

  it("drops a two-key chord (⌘K is Alfredo's)", () => {
    expect(keepsDefaultKeybinding("editor.foldAll", ["KeyK", "Digit0"])).toBe(false);
  });

  it("drops the commands that open Monaco's own panels", () => {
    expect(keepsDefaultKeybinding("editor.action.gotoLine", ["KeyG"])).toBe(false);
    expect(keepsDefaultKeybinding("editor.action.quickOutline", ["KeyO"])).toBe(false);
    expect(keepsDefaultKeybinding("editor.action.marker.nextInFiles", ["F8"])).toBe(false);
  });

  it("drops Select All, which the diff view binds for the code alone", () => {
    expect(keepsDefaultKeybinding("editor.action.selectAll", ["KeyA"])).toBe(false);
  });
});
