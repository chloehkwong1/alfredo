import { describe, expect, it } from "vitest";
// Monaco's own key encoding and decoding: small modules with no DOM in them.
// @ts-expect-error Monaco ships no types for its internal modules.
import { KeyMod } from "monaco-editor/editor/common/services/editorBaseApi.js";
// @ts-expect-error Monaco ships no types for its internal modules.
import { KeyCode } from "monaco-editor/editor/common/standalone/standaloneEnums.js";
// @ts-expect-error Monaco ships no types for its internal modules.
import { decodeKeybinding } from "monaco-editor/base/common/keybindings.js";
import { encodedKeys, keepsDefaultKeybinding, type KeyChord } from "./keybindings";

// `OperatingSystem` in monaco-editor's base/common/platform.js.
const MAC = 2;
const LINUX = 3;

/** The chords Monaco registers for `keybinding` on `os`, as `getDefaultKeybindings` lists them. */
function decoded(keybinding: number, os: number): KeyChord[] {
  return decodeKeybinding(keybinding, os).chords;
}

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

describe("encodedKeys", () => {
  // Monaco's Emacs keys on a Mac (`coreCommands.js`, the `mac.secondary` of
  // cursorLeft, cursorRight, cursorUp and cursorDown). Encoded wrong, the
  // removal would match nothing and ⌃F would stay on cursorRight, which
  // keeps Alfredo's search from opening.
  it.each([
    ["⌃F", KeyCode.KeyF],
    ["⌃N", KeyCode.KeyN],
    ["⌃P", KeyCode.KeyP],
    ["⌃B", KeyCode.KeyB],
  ])("gives back the number Monaco registered for %s on a Mac", (_label, keyCode: number) => {
    const registered = KeyMod.WinCtrl | keyCode;
    expect(decoded(registered, MAC)[0]).toMatchObject({ ctrlKey: true, metaKey: false });
    expect(encodedKeys(KeyMod, decoded(registered, MAC), true)).toBe(registered);
  });

  it("encodes ⌘ as CtrlCmd on a Mac, through a two-key chord", () => {
    const registered = KeyMod.chord(KeyMod.CtrlCmd | KeyCode.KeyK, KeyMod.CtrlCmd | KeyCode.KeyD);
    expect(encodedKeys(KeyMod, decoded(registered, MAC), true)).toBe(registered);
  });

  it("encodes Ctrl as CtrlCmd elsewhere", () => {
    const registered = KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Home;
    expect(decoded(registered, LINUX)[0]).toMatchObject({ ctrlKey: true, metaKey: false });
    expect(encodedKeys(KeyMod, decoded(registered, LINUX), false)).toBe(registered);
  });
});
